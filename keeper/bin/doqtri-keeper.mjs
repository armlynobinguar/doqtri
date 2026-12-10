#!/usr/bin/env node
// doqtri-keeper: keep the storage of every contract and wallet Doqtri depends on live. See ../README.md.
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { Keypair, Networks, rpc } from "@stellar/stellar-sdk";
import { EXPERT_API, collect, sendFootprintTx } from "../src/chain.mjs";
import { parseKeyLine } from "../src/keys.mjs";
import { batches, blockingArchived, daysToLedgers, findAlerts, inspectRows, runCapStroops, selectForExtend, selectForRestore, summarize, summarizeByRole } from "../src/plan.mjs";
import { fetchAppContext, postRunRecord, runRecord } from "../src/report.mjs";
import { sendBatches } from "../src/run.mjs";
import { markdownSummary } from "../src/summary.mjs";
import { networkName, resolveTargets, roleIds } from "../src/targets.mjs";
import { parseWalletList } from "../src/wallets.mjs";

const HELP = `doqtri-keeper <inspect|extend|restore> [options]

  inspect   read-only: every entry's live-until ledger, days left and status
  extend    ExtendFootprintTTL for live entries within --threshold-days of expiry
  restore   RestoreFootprint for archived persistent entries

What it keeps (default: every Doqtri contract on the network, see src/targets.mjs)
  --contract <C...[:provider[:role]]>  keep only these (repeatable). Providers:
                                 registry, signoff, market, generic, wallet
  --wallets <file|->             passkey wallet addresses, one C... per line (repeatable)
  --no-wallets                   don't look for wallets in registry, signoff and market data
  --report-archived-wallets      list archived wallet entries without alerting or exit 3
                                 (env KEEPER_REPORT_ARCHIVED_WALLETS=true); archived
                                 contracts, and the shared verifier and policy, still alert
  --keys <file|->                extra keys, one per line (repeatable; - is stdin):
                                 <doc_id> | doc <id> | node <doc> <node> |
                                 workspace <id> | docws <doc> | reviewers <doc> |
                                 attest <doc> <version> | template <id> |
                                 purchase <template> <buyer> | xdr:<LedgerKey base64>
  --no-expert                    skip the stellar.expert storage listing
  --no-events                    skip RPC event discovery

When and how much
  --threshold-days <n>           extend entries with at most n days left (default 30)
  --extend-to-days <n>           extend them to n days from now (default 90)
  --alert-days <n>               exit 4 when an entry with at most n days left is
                                 not extended by this run (default 14)
  --batch-size <n>               entries per transaction (default 20)
  --max-fee-xlm <n>              stop before the run's fees pass n XLM (default 25)
  --daily-cap-xlm <n>            also stay within n XLM per rolling 24 hours, as
                                 the app's run log counts it (env KEEPER_DAILY_CAP_XLM)
  --dry-run                      simulate only: no signing, no submit

Network and key
  --secret-file <path>           operator secret key (else env KEEPER_SECRET)
  --rpc <url>                    Stellar RPC (env KEEPER_RPC_URL; default testnet)
  --network-passphrase <p>       (env KEEPER_NETWORK_PASSPHRASE; default testnet)
  --allow-mainnet                required to run against the public network

Reporting
  --json <path>                  write the full report as JSON
  --summary-md <path>            append a Markdown summary (e.g. $GITHUB_STEP_SUMMARY)
  --app-url <url>                the Doqtri app (env KEEPER_APP_URL): read its wallets
                                 and 24-hour spend, and record the run there. Needs
                                 env KEEPER_APP_TOKEN
  --trigger <name>               recorded with the run: schedule, manual... (env KEEPER_TRIGGER)
  --run-url <url>                link recorded with the run (env KEEPER_RUN_URL)

Exit codes: 0 done · 1 a batch failed, was unconfirmed or hit the fee cap, or
the run hit an error · 2 usage or configuration · 3 extend found archived
entries · 4 an entry within --alert-days was left unextended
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
    wallets: { type: "string", multiple: true },
    "no-wallets": { type: "boolean" },
    "report-archived-wallets": { type: "boolean" },
    "alert-days": { type: "string", default: "14" },
    "daily-cap-xlm": { type: "string" },
    "summary-md": { type: "string" },
    "app-url": { type: "string" },
    trigger: { type: "string" },
    "run-url": { type: "string" },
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

const num = (name, value = opt[name]) => {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) fail(`--${name} must be a positive number`);
  return n;
};
const thresholdLedgers = daysToLedgers(num("threshold-days"));
const extendTo = daysToLedgers(num("extend-to-days"));
const alertLedgers = daysToLedgers(num("alert-days"));
const batchSize = num("batch-size");
if (!Number.isInteger(batchSize)) fail("--batch-size must be an integer");
const maxFeeXlm = num("max-fee-xlm");
const dailyRaw = opt["daily-cap-xlm"] ?? process.env.KEEPER_DAILY_CAP_XLM?.trim();
const dailyCapXlm = dailyRaw ? num("daily-cap-xlm", dailyRaw) : null;
if (extendTo <= thresholdLedgers) fail("--extend-to-days must be above --threshold-days, or an extended entry is selected again next run");
if (alertLedgers > thresholdLedgers) fail("--alert-days must not be above --threshold-days: the keeper only extends inside the threshold");

const network = networkName(passphrase) ?? passphrase;
let contracts;
try {
  contracts = resolveTargets(networkName(passphrase), opt.contract ?? []);
} catch (err) {
  fail(err.message);
}
const readInput = (file) => readFileSync(file === "-" ? 0 : file, "utf8");
let extraKeys;
let listedWallets;
try {
  extraKeys = (opt.keys ?? []).flatMap((file) => readInput(file).split("\n").map((line) => parseKeyLine(line, roleIds(contracts))).filter(Boolean));
  listedWallets = (opt.wallets ?? []).flatMap((file) => parseWalletList(readInput(file)));
} catch (err) {
  fail(err.message);
}

const appUrl = opt["app-url"] ?? process.env.KEEPER_APP_URL?.trim() ?? "";
const appToken = process.env.KEEPER_APP_TOKEN?.trim() ?? "";
if (appUrl && !appToken) fail("--app-url needs KEEPER_APP_TOKEN in the environment");
const trigger = opt.trigger ?? process.env.KEEPER_TRIGGER?.trim() ?? "manual";
const reportArchivedWallets = Boolean(opt["report-archived-wallets"]) || process.env.KEEPER_REPORT_ARCHIVED_WALLETS?.trim() === "true";
const runUrl = opt["run-url"] ?? process.env.KEEPER_RUN_URL?.trim() ?? null;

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
const startedAt = new Date().toISOString();

// What is known so far, so a run that dies halfway still reports it.
const state = { latestLedger: null, rows: [], coverage: {}, wallets: null, sel: null, plan: null, results: [], extended: new Set(), cap: null, stoppedBy: null };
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
  if (state.plan) report.plan = { ...state.plan, batchesSent: state.results.length, stoppedBy: state.stoppedBy };
  report.maxFeeXlm = maxFeeXlm;
  report.dailyCapXlm = dailyCapXlm;
  report.capStroops = state.cap?.capStroops ?? null;
  report.capLimitedBy = state.cap?.limitedBy ?? null;
  report.contracts = contracts;
  report.coverage = state.coverage;
  report.wallets = state.wallets;
  report.byRole = summarizeByRole(state.rows, { extended: state.extended, extendToLedgers: command === "extend" ? extendTo : null });
  report.alerts = findAlerts(state.rows, { alertLedgers, extended: state.extended, reportArchivedWallets });
  report.blockingArchived = blockingArchived(state.rows, { reportArchivedWallets });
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

// Exit codes: 0 done, 1 a batch failed, was unconfirmed or hit the fee cap (or a runtime error), 2 usage, 3 extend met archived entries, 4 alerts.
function exitCodeOf(report) {
  if (report.error || report.counts.failed || report.counts.unconfirmed) return 1;
  if (command === "extend" && report.blockingArchived) return 3;
  if (report.alerts.length) return 4;
  return 0;
}

/** Summary file and the app's run log; neither changes the exit code. */
async function publish(report, exitCode) {
  const record = runRecord(report, { trigger, startedAt, finishedAt: new Date().toISOString(), exitCode, runUrl, extendToLedgers: command === "extend" ? extendTo : null, extended: state.extended });
  if (opt["summary-md"]) appendFileSync(opt["summary-md"], markdownSummary(record));
  if (appUrl) {
    const posted = await postRunRecord(appUrl, appToken, record);
    if (!posted.ok) log(`warning: the run was not recorded in the app: ${oneLine(posted.error)}`);
  }
}

try {
  const served = (
    await server.getNetwork().catch((err) => {
      throw new Error(`RPC ${new URL(rpcUrl).origin} unreachable: ${err?.message ?? err}`);
    })
  ).passphrase;
  if (served !== passphrase) fail(`the RPC serves "${served}", not "${passphrase}"`);

  let spent24hStroops = null;
  const appWallets = [];
  if (appUrl) {
    try {
      const ctx = await fetchAppContext(appUrl, appToken, network);
      spent24hStroops = ctx.spent24hStroops;
      appWallets.push(...ctx.wallets);
      log(`app: ${ctx.wallets.length} passkey wallets, ${(ctx.spent24hStroops / 1e7).toFixed(4)} XLM spent by the keeper in the last 24 hours`);
    } catch (err) {
      log(`warning: could not read the app's wallets and spend (${oneLine(err)}); going on with discovered wallets and the run cap`);
    }
  }
  state.cap = runCapStroops({ maxFeeXlm, dailyCapXlm, spent24hStroops });
  if (state.cap.note) log(`warning: --daily-cap-xlm: ${state.cap.note}`);

  const found = await collect(server, {
    contracts,
    extraKeys,
    wallets: [...new Set([...listedWallets, ...appWallets])],
    walletDiscovery: !opt["no-wallets"],
    expertUrl: opt["no-expert"] ? null : EXPERT_API[passphrase],
    useEvents: !opt["no-events"],
    log,
  });
  state.latestLedger = found.latestLedger;
  state.coverage = found.coverage;
  state.wallets = found.wallets;
  state.rows = inspectRows(found.entries, found.reads, found.latestLedger, thresholdLedgers);

  if (command !== "inspect") {
    state.sel = command === "extend" ? selectForExtend(state.rows) : selectForRestore(state.rows);
    const keyById = new Map(found.entries.map((e) => [e.id, e.key]));
    const plan = batches(state.sel.selected, batchSize);
    state.plan = { thresholdLedgers, extendToLedgers: command === "extend" ? extendTo : null, batchSize, batches: plan.length, selected: state.sel.selected.map((r) => r.label) };
    const out = await sendBatches({
      plan,
      capStroops: state.cap.capStroops,
      dryRun,
      log,
      send: (batch, canSpend) => sendFootprintTx(server, { kind: command, keys: batch.map((r) => keyById.get(r.key)), extendTo, signer, passphrase, dryRun, canSpend }),
    });
    state.results = out.results;
    state.extended = out.extended;
    state.stoppedBy = out.stoppedBy;
  }
} catch (err) {
  const report = buildReport();
  report.error = oneLine(err);
  writeJson(report);
  await publish(report, 1);
  fail(`${report.error}${/stellar\.expert/.test(report.error) ? " (retry with --no-expert to skip stellar.expert)" : ""}`, 1);
}

const report = buildReport();

// Human summary.
const shown = command === "inspect" ? state.rows : state.rows.filter((r) => r.status !== "live");
for (const r of shown) {
  const left = r.daysLeft === null ? "-" : `${r.daysLeft}d`;
  console.log(`${r.status.padEnd(8)} ${left.padStart(7)}  ${String(r.liveUntilLedgerSeq ?? "-").padStart(9)}  ${r.durability.padEnd(10)} ${(r.role ?? "").padEnd(17)} ${r.label}`);
}
console.log(`\n${command}${report.dryRun && command !== "inspect" ? " (dry run)" : ""} on ${network} at ledger ${state.latestLedger}`);
console.log(Object.entries(report.counts).map(([k, v]) => `${k} ${v}`).join(" · "));
for (const [role, s] of Object.entries(report.byRole)) {
  const days = (n) => (n === null ? "-" : `${(n / 17280).toFixed(1)}d`);
  console.log(`${role.padEnd(17)} ${String(s.checked).padStart(5)} checked · ${s.extended} extended · fewest left ${days(s.minLedgersLeft)} → ${days(s.minLedgersLeftAfter)}`);
}
if (report.feeStroops) console.log(`${report.dryRun ? "estimated resource fee" : "fees bid"}: ${(report.feeStroops / 1e7).toFixed(4)} XLM (cap ${(report.capStroops / 1e7).toFixed(4)} XLM, ${report.capLimitedBy})`);
for (const [c, cov] of Object.entries(state.coverage)) {
  console.log(`${c}: ${cov.documents} documents, ${cov.nodeKeysKnown} of ${cov.nodeCountOnChain} node keys known`);
}
if (state.wallets) console.log(`passkey wallets: ${state.wallets.found.length} kept of ${state.wallets.candidates} contract addresses checked`);
for (const t of report.transactions) console.log(`tx ${t.hash} ${t.ok ? "ok" : t.unconfirmed ? "UNCONFIRMED" : "FAILED"} (${t.entries} entries)`);
for (const f of report.failed) console.log(`failed ${f.key.slice(0, 24)}… ${f.error}`);
for (const u of report.unrestorable) console.log(`cannot restore ${u.label}: ${u.reason}`);
for (const a of report.alerts.slice(0, 50)) console.log(`ALERT ${a.role ?? ""} ${a.label}: ${a.reason}${a.daysLeft === null ? "" : `, ${a.daysLeft}d left`}`);
writeJson(report);

const exitCode = exitCodeOf(report);
await publish(report, exitCode);
if (exitCode === 3) console.error(`warning: ${report.blockingArchived} archived entries can't be extended; run restore first`);
if (reportArchivedWallets && report.counts.archived > report.blockingArchived) {
  console.error(`note: ${report.counts.archived - report.blockingArchived} archived wallet entries reported only (--report-archived-wallets)`);
}
if (exitCode === 4) console.error(`warning: ${report.alerts.length} entries are within --alert-days ${opt["alert-days"]} of expiry and were not extended`);
process.exit(exitCode);
