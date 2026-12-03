import { beforeEach, describe, expect, it, vi } from "vitest";
import { Networks, rpc, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import recorded from "./fee-preview.fixture.json";

/*
 * Fee previews (DOQ-67) from responses recorded on public testnet: fee stats,
 * the simulation of a registry anchor, and a confirmed contract call. The
 * assembled fee comes from the SDK's own assembleTransaction, as the
 * generated client builds it before a Freighter signature.
 */

type Module = typeof import("./fee-preview");
let fees: Module;
beforeEach(async () => {
  // The fee-stats cache and the registered confirmer are module state.
  vi.resetModules();
  fees = await import("./fee-preview");
});

const feeStatsServer = (stats: unknown = recorded.feeStats) => {
  const server = { getFeeStats: vi.fn(async () => stats as rpc.Api.GetFeeStatsResponse) };
  return server;
};

/** The anchor as the generated client holds it after simulating: its simulation and assembled tx. */
function assembledAnchor(bid = "100") {
  const draft = TransactionBuilder.fromXDR(recorded.anchorTxXdr, Networks.TESTNET);
  const tx = TransactionBuilder.cloneFrom(draft as never, { fee: bid, networkPassphrase: Networks.TESTNET }).build();
  const simulation = rpc.parseRawSimulation(recorded.anchorSimulation as rpc.Api.RawSimulateTransactionResponse);
  return { simulation, built: rpc.assembleTransaction(tx, simulation as rpc.Api.SimulateTransactionSuccessResponse).build() };
}

describe("previewAssembled", () => {
  it("a Freighter anchor: resource fee from the simulation, the tx's fee field as the most authorised", async () => {
    const preview = await fees.previewAssembled(assembledAnchor(), feeStatsServer());
    expect(preview).toEqual({
      resourceFeeStroops: BigInt(1_059_730),
      inclusionFeeStroops: BigInt(100),
      estimatedTotal: BigInt(1_059_830),
      maxAuthorized: BigInt(1_059_830),
      sponsored: false,
      relay: false,
    });
  });

  it("estimates the network's median inclusion fee when the bid is higher, but authorises the whole bid", async () => {
    const preview = await fees.previewAssembled(assembledAnchor("10000"), feeStatsServer());
    expect(preview?.inclusionFeeStroops).toBe(BigInt(100));
    expect(preview?.estimatedTotal).toBe(BigInt(1_059_830));
    expect(preview?.maxAuthorized).toBe(BigInt(1_069_730));
  });

  it("a sponsored passkey write: same estimate, nothing authorised by the user", async () => {
    const preview = await fees.previewAssembled(assembledAnchor(), feeStatsServer(), { sponsored: true });
    expect(preview).toMatchObject({ sponsored: true, maxAuthorized: BigInt(0), estimatedTotal: BigInt(1_059_830) });
  });

  it("never estimates the inclusion fee below the 100-stroop base fee", async () => {
    const lowStats = { sorobanInclusionFee: { ...recorded.feeStats.sorobanInclusionFee, p50: "10" } };
    const preview = await fees.previewAssembled(assembledAnchor("400"), feeStatsServer(lowStats));
    expect(preview?.inclusionFeeStroops).toBe(BigInt(100));
    expect(fees.feePreview({ minResourceFee: "5", inclusionBid: BigInt(0), maxAuthorized: BigInt(5) }).inclusionFeeStroops).toBe(
      BigInt(100),
    );
  });

  it("falls back to the bid when fee stats can't be read", async () => {
    const server = { getFeeStats: vi.fn(async () => Promise.reject(new Error("429"))) };
    const preview = await fees.previewAssembled(assembledAnchor("400"), server);
    expect(preview?.inclusionFeeStroops).toBe(BigInt(400));
  });

  it("is null for a transaction without a simulation", async () => {
    expect(await fees.previewAssembled({ simulation: {}, built: { fee: "100" } }, feeStatsServer())).toBeNull();
  });
});

describe("feePreview for a user-paid passkey write", () => {
  it("adds the relay's fixed inclusion fee, ignores fee stats, and authorises the signed cap", () => {
    expect(
      fees.feePreview({
        minResourceFee: "1059730",
        inclusionBid: BigInt(1_000),
        maxAuthorized: BigInt(5_000_000_000),
        relay: true,
      }),
    ).toEqual({
      resourceFeeStroops: BigInt(1_059_730),
      inclusionFeeStroops: BigInt(1_000),
      estimatedTotal: BigInt(1_060_730),
      maxAuthorized: BigInt(5_000_000_000),
      sponsored: false,
      relay: true,
    });
  });
});

describe("cachedFeeStats", () => {
  it("asks the RPC once per 30 s", async () => {
    const server = feeStatsServer();
    await fees.cachedFeeStats(server, 0);
    await fees.cachedFeeStats(server, 29_999);
    expect(server.getFeeStats).toHaveBeenCalledTimes(1);
    await fees.cachedFeeStats(server, 30_000);
    expect(server.getFeeStats).toHaveBeenCalledTimes(2);
  });
});

describe("actualFeeFromResult", () => {
  const resultXdr = xdr.TransactionResult.fromXDR(recorded.getTransaction.resultXdr, "base64");

  it("reads feeCharged from a confirmed transaction", () => {
    const response = { status: rpc.Api.GetTransactionStatus.SUCCESS, resultXdr } as rpc.Api.GetTransactionResponse;
    expect(fees.actualFeeFromResult(response)).toBe(BigInt(22_100));
  });

  it("is null when there is no result to read (not found, or no response)", () => {
    const notFound = { status: rpc.Api.GetTransactionStatus.NOT_FOUND } as rpc.Api.GetTransactionResponse;
    expect(fees.actualFeeFromResult(notFound)).toBeNull();
    expect(fees.actualFeeFromResult(undefined)).toBeNull();
  });
});

describe("formatFeeXlm", () => {
  it("keeps stroop precision under 1 XLM and four decimals above", () => {
    expect(fees.formatFeeXlm(BigInt(1_059_830))).toBe("0.105983");
    expect(fees.formatFeeXlm(BigInt(100))).toBe("0.00001");
    expect(fees.formatFeeXlm(BigInt(1_311_234_567))).toBe("131.1235");
    expect(fees.formatFeeXlm(BigInt(0))).toBe("0");
  });
});

describe("confirmFee", () => {
  const preview = {
    resourceFeeStroops: BigInt(1),
    inclusionFeeStroops: BigInt(1),
    estimatedTotal: BigInt(2),
    maxAuthorized: BigInt(2),
    sponsored: false,
    relay: false,
  };

  it("lets the write through with no host mounted", async () => {
    await expect(fees.confirmFee(preview)).resolves.toBeUndefined();
  });

  it("asks the host, and a cancel is FEE_DECLINED (not the wallet's USER_REJECTED)", async () => {
    const host = vi.fn(async () => false);
    fees.setFeeConfirmer(host);
    const cancelled = await fees.confirmFee(preview).catch((e: unknown) => e);
    expect(cancelled).toMatchObject({ code: "FEE_DECLINED", message: "Cancelled before signing this step." });
    expect(fees.isFeeDeclined(cancelled)).toBe(true);
    expect(host).toHaveBeenCalledWith(preview);
    fees.setFeeConfirmer(async () => true);
    await expect(fees.confirmFee(preview)).resolves.toBeUndefined();
  });

  it("asks nothing without a preview, or for a sponsored write", async () => {
    const host = vi.fn(async () => false);
    fees.setFeeConfirmer(host);
    await fees.confirmFee(null);
    await fees.confirmFee({ ...preview, sponsored: true, maxAuthorized: BigInt(0) });
    expect(host).not.toHaveBeenCalled();
  });
});
