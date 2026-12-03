#!/usr/bin/env node
// doqtri-keeper: keep DoqtriRegistry storage live. See ../README.md.
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { Keypair, Networks, rpc } from "@stellar/stellar-sdk";
import { EXPERT_API, collect, sendFootprintTx } from "../src/chain.mjs";
import { REGISTRY_TESTNET, parseKeyLine } from "../src/keys.mjs";
import { batches, daysToLedgers, inspectRows, selectForExtend, selectForRestore, summarize } from "../src/plan.mjs";

const HELP = `doqtri-keeper <inspect|extend|restore> [options]

  inspect   read-only: every entry's live-until ledger, days left and status
  extend    ExtendFootprintTTL for live entries within --threshold-days of expiry
  restore   RestoreFootprint for archived persistent entries

Options
  --contract <C...[:registry|generic]>  contract to keep (repeatable; default the
                                 testnet DoqtriRegistry). registry adds event discovery
                                 and workspace follow-ups; generic keeps instance, code
                                 and listed keys only
  --keys <file|->                extra keys, one per line (repeatable; - is stdin):
                                 <doc_id> | doc <id> | node <doc> <node> |
                                 workspace <id> | docws <doc> | xdr:<LedgerKey base64>
  --no-expert                    skip the stellar.expert storage listing
  --no-events                    skip RPC event discovery
  --threshold-days <n>           extend entries with at most n days left (default 30)
  --extend-to-days <n>           extend them to n days from now (default 90)
  --batch-size <n>               entries per transaction (default 20)
  --max-fee-xlm <n>              stop before the run's fees pass n XLM (default 25)
  --dry-run                      simulate only: no signing, no submit
  --secret-file <path>           operator secret key (else env KEEPER_SECRET)
  --rpc <url>                    Stellar RPC (env KEEPER_RPC_URL; default testnet)
  --network-passphrase <p>       (env KEEPER_NETWORK_PASSPHRASE; default testnet)
  --allow-mainnet                required to run against the public network
  --json <path>                  write the full report as JSON

Exit codes: 0 done · 1 a batch failed, was unconfirmed or hit the fee cap, or
the run hit an error · 2 usage or configuration · 3 extend found archived entries
`;

function fail(msg, code = 2) {
  console.error(`doqtri-keeper: ${msg}`);
  process.exit(code);
}

const { values: opt, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    contract: { type: "string", multiple: true },
    keys: { type: "string", multiple: true },
    "no-expert": { type: "boolean" },
    "no-events": { type: "boolean" },
    "threshold-days": { type: "string", default: "30" },
    "extend-to-days": { type: "string", default: "90" },
    "batch-size": { type: "string", default: "20" },
    "max-fee-xlm": { type: "string", default: "25" },
    "dry-run": { type: "boolean" },
    "secret-file": { type: "string" },
    rpc: { type: "string" },
    "network-passphrase": { type: "string" },
    "allow-mainnet": { type: "boolean" },
    json: { type: "string" },
    help: { type: "boolean", short: "h" },
  },
});

const command = positionals[0];
if (opt.help || !["inspect", "extend", "restore"].includes(command)) {
  process.stdout.write(HELP);
  process.exit(opt.help ? 0 : 2);
}

const passphrase = opt["network-passphrase"] ?? process.env.KEEPER_NETWORK_PASSPHRASE ?? Networks.TESTNET;
if (passphrase === Networks.PUBLIC && !opt["allow-mainnet"]) fail("refusing the public network without --allow-mainnet");
const rpcUrl = opt.rpc ?? process.env.KEEPER_RPC_URL ?? (passphrase === Networks.TESTNET ? "https://soroban-testnet.stellar.org" : null);
if (!rpcUrl) fail("--rpc is required for a network other than testnet");

const num = (name) => {
  const n = Number(opt[name]);
  if (!Number.isFinite(n) || n <= 0) fail(`--${name} must be a positive number`);
  return n;
};
const thresholdLedgers = daysToLedgers(num("threshold-days"));
const extendTo = daysToLedgers(num("extend-to-days"));
const batchSize = num("batch-size");
if (!Number.isInteger(batchSize)) fail("--batch-size must be an integer");
const maxFeeXlm = num("max-fee-xlm");
const maxFeeStroops = Math.round(maxFeeXlm * 1e7);
if (extendTo <= thresholdLedgers) fail("--extend-to-days must be above --threshold-days, or an extended entry is selected again next run");

const contracts = (opt.contract?.length ? opt.contract : [REGISTRY_TESTNET]).map((c) => {
  const [id, provider = id === REGISTRY_TESTNET ? "registry" : "generic"] = c.split(":");
  if (!["registry", "generic"].includes(provider)) fail(`unknown key provider ${provider} for ${id}`);
  return { id, provider };
});
const keysContract = contracts.find((c) => c.provider === "registry")?.id ?? contracts[0].id;
const extraKeys = (opt.keys ?? []).flatMap((file) =>
  readFileSync(file === "-" ? 0 : file, "utf8")
    .split("\n")
    .map((line) => parseKeyLine(line, keysContract))
    .filter(Boolean),
);

const dryRun = command === "inspect" || Boolean(opt["dry-run"]);
let signer = null;
if (!dryRun) {
  const secret = opt["secret-file"] ? readFileSync(opt["secret-file"], "utf8").trim() : process.env.KEEPER_SECRET;
  if (!secret) fail("set KEEPER_SECRET or --secret-file (or use --dry-run)");
  try {
    signer = Keypair.fromSecret(secret);
  } catch {
    fail("the operator secret is not a valid Stellar secret key");
  }
}

const server = new rpc.Server(rpcUrl, { allowHttp: rpcUrl.startsWith("http://") });
const log = (msg) => console.error(msg);
const network = passphrase === Networks.TESTNET ? "testnet" : passphrase === Networks.PUBLIC ? "mainnet" : passphrase;

// What is known so far, so a run that dies halfway still reports it.
const state = { latestLedger: null, rows: [], coverage: {}, sel: null, plan: null, results: [] };
function buildReport() {
  const report = summarize({
    command,
    network,
    latestLedger: state.latestLedger,
    dryRun,
    rows: state.rows,
    skipped: state.sel?.skipped ?? [],
    unrestorable: state.sel?.unrestorable ?? [],
    results: state.results,
  });
  if (state.plan) report.plan = { ...state.plan, batchesSent: state.results.length };
  report.maxFeeXlm = maxFeeXlm;
  report.contracts = contracts;
  report.coverage = state.coverage;
  if (signer) report.operator = signer.publicKey();
  return report;
}
const writeJson = (report) => opt.json && writeFileSync(opt.json, `${JSON.stringify(report, null, 2)}\n`);
// One line, and URLs cut to their origin: an RPC URL's path or query may hold an API key.
const oneLine = (err) =>
  String(err?.message ?? err)
    .split("\n")[0]
    .replace(/https?:\/\/[^\s"'`]+/g, (u) => {
      try {
        return new URL(u).origin;
      } catch {
        return "<url>";
      }
    });

try {
  const served = (
    await server.getNetwork().catch((err) => {
      throw new Error(`RPC ${new URL(rpcUrl).origin} unreachable: ${err?.message ?? err}`);
    })
  ).passphrase;
  if (served !== passphrase) fail(`the RPC serves "${served}", not "${passphrase}"`);
  const found = await collect(server, {
    contracts,
    extraKeys,
    expertUrl: opt["no-expert"] ? null : EXPERT_API[passphrase],
    useEvents: !opt["no-events"],
    log,
  });
  state.latestLedger = found.latestLedger;
  state.coverage = found.coverage;
  state.rows = inspectRows(found.entries, found.reads, found.latestLedger, thresholdLedgers);

  if (command !== "inspect") {
    state.sel = command === "extend" ? selectForExtend(state.rows) : selectForRestore(state.rows);
    const keyById = new Map(found.entries.map((e) => [e.id, e.key]));
    const plan = batches(state.sel.selected, batchSize);
    state.plan = { thresholdLedgers, extendToLedgers: command === "extend" ? extendTo : null, batchSize, batches: plan.length, selected: state.sel.selected.map((r) => r.label) };
    let spent = 0;
    for (const [i, batch] of plan.entries()) {
      const keys = batch.map((r) => keyById.get(r.key));
      const res = await sendFootprintTx(server, { kind: command, keys, extendTo, signer, passphrase, dryRun, canSpend: (fee) => spent + fee <= maxFeeStroops });
      state.results.push({ keys: batch.map((r) => r.key), ...res });
      if (!res.aborted) spent += res.fee ?? 0;
      const what = res.ok ? (res.hash ? `ok ${res.hash}` : `simulated, resource fee ${res.fee} stroops`) : res.unconfirmed ? res.error : `FAILED ${res.error}`;
      log(`batch ${i + 1}/${plan.length}: ${batch.length} entries ${what}`);
      if (res.aborted) {
        log(`stopping: the next batch would pass --max-fee-xlm ${maxFeeXlm}; raise it to go on`);
        break;
      }
      if (res.unconfirmed) {
        log("stopping: a transaction is unconfirmed; check it before running again");
        break;
      }
    }
    if (dryRun && spent > maxFeeStroops) log(`warning: a real run would stop at --max-fee-xlm ${maxFeeXlm} (estimate ${(spent / 1e7).toFixed(4)} XLM)`);
  }
} catch (err) {
  const report = buildReport();
  report.error = oneLine(err);
  writeJson(report);
  fail(`${report.error}${/stellar\.expert/.test(report.error) ? " (retry with --no-expert to skip stellar.expert)" : ""}`, 1);
}

const report = buildReport();

// Human summary.
const shown = command === "inspect" ? state.rows : state.rows.filter((r) => r.status !== "live");
for (const r of shown) {
  const left = r.daysLeft === null ? "-" : `${r.daysLeft}d`;
  console.log(`${r.status.padEnd(8)} ${left.padStart(7)}  ${String(r.liveUntilLedgerSeq ?? "-").padStart(9)}  ${r.durability.padEnd(10)} ${r.label}`);
}
console.log(`\n${command}${report.dryRun && command !== "inspect" ? " (dry run)" : ""} on ${network} at ledger ${state.latestLedger}`);
console.log(Object.entries(report.counts).map(([k, v]) => `${k} ${v}`).join(" · "));
if (report.feeStroops) console.log(`${report.dryRun ? "estimated resource fee" : "fees bid"}: ${(report.feeStroops / 1e7).toFixed(4)} XLM`);
for (const [c, cov] of Object.entries(state.coverage)) {
  console.log(`${c}: ${cov.documents} documents, ${cov.nodeKeysKnown} of ${cov.nodeCountOnChain} node keys known`);
}
for (const t of report.transactions) console.log(`tx ${t.hash} ${t.ok ? "ok" : t.unconfirmed ? "UNCONFIRMED" : "FAILED"} (${t.entries} entries)`);
for (const f of report.failed) console.log(`failed ${f.key.slice(0, 24)}… ${f.error}`);
for (const u of report.unrestorable) console.log(`cannot restore ${u.label}: ${u.reason}`);
writeJson(report);

// Exit codes: 0 done, 1 a batch failed, was unconfirmed or hit the fee cap (or a runtime error), 2 usage, 3 extend met archived entries.
if (report.counts.failed || report.counts.unconfirmed) process.exit(1);
if (command === "extend" && report.counts.archived) {
  console.error(`warning: ${report.counts.archived} archived entries can't be extended; run restore first`);
  process.exit(3);
}
process.exit(0);
