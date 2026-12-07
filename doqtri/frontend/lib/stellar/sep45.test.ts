import { afterEach, describe, expect, it, vi } from "vitest";
import { Address, authorizeEntry, Keypair, Networks, rpc, SorobanDataBuilder, StrKey, xdr } from "@stellar/stellar-sdk";
import {
  buildSep45Challenge,
  CHALLENGE_LEDGERS,
  readSep45Challenge,
  sep45Config,
  sep45LatestLedger,
  simulateSep45,
  WEB_AUTH_WASM_HASH,
  type Sep45Config,
} from "./sep45";
import { CHALLENGE_TIMEOUT_SECONDS } from "./sep10";
import { decodeEntries, encodeEntries, WEB_AUTH_FUNCTION, writesOnlyNonces } from "./sep45-entries";
import { bindingHash } from "@/lib/web-auth";

/*
 * SEP-45 (WP-4.8, DOQ-66): challenges built with generated keys, and every
 * way a returned pair of entries must be refused before it is simulated. No
 * network: the wallet's own signature is checked by the ledger (simulateSep45),
 * whose RPC is a fake here. The contract IDs are made up.
 */

const SITE = "https://doqtri.test";
const server = Keypair.random();
const other = Keypair.random();
const CONTRACT = StrKey.encodeContract(Buffer.alloc(32, 7));
const WALLET = StrKey.encodeContract(Buffer.alloc(32, 9));
const BINDING = bindingHash("binding-value");
const LEDGER = 1000;
const NOW = Date.UTC(2026, 11, 7);

const env = (overrides: Record<string, string | undefined> = {}) => ({
  STELLAR_WEB_AUTH_SEP45: "1",
  STELLAR_WEB_AUTH_SIGNING_KEY: server.publicKey(),
  STELLAR_WEB_AUTH_SIGNING_SECRET: server.secret(),
  STELLAR_WEB_AUTH_CONTRACT_ID: CONTRACT,
  ...overrides,
});

function config(site = SITE, overrides: Record<string, string | undefined> = {}): Sep45Config {
  const result = sep45Config(env(overrides), site, Networks.TESTNET);
  if (!result.ok) throw new Error("test config refused");
  return result.config;
}

const cfg = config();
const challenge = (c = cfg, now = NOW) => buildSep45Challenge(c, WALLET, BINDING, LEDGER, now);

// What a forger can vary. The defaults make the pair this server would issue.
type Fields = Record<string, string | xdr.ScVal>;
const fields = (overrides: Fields = {}): Fields => ({
  account: WALLET,
  home_domain: "doqtri.test",
  nonce: `${"ab".repeat(16)}.${Math.floor(NOW / 1000) + CHALLENGE_TIMEOUT_SECONDS}.${BINDING.toString("hex")}`,
  web_auth_domain: "doqtri.test",
  web_auth_domain_account: server.publicKey(),
  ...overrides,
});
const map = (f: Fields) =>
  xdr.ScVal.scvMap(
    Object.keys(f)
      .sort()
      .map((key) => {
        const value = f[key];
        return new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val: typeof value === "string" ? xdr.ScVal.scvString(value) : value });
      }),
  );
type Call = { contractId?: string; fn?: string; args?: xdr.ScVal[]; sub?: boolean };
const invocation = ({ contractId = CONTRACT, fn = WEB_AUTH_FUNCTION, args = [map(fields())], sub = false }: Call = {}) => {
  const call = () =>
    xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({ contractAddress: Address.fromString(contractId).toScAddress(), functionName: fn, args }),
    );
  return new xdr.SorobanAuthorizedInvocation({
    function: call(),
    subInvocations: sub ? [new xdr.SorobanAuthorizedInvocation({ function: call(), subInvocations: [] })] : [],
  });
};
const entry = (address: string, call: Call = {}) =>
  new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: Address.fromString(address).toScAddress(),
        nonce: xdr.Int64.fromString("7"),
        signatureExpirationLedger: 0,
        signature: xdr.ScVal.scvVoid(),
      }),
    ),
    rootInvocation: invocation(call),
  });
const sign = (unsigned: xdr.SorobanAuthorizationEntry, keypair = server) =>
  authorizeEntry(unsigned, keypair, LEDGER + CHALLENGE_LEDGERS, Networks.TESTNET);
/** A pair for one call: the wallet's entry unsigned, the server's signed by `signer`. */
const pair = async (call: Call = {}, signer = server) =>
  encodeEntries([entry(WALLET, call), await sign(entry(server.publicKey(), call), signer)]);
const read = (entries: string, c = cfg, now = NOW) => readSep45Challenge(entries, c, now);

afterEach(() => vi.restoreAllMocks());

describe("sep45Config", () => {
  it("is off unless STELLAR_WEB_AUTH_SEP45 is 1 or true", () => {
    expect(sep45Config(env({ STELLAR_WEB_AUTH_SEP45: undefined }), SITE)).toEqual({ ok: false, reason: "off" });
    expect(sep45Config(env({ STELLAR_WEB_AUTH_SEP45: "0" }), SITE)).toEqual({ ok: false, reason: "off" });
    expect(sep45Config(env({ STELLAR_WEB_AUTH_SEP45: " TRUE " }), SITE).ok).toBe(true);
  });

  it("needs the signing key pair and a contract ID, and names what is missing but never a key", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(sep45Config(env({ STELLAR_WEB_AUTH_CONTRACT_ID: undefined }), SITE)).toEqual({
      ok: false,
      reason: "misconfigured",
      problem: "STELLAR_WEB_AUTH_CONTRACT_ID is missing or not a C… contract",
    });
    expect(sep45Config(env({ STELLAR_WEB_AUTH_CONTRACT_ID: server.publicKey() }), SITE)).toMatchObject({ reason: "misconfigured" });
    expect(sep45Config(env({ STELLAR_WEB_AUTH_SIGNING_SECRET: other.secret() }), SITE)).toMatchObject({
      reason: "misconfigured",
      problem: "STELLAR_WEB_AUTH_SIGNING_SECRET does not belong to STELLAR_WEB_AUTH_SIGNING_KEY",
    });
    const logged = error.mock.calls.flat().join(" ");
    expect(logged).not.toContain(other.secret());
    expect(logged).not.toContain(server.secret());
  });

  it("on mainnet is served only with the deployment's own RPC (SOROBAN_RPC_URL)", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(sep45Config(env(), SITE, Networks.PUBLIC)).toMatchObject({ ok: false, reason: "misconfigured" });
    expect(sep45Config(env({ SOROBAN_RPC_URL: " " }), SITE, Networks.PUBLIC).ok).toBe(false);
    expect(sep45Config(env({ SOROBAN_RPC_URL: "https://rpc.example/key" }), SITE, Networks.PUBLIC).ok).toBe(true);
    // Testnet may use the public RPC.
    expect(sep45Config(env(), SITE, Networks.TESTNET).ok).toBe(true);
  });

  it("takes the domains from the site URL and names its own endpoint as issuer", () => {
    expect(cfg).toMatchObject({
      homeDomain: "doqtri.test",
      webAuthDomain: "doqtri.test",
      issuer: "https://doqtri.test/api/auth/sep45",
      contractId: CONTRACT,
    });
  });
});

describe("buildSep45Challenge", () => {
  it("answers two entries for web_auth_verify on the contract: the wallet's unsigned, the server's signed", async () => {
    const entries = decodeEntries(await challenge())!;
    expect(entries).toHaveLength(2);
    for (const e of entries) {
      const call = e.rootInvocation().function().contractFn();
      expect(Address.fromScAddress(call.contractAddress()).toString()).toBe(CONTRACT);
      expect(call.functionName().toString()).toBe("web_auth_verify");
      expect(e.rootInvocation().subInvocations()).toHaveLength(0);
      // Soroban refuses a map whose keys are not sorted.
      const keys = call.args()[0].map()!.map((m) => m.key().sym().toString());
      expect(keys).toEqual(["account", "home_domain", "nonce", "web_auth_domain", "web_auth_domain_account"]);
    }
    const [wallet, own] = entries.map((e) => e.credentials().address());
    expect(Address.fromScAddress(wallet.address()).toString()).toBe(WALLET);
    expect(wallet.signature().switch().name).toBe("scvVoid");
    expect(Address.fromScAddress(own.address()).toString()).toBe(server.publicKey());
    expect(own.signatureExpirationLedger()).toBe(LEDGER + CHALLENGE_LEDGERS);
    expect(own.signature().switch().name).toBe("scvVec");
  });

  it("reads back as the account, the binding and the 15-minute expiry it was built with", async () => {
    const result = read(await challenge());
    expect(result).toMatchObject({
      ok: true,
      account: WALLET,
      bindingHash: BINDING.toString("hex"),
      expiresAt: new Date(NOW + CHALLENGE_TIMEOUT_SECONDS * 1000),
    });
  });

  it("never repeats a nonce", async () => {
    const [a, b] = [read(await challenge()), read(await challenge())];
    expect(a.ok && b.ok && a.nonce !== b.nonce).toBe(true);
  });
});

describe("readSep45Challenge refuses", () => {
  it("another contract, another function, and a sub-invocation", async () => {
    expect(read(await pair({ contractId: StrKey.encodeContract(Buffer.alloc(32, 8)) }))).toEqual({ ok: false, reason: "contract" });
    expect(read(await pair({ fn: "transfer" }))).toEqual({ ok: false, reason: "function" });
    expect(read(await pair({ sub: true }))).toEqual({ ok: false, reason: "sub-invocations" });
  });

  it("arguments that are not exactly the five strings", async () => {
    const refused = { ok: false, reason: "arguments" };
    expect(read(await pair({ args: [map(fields({ client_domain: "wallet.example" }))] }))).toEqual(refused);
    const withoutNonce = Object.fromEntries(Object.entries(fields()).filter(([key]) => key !== "nonce"));
    expect(read(await pair({ args: [map(withoutNonce)] }))).toEqual(refused);
    expect(read(await pair({ args: [map(fields({ nonce: xdr.ScVal.scvU32(1) }))] }))).toEqual(refused);
    expect(read(await pair({ args: [map(fields()), map(fields())] }))).toEqual(refused);
    expect(read(await pair({ args: [xdr.ScVal.scvString("account")] }))).toEqual(refused);
  });

  it("entries whose arguments differ from each other", async () => {
    const entries = encodeEntries([
      entry(WALLET, { args: [map(fields({ home_domain: "evil.test" }))] }),
      await sign(entry(server.publicKey())),
    ]);
    expect(read(entries)).toEqual({ ok: false, reason: "arguments" });
  });

  it("another home domain or web auth domain, even under this server's own signature", async () => {
    // A challenge this key signed for another of its hosts (a preview) is not this host's.
    expect(read(await challenge(config("https://preview.doqtri.test")))).toEqual({ ok: false, reason: "home-domain" });
    expect(read(await pair({ args: [map(fields({ web_auth_domain: "evil.test" }))] }))).toEqual({ ok: false, reason: "web-auth-domain" });
  });

  it("another server account, and an account that is not a contract", async () => {
    expect(read(await pair({ args: [map(fields({ web_auth_domain_account: other.publicKey() }))] }))).toEqual({
      ok: false,
      reason: "server-account",
    });
    expect(read(await pair({ args: [map(fields({ account: other.publicKey() }))] }))).toEqual({ ok: false, reason: "account" });
  });

  it("a missing entry, a third one, and credentials that are not an address", async () => {
    const own = await sign(entry(server.publicKey()));
    expect(read(encodeEntries([own]))).toEqual({ ok: false, reason: "entries" });
    expect(read(encodeEntries([entry(WALLET), own, entry(WALLET)]))).toEqual({ ok: false, reason: "entries" });
    // Two entries, but none of them the server's.
    expect(read(encodeEntries([entry(WALLET), entry(WALLET)]))).toEqual({ ok: false, reason: "credentials" });
    const sourceAccount = new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
      rootInvocation: invocation(),
    });
    expect(read(encodeEntries([sourceAccount, own]))).toEqual({ ok: false, reason: "credentials" });
  });

  it("a server entry that is unsigned, signed by another key, or changed after signing", async () => {
    const refused = { ok: false, reason: "server-signature" };
    expect(read(encodeEntries([entry(WALLET), entry(server.publicKey())]))).toEqual(refused);
    expect(read(await pair({}, other))).toEqual(refused);

    // The signature covers the nonce, the expiry and the whole invocation.
    const entries = decodeEntries(await challenge())!;
    entries[1].credentials().address().signatureExpirationLedger(LEDGER + 10 * CHALLENGE_LEDGERS);
    expect(read(encodeEntries(entries))).toEqual(refused);
    // Signed for another network: the passphrase is in what is signed.
    const mainnet = sep45Config(env({ SOROBAN_RPC_URL: "https://rpc.example/key" }), SITE, Networks.PUBLIC);
    expect(mainnet.ok && read(await challenge(), mainnet.config)).toEqual(refused);
  });

  it("an expired challenge, to the second", async () => {
    const entries = await challenge();
    expect(read(entries, cfg, NOW + CHALLENGE_TIMEOUT_SECONDS * 1000).ok).toBe(true);
    expect(read(entries, cfg, NOW + (CHALLENGE_TIMEOUT_SECONDS + 1) * 1000)).toEqual({ ok: false, reason: "expired" });
  });

  it("a nonce this server did not write, garbage, and an oversized body", async () => {
    expect(read(await pair({ args: [map(fields({ nonce: "1234" }))] }))).toEqual({ ok: false, reason: "nonce" });
    expect(read("AAAA")).toEqual({ ok: false, reason: "malformed" });
    expect(read("not base64 at all")).toEqual({ ok: false, reason: "malformed" });
    expect(read("A".repeat(40_000))).toEqual({ ok: false, reason: "malformed" });
  });
});

/** An RPC that holds one contract instance and answers what a test sets. */
function fakeRpc(options: { wasm?: string; simulation?: object | Error; ledgers?: Error } = {}) {
  const seen: { xdr?: string; authMode?: string } = {};
  const instance = xdr.LedgerEntryData.contractData(
    new xdr.ContractDataEntry({
      ext: new xdr.ExtensionPoint(0),
      contract: Address.fromString(CONTRACT).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent(),
      val: xdr.ScVal.scvContractInstance(
        new xdr.ScContractInstance({
          executable: xdr.ContractExecutable.contractExecutableWasm(Buffer.from(options.wasm ?? WEB_AUTH_WASM_HASH, "hex")),
          storage: null,
        }),
      ),
    }),
  );
  const fake = {
    getLedgerEntries: async () => {
      if (options.ledgers) throw options.ledgers;
      return { entries: [{ val: instance }] };
    },
    getLatestLedger: async () => ({ sequence: LEDGER }),
    simulateTransaction: async (tx: { toXDR(): string }, _resources: unknown, authMode: string) => {
      seen.xdr = tx.toXDR();
      seen.authMode = authMode;
      if (options.simulation instanceof Error) throw options.simulation;
      return options.simulation ?? { transactionData: {}, result: { auth: [], retval: xdr.ScVal.scvVoid() } };
    },
  };
  return { server: fake as unknown as rpc.Server, seen };
}

describe("the ledger's part", () => {
  const ready = async (c = cfg) => {
    const result = read(await challenge(c), c);
    if (!result.ok) throw new Error("challenge refused");
    return result;
  };

  it("refuses a contract that does not run the reference wasm, and an RPC that cannot be read", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    // A contract ID of its own: one seen running the reference wasm is remembered for the module's life.
    const own = config(SITE, { STELLAR_WEB_AUTH_CONTRACT_ID: StrKey.encodeContract(Buffer.alloc(32, 8)) });
    const upgradable = fakeRpc({ wasm: "ed".repeat(32) });
    expect(await sep45LatestLedger(own, upgradable.server)).toBeNull();
    expect(await simulateSep45(own, await ready(own), upgradable.server)).toBe("unavailable");
    expect(upgradable.seen.xdr).toBeUndefined();

    const down = fakeRpc({ ledgers: new Error("https://rpc.example/?key=not-for-logs") });
    expect(await sep45LatestLedger(own, down.server)).toBeNull();
    expect(error.mock.calls.flat().join(" ")).not.toContain("rpc.example");
  });

  it("answers the latest ledger once the contract runs the reference wasm", async () => {
    expect(await sep45LatestLedger(cfg, fakeRpc().server)).toBe(LEDGER);
  });

  it("simulates web_auth_verify with both entries, enforcing authorization", async () => {
    const { server: rpcServer, seen } = fakeRpc();
    const checked = await ready();
    expect(await simulateSep45(cfg, checked, rpcServer)).toBe("authorized");
    // Without "enforce" the RPC would record what is needed instead of checking it.
    expect(seen.authMode).toBe("enforce");
    const op = xdr.TransactionEnvelope.fromXDR(seen.xdr!, "base64").v1().tx().operations()[0].body().invokeHostFunctionOp();
    const call = op.hostFunction().invokeContract();
    expect(Address.fromScAddress(call.contractAddress()).toString()).toBe(CONTRACT);
    expect(call.functionName().toString()).toBe("web_auth_verify");
    expect(call.args()[0].toXDR().equals(checked.args.toXDR())).toBe(true);
    expect(op.auth().map((e) => e.toXDR("base64"))).toEqual(checked.entries.map((e) => e.toXDR("base64")));
  });

  it("is refused when the simulation fails and unavailable when the RPC does", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const checked = await ready();
    expect(await simulateSep45(cfg, checked, fakeRpc({ simulation: { error: "HostError: Error(Auth, InvalidAction)" } }).server)).toBe("refused");
    expect(await simulateSep45(cfg, checked, fakeRpc({ simulation: new Error("timeout") }).server)).toBe("unavailable");
  });

  it("does not take an empty or near-empty RPC answer for an authorization", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const checked = await ready();
    // What the SDK makes of them: without an error string it calls each a success.
    const parsed = (raw: object) => rpc.parseRawSimulation(raw as rpc.Api.RawSimulateTransactionResponse);
    const empty = parsed({});
    const nearEmpty = parsed({ latestLedger: LEDGER, minResourceFee: "100", transactionData: new SorobanDataBuilder().build().toXDR("base64") });
    for (const simulation of [empty, nearEmpty]) {
      expect(rpc.Api.isSimulationSuccess(simulation)).toBe(true);
      expect(await simulateSep45(cfg, checked, fakeRpc({ simulation }).server)).toBe("unavailable");
    }
    // The same answer with the call's return value is an authorization.
    const returned = parsed({
      latestLedger: LEDGER,
      minResourceFee: "100",
      transactionData: new SorobanDataBuilder().build().toXDR("base64"),
      results: [{ auth: [], xdr: xdr.ScVal.scvVoid().toXDR("base64") }],
    });
    expect(await simulateSep45(cfg, checked, fakeRpc({ simulation: returned }).server)).toBe("authorized");
  });
});

describe("writesOnlyNonces (the app's check on its own simulation)", () => {
  const expected = { serverAccount: server.publicKey(), account: WALLET };
  const stranger = StrKey.encodeContract(Buffer.alloc(32, 5));
  const entry = (owner: string, key: xdr.ScVal) =>
    xdr.LedgerKey.contractData(
      new xdr.LedgerKeyContractData({
        contract: Address.fromString(owner).toScAddress(),
        key,
        durability: xdr.ContractDataDurability.temporary(),
      }),
    );
  const nonce = (owner: string) => entry(owner, xdr.ScVal.scvLedgerKeyNonce(new xdr.ScNonceKey({ nonce: xdr.Int64.fromString("7") })));
  const instance = (owner: string) => entry(owner, xdr.ScVal.scvLedgerKeyContractInstance());
  const code = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.alloc(32, 1) }));
  /** Simulation data that writes `readWrite`; `archived` are the indices it only restores. */
  const writes = (readWrite: xdr.LedgerKey[], archived: number[] = []) => {
    const data = new SorobanDataBuilder().setReadWrite(readWrite).build();
    if (archived.length) {
      data.ext(new xdr.SorobanTransactionDataExt(1, new xdr.SorobanResourcesExtV0({ archivedSorobanEntries: archived })));
    }
    return data;
  };

  it("allows the two accounts' nonces", () => {
    expect(writesOnlyNonces(writes([]), expected)).toBe(true);
    expect(writesOnlyNonces(writes([nonce(WALLET), nonce(server.publicKey())]), expected)).toBe(true);
  });

  it("skips what the simulation only restores: the web-auth instance, or a wallet's own archived entries", () => {
    const restored = [nonce(server.publicKey()), nonce(WALLET), instance(CONTRACT), instance(WALLET), entry(WALLET, xdr.ScVal.scvSymbol("signers")), code];
    expect(writesOnlyNonces(writes(restored, [2, 3, 4, 5]), expected)).toBe(true);
    // The same keys are refused when they are written, not restored; so is one left out of the list.
    expect(writesOnlyNonces(writes(restored), expected)).toBe(false);
    expect(writesOnlyNonces(writes(restored, [2, 3, 4]), expected)).toBe(false);
    expect(writesOnlyNonces(writes([nonce(WALLET), instance(CONTRACT)]), expected)).toBe(false);
  });

  it("refuses any other write", () => {
    for (const key of [
      nonce(stranger),
      nonce(other.publicKey()),
      instance(WALLET),
      instance(stranger),
      entry(WALLET, xdr.ScVal.scvSymbol("signers")),
      entry(CONTRACT, xdr.ScVal.scvSymbol("state")),
      xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: server.xdrPublicKey() })),
      code,
    ]) {
      expect(writesOnlyNonces(writes([nonce(WALLET), key]), expected)).toBe(false);
    }
  });
});
