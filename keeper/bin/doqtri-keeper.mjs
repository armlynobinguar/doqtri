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
  --dry-run                      simulate only: no signing, no submit
  --secret-file <path>           operator secret key (else env KEEPER_SECRET)
  --rpc <url>                    Stellar RPC (env KEEPER_RPC_URL; default testnet)
  --network-passphrase <p>       (env KEEPER_NETWORK_PASSPHRASE; default testnet)
  --allow-mainnet                required to run against the public network
  --json <path>                  write the full report as JSON
`;

function fail(msg) {
  console.error(`doqtri-keeper: ${msg}`);
  process.exit(2);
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

const { latestLedger, reads, entries, coverage } = await collect(server, {
  contracts,
  extraKeys,
  expertUrl: opt["no-expert"] ? null : EXPERT_API[passphrase],
  useEvents: !opt["no-events"],
  log,
});
const rows = inspectRows(entries, reads, latestLedger, thresholdLedgers);

let report;
if (command === "inspect") {
  report = summarize({ command, network, latestLedger, dryRun: true, rows });
} else {
  const sel = command === "extend" ? selectForExtend(rows) : selectForRestore(rows);
  const results = [];
  const keyById = new Map(entries.map((e) => [e.id, e.key]));
  const plan = batches(sel.selected, batchSize);
  for (const [i, batch] of plan.entries()) {
    const keys = batch.map((r) => keyById.get(r.key));
    const res = await sendFootprintTx(server, { kind: command, keys, extendTo, signer, passphrase, dryRun });
    results.push({ keys: batch.map((r) => r.key), ...res });
    log(`batch ${i + 1}/${plan.length}: ${batch.length} entries ${res.ok ? (res.hash ? `ok ${res.hash}` : `simulated, resource fee ${res.fee} stroops`) : `FAILED ${res.error}`}`);
  }
  report = summarize({ command, network, latestLedger, dryRun, rows, skipped: sel.skipped, unrestorable: sel.unrestorable ?? [], results });
  report.plan = { thresholdLedgers, extendToLedgers: command === "extend" ? extendTo : null, batchSize, batches: plan.length, selected: sel.selected.map((r) => r.label) };
}
report.contracts = contracts;
report.coverage = coverage;
if (signer) report.operator = signer.publicKey();

// Human summary.
const shown = command === "inspect" ? rows : rows.filter((r) => r.status !== "live");
for (const r of shown) {
  const left = r.daysLeft === null ? "-" : `${r.daysLeft}d`;
  console.log(`${r.status.padEnd(8)} ${left.padStart(7)}  ${String(r.liveUntilLedgerSeq ?? "-").padStart(9)}  ${r.durability.padEnd(10)} ${r.label}`);
}
console.log(`\n${command}${report.dryRun && command !== "inspect" ? " (dry run)" : ""} on ${network} at ledger ${latestLedger}`);
console.log(Object.entries(report.counts).map(([k, v]) => `${k} ${v}`).join(" · "));
if (report.feeStroops) console.log(`${report.dryRun ? "estimated resource fee" : "fees bid"}: ${(report.feeStroops / 1e7).toFixed(4)} XLM`);
for (const [c, cov] of Object.entries(coverage)) {
  console.log(`${c}: ${cov.documents} documents, ${cov.nodeKeysKnown} of ${cov.nodeCountOnChain} node keys known`);
}
for (const t of report.transactions) console.log(`tx ${t.hash} ${t.ok ? "ok" : "FAILED"} (${t.entries} entries)`);
for (const f of report.failed) console.log(`failed ${f.key.slice(0, 24)}… ${f.error}`);
for (const u of report.unrestorable) console.log(`cannot restore ${u.label}: ${u.reason}`);
if (opt.json) writeFileSync(opt.json, `${JSON.stringify(report, null, 2)}\n`);
process.exit(report.counts.failed ? 1 : 0);
