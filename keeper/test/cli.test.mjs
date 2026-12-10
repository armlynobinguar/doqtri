// The CLI's configuration checks: each exits before any network call.
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";

const bin = fileURLToPath(new URL("../bin/doqtri-keeper.mjs", import.meta.url));
const env = { ...process.env, KEEPER_SECRET: "", KEEPER_APP_TOKEN: "", KEEPER_APP_URL: "", KEEPER_DAILY_CAP_XLM: "" };
const run = (args, extraEnv = {}) => spawnSync(process.execPath, [bin, ...args], { encoding: "utf8", env: { ...env, ...extraEnv } });
// Nothing listens here: a test that reached the network would fail with exit 1, not 2.
const offline = ["--rpc", "http://127.0.0.1:9"];

describe("CLI configuration", () => {
  it("prints help and lists the new options", () => {
    const res = run(["--help"]);
    expect(res.status).toBe(0);
    for (const flag of ["--wallets", "--alert-days", "--daily-cap-xlm", "--app-url", "--summary-md"]) expect(res.stdout).toContain(flag);
  });

  it("needs a key for a real extend, not for a dry run's checks", () => {
    expect(run(["extend", ...offline]).stderr).toMatch(/KEEPER_SECRET/);
    expect(run(["extend", ...offline]).status).toBe(2);
  });

  it("refuses --alert-days above --threshold-days", () => {
    const res = run(["inspect", ...offline, "--alert-days", "40"]);
    expect(res.status).toBe(2);
    expect(res.stderr).toMatch(/--alert-days/);
  });

  it("refuses --app-url without KEEPER_APP_TOKEN", () => {
    const res = run(["inspect", ...offline, "--app-url", "https://app.example"]);
    expect(res.status).toBe(2);
    expect(res.stderr).toMatch(/KEEPER_APP_TOKEN/);
  });

  it("refuses a bad --daily-cap-xlm from the environment", () => {
    const res = run(["inspect", ...offline], { KEEPER_DAILY_CAP_XLM: "-1" });
    expect(res.status).toBe(2);
    expect(res.stderr).toMatch(/--daily-cap-xlm/);
  });

  it("needs --contract on a network outside the catalog", () => {
    const res = run(["inspect", ...offline, "--network-passphrase", "Standalone Network ; February 2017"]);
    expect(res.status).toBe(2);
    expect(res.stderr).toMatch(/pass --contract/);
  });

  it("refuses an account address in a wallets file", () => {
    const dir = mkdtempSync(join(tmpdir(), "keeper-"));
    const file = join(dir, "wallets.txt");
    writeFileSync(file, `${Keypair.random().publicKey()}\n`);
    const res = run(["inspect", ...offline, "--wallets", file]);
    expect(res.status).toBe(2);
    expect(res.stderr).toMatch(/not a wallet contract address/);
  });

  it("refuses a keys-file line for a contract the run does not keep", () => {
    const dir = mkdtempSync(join(tmpdir(), "keeper-"));
    const file = join(dir, "keys.txt");
    writeFileSync(file, "reviewers doc-1\n");
    const res = run(["inspect", ...offline, "--contract", "CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ", "--keys", file]);
    expect(res.status).toBe(2);
    expect(res.stderr).toMatch(/no signoff contract/);
  });
});
