import { beforeEach, describe, expect, it, vi } from "vitest";
import { Keypair, Networks, rpc, TransactionBuilder } from "@stellar/stellar-sdk";
import recorded from "./fee-preview.fixture.json";

/*
 * The fee step on the Freighter (`G…`) paths (DOQ-67): registry writes
 * (contract-client signSendAndConfirm) and market writes (market-client send).
 * The step runs after the generated client's simulation and before the wallet
 * signs; a cancel signs and sends nothing; and no simulation is added — the
 * RPC's simulateTransaction stays at zero calls, as before DOQ-67, since the
 * generated client simulates on its own (stood in for here).
 */

const state = vi.hoisted(() => ({ log: [] as string[], simulations: 0, sent: 0 }));

/** The anchor as the generated client holds it after simulating, from the recorded testnet responses. */
function assembled() {
  const draft = TransactionBuilder.fromXDR(recorded.anchorTxXdr, Networks.TESTNET);
  const simulation = rpc.parseRawSimulation(recorded.anchorSimulation as rpc.Api.RawSimulateTransactionResponse);
  const built = rpc.assembleTransaction(draft as never, simulation as rpc.Api.SimulateTransactionSuccessResponse).build();
  const tx = {
    result: undefined,
    simulation,
    built,
    signed: undefined as unknown,
    async sign() {
      state.log.push("sign");
      tx.signed = built;
    },
    async signAndSend() {
      state.log.push("sign");
      return { sendTransactionResponse: { hash: "market-hash" } };
    },
  };
  return tx;
}

vi.mock("@/lib/bindings/doqtri-registry", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/bindings/doqtri-registry")>();
  class Client {
    async set_node_status() {
      return assembled();
    }
  }
  return { ...real, Client };
});
vi.mock("@/lib/bindings/doqtri-market", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/bindings/doqtri-market")>();
  class Client {
    async update_price() {
      return assembled();
    }
  }
  return { ...real, Client };
});
vi.mock("@/lib/stellar/horizon", () => ({
  getAccountBalance: async () => ({ funded: true }),
  assertBalanceCovers: () => {},
  assertCanPay: async () => {},
  assertFunded: async () => {},
  trustlineState: async () => "ok",
}));
vi.mock("@/lib/wallet", () => ({ signSorobanTx: async () => "", signWalletAuthEntry: async () => "" }));
vi.mock("@/lib/passkey-wallet", () => ({}));
vi.mock("@stellar/stellar-sdk", async (importOriginal) => {
  const real = await importOriginal<typeof import("@stellar/stellar-sdk")>();
  class Server {
    async getFeeStats() {
      return recorded.feeStats;
    }
    async simulateTransaction() {
      state.simulations++;
      throw new Error("not expected on this path");
    }
    async sendTransaction() {
      state.sent++;
      return { status: "PENDING", hash: "registry-hash" };
    }
    async pollTransaction() {
      return {
        status: real.rpc.Api.GetTransactionStatus.SUCCESS,
        resultXdr: real.xdr.TransactionResult.fromXDR(recorded.getTransaction.resultXdr, "base64"),
      };
    }
  }
  return { ...real, rpc: { ...real.rpc, Server } };
});

const source = Keypair.random().publicKey();
let fees: typeof import("./fee-preview");
let shown: import("./fee-preview").FeePreview[];

beforeEach(async () => {
  vi.resetModules();
  state.log = [];
  state.simulations = 0;
  state.sent = 0;
  shown = [];
  fees = await import("./fee-preview");
});

const answer = (ok: boolean) =>
  fees.setFeeConfirmer(async (preview) => {
    state.log.push("fee");
    shown.push(preview);
    return ok;
  });

const expectedPreview = {
  resourceFeeStroops: BigInt(1_059_730),
  inclusionFeeStroops: BigInt(100),
  estimatedTotal: BigInt(1_059_830),
  maxAuthorized: BigInt(1_059_830),
  sponsored: false,
  relay: false,
};

describe("registry writes from Freighter (signSendAndConfirm)", () => {
  it("shows the fee before the wallet signs, reuses the client's simulation, and reads the fee charged", async () => {
    answer(true);
    const { DoqtriRegistry } = await import("./contract-client");
    const receipt = await DoqtriRegistry.setNodeStatus(source, "doc", "h1", "Built", "manual", "");
    expect(state.log).toEqual(["fee", "sign"]);
    expect(shown).toEqual([expectedPreview]);
    expect(state.simulations).toBe(0);
    expect(receipt).toEqual({ txHash: "registry-hash", feeStroops: BigInt(22_100) });
  });

  it("a cancel signs and sends nothing", async () => {
    answer(false);
    const { DoqtriRegistry } = await import("./contract-client");
    await expect(DoqtriRegistry.setNodeStatus(source, "doc", "h1", "Built", "manual", "")).rejects.toMatchObject({
      code: "FEE_DECLINED",
    });
    expect(state.log).toEqual(["fee"]);
    expect(state.sent).toBe(0);
  });
});

describe("market writes from Freighter (market-client send)", () => {
  it("shows the fee before the wallet signs and reuses the client's simulation", async () => {
    answer(true);
    const { TemplateMarket } = await import("./market-client");
    expect(await TemplateMarket.updatePrice(source, "tpl", BigInt(10))).toEqual({ txHash: "market-hash" });
    expect(state.log).toEqual(["fee", "sign"]);
    expect(shown).toEqual([expectedPreview]);
    expect(state.simulations).toBe(0);
  });

  it("a cancel signs and sends nothing", async () => {
    answer(false);
    const { TemplateMarket } = await import("./market-client");
    await expect(TemplateMarket.updatePrice(source, "tpl", BigInt(10))).rejects.toMatchObject({ code: "FEE_DECLINED" });
    expect(state.log).toEqual(["fee"]);
  });
});
