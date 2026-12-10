// scripts/ci-run.sh, the workflow's run step, with a stand-in `node` that records its arguments.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const script = fileURLToPath(new URL("../scripts/ci-run.sh", import.meta.url));
const hasBash = spawnSync("bash", ["-c", "exit 0"]).status === 0;

function run(env, fakeExit = 0) {
  const dir = mkdtempSync(join(tmpdir(), "keeper-ci-"));
  const argsFile = join(dir, "args.txt");
  const fake = join(dir, "node");
  writeFileSync(fake, `#!/usr/bin/env bash\nprintf '%s\\n' "$@" > "$ARGS_FILE"\nexit ${fakeExit}\n`);
  chmodSync(fake, 0o755);
  const res = spawnSync("bash", [script], {
    encoding: "utf8",
    env: { PATH: `${dir}${delimiter}${process.env.PATH}`, ARGS_FILE: argsFile, ...env },
  });
  let args = null;
  try {
    args = readFileSync(argsFile, "utf8").trim().split("\n");
  } catch {}
  return { status: res.status, out: res.stdout, args };
}

describe.skipIf(!hasBash)("ci-run.sh", () => {
  it("extends on testnet with the key, the cap and the report paths", () => {
    const r = run({ NETWORK: "testnet", MODE: "extend", KEEPER_SECRET: "S-test", MAX_FEE_XLM: "12" });
    expect(r.status).toBe(0);
    expect(r.args.slice(0, 2)).toEqual(["bin/doqtri-keeper.mjs", "extend"]);
    expect(r.args).not.toContain("--dry-run");
    expect(r.args.join(" ")).toMatch(/--max-fee-xlm 12 --json report\.json/);
    expect(r.out).toMatch(/not recorded on the ops dashboard/);
  });

  it("falls back to a dry run without a key, and says so", () => {
    const r = run({ NETWORK: "testnet", MODE: "extend" });
    expect(r.args).toContain("--dry-run");
    expect(r.out).toMatch(/::warning::no keeper key for testnet/);
  });

  it("refuses mainnet unless it is enabled and has an RPC", () => {
    expect(run({ NETWORK: "mainnet", MODE: "dry-run" })).toMatchObject({ status: 2, args: null });
    expect(run({ NETWORK: "mainnet", MODE: "dry-run", KEEPER_MAINNET_ENABLED: "true" }).out).toMatch(/KEEPER_MAINNET_RPC_URL/);
    const ok = run({ NETWORK: "mainnet", MODE: "dry-run", KEEPER_MAINNET_ENABLED: "true", KEEPER_RPC_URL: "https://rpc.example" });
    expect(ok.status).toBe(0);
    expect(ok.args).toContain("--allow-mainnet");
  });

  it("passes the keeper's exit code through with an error line", () => {
    const r = run({ NETWORK: "testnet", MODE: "inspect" }, 4);
    expect(r.status).toBe(4);
    expect(r.out).toMatch(/::error::entries close to expiry were not extended/);
  });
});
