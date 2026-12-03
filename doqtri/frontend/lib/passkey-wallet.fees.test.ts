import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Address, hash, Networks, rpc, StrKey, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import recorded from "@/lib/stellar/fee-preview.fixture.json";

/*
 * The passkey wallet's fee step (DOQ-67): the preview is shown after the
 * write's existing simulation and before any passkey prompt, a cancel stops
 * the write before signing, and no simulation is added for it. The kit, the
 * RPC and the relay are stand-ins.
 */

const state = vi.hoisted(() => ({ log: [] as string[], simulations: 0 }));
const WALLET = vi.hoisted(() => ({ address: "" }));

vi.mock("smart-account-kit", () => ({
  SmartAccountKit: class {
    get contractId() {
      return WALLET.address;
    }
    credentialId = "cred-1";
    async signAuthEntry(entry: unknown) {
      state.log.push("passkey");
      return entry;
    }
    async signAndSubmit() {
      state.log.push("passkey");
      return { success: true, hash: "sponsored-hash" };
    }
  },
  IndexedDBStorage: class {},
}));
vi.mock("@simplewebauthn/browser", () => ({ startRegistration: vi.fn(), startAuthentication: vi.fn() }));
vi.mock("@/lib/stellar/wallet-balance", () => ({
  xlmBalanceStroops: async () => BigInt(100_000_000_000),
  formatXlm: () => "10000",
}));
vi.mock("@stellar/stellar-sdk", async (importOriginal) => {
  const real = await importOriginal<typeof import("@stellar/stellar-sdk")>();
  class Server {
    async getLatestLedger() {
      return { id: "x", sequence: 100, protocolVersion: 23 };
    }
    async getFeeStats() {
      return recorded.feeStats;
    }
    async simulateTransaction() {
      state.simulations++;
      return {
        _parsed: true,
        id: "1",
        latestLedger: 100,
        events: [],
        transactionData: new real.SorobanDataBuilder(),
        minResourceFee: "1059730",
        result: { auth: [walletEntry(real)], retval: real.xdr.ScVal.scvVoid() },
      };
    }
  }
  return { ...real, rpc: { ...real.rpc, Server } };
});

/** The wallet's unsigned approval of the forward() call, as simulation returns it. */
function walletEntry({ xdr: x, Address: A }: { xdr: typeof xdr; Address: typeof Address }) {
  return new x.SorobanAuthorizationEntry({
    credentials: x.SorobanCredentials.sorobanCredentialsAddress(
      new x.SorobanAddressCredentials({
        address: A.fromString(WALLET.address).toScAddress(),
        nonce: x.Int64.fromString("1"),
        signatureExpirationLedger: 0,
        signature: x.ScVal.scvVoid(),
      }),
    ),
    rootInvocation: new x.SorobanAuthorizedInvocation({
      function: x.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new x.InvokeContractArgs({
          contractAddress: A.fromString(WALLET.address).toScAddress(),
          functionName: "forward",
          args: [],
        }),
      ),
      subInvocations: [],
    }),
  });
}

WALLET.address = StrKey.encodeContract(hash(Buffer.from("fee-preview-wallet")));
const wallet = { address: WALLET.address, createdTx: "", passkeys: [{ credentialId: "cred-1", publicKey: "", createdAt: "" }] };

/** The registry anchor as the generated client holds it: built and simulated, no source of its own. */
function anchorTx() {
  const built = TransactionBuilder.fromXDR(recorded.anchorTxXdr, Networks.TESTNET);
  const simulation = rpc.parseRawSimulation(recorded.anchorSimulation as rpc.Api.RawSimulateTransactionResponse);
  return { built, simulation } as never;
}

let fees: typeof import("@/lib/stellar/fee-preview");
let passkey: typeof import("@/lib/passkey-wallet");
let shown: import("@/lib/stellar/fee-preview").FeePreview[];
const relay = vi.fn(async () => ({
  ok: true,
  status: 200,
  json: async () => ({ success: true, data: { hash: "paid-hash", status: "confirmed", feeStroops: "1100000" } }),
}));

beforeEach(async () => {
  vi.resetModules();
  vi.stubGlobal("window", {});
  vi.stubGlobal("fetch", relay);
  relay.mockClear();
  state.log = [];
  state.simulations = 0;
  shown = [];
  fees = await import("@/lib/stellar/fee-preview");
  passkey = await import("@/lib/passkey-wallet");
});
afterEach(() => vi.unstubAllGlobals());

const answer = (ok: boolean) =>
  fees.setFeeConfirmer(async (preview) => {
    state.log.push("fee");
    shown.push(preview);
    return ok;
  });

describe("payAndRelay (user-paid)", () => {
  it("shows the estimate and the signed cap before the passkey prompt, with its one simulation", async () => {
    answer(true);
    const { MAX_USER_FEE_STROOPS } = await import("@/lib/stellar/smart-wallet-config");
    const paid = await passkey.payAndRelay(anchorTx(), wallet);

    expect(state.log).toEqual(["fee", "passkey"]);
    expect(shown).toEqual([
      {
        resourceFeeStroops: BigInt(1_059_730),
        inclusionFeeStroops: BigInt(1_000),
        estimatedTotal: BigInt(1_060_730),
        maxAuthorized: MAX_USER_FEE_STROOPS,
        sponsored: false,
      },
    ]);
    // The forward() draft was already simulated before DOQ-67; the preview reuses it.
    expect(state.simulations).toBe(1);
    expect(paid).toEqual({ hash: "paid-hash", feeStroops: BigInt(1_100_000), pending: false });
  });

  it("a cancel stops before signing and sends nothing", async () => {
    answer(false);
    await expect(passkey.payAndRelay(anchorTx(), wallet)).rejects.toMatchObject({ code: "USER_REJECTED" });
    expect(state.log).toEqual(["fee"]);
    expect(relay).not.toHaveBeenCalled();
  });
});

describe("signAndRelay (sponsored)", () => {
  it("says Doqtri pays, from the client's own simulation, before the passkey prompt", async () => {
    answer(true);
    expect(await passkey.signAndRelay(anchorTx(), wallet)).toBe("sponsored-hash");
    expect(state.log).toEqual(["fee", "passkey"]);
    expect(shown[0]).toMatchObject({ sponsored: true, maxAuthorized: BigInt(0), resourceFeeStroops: BigInt(1_059_730) });
    expect(state.simulations).toBe(0);
  });
});
