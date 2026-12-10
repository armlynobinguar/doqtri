// The fee cap and dry run over a run's batches: no network.
import { describe, expect, it } from "vitest";
import { sendBatches } from "../src/run.mjs";

const plan = [[{ key: "a" }, { key: "b" }], [{ key: "c" }], [{ key: "d" }]];

/** A stand-in for sendFootprintTx: every batch costs `fee`; dry runs never ask canSpend. */
function sender({ fee = 100, dryRun = false, fail = new Set(), unconfirmed = new Set() } = {}) {
  const sent = [];
  const send = async (batch, canSpend) => {
    const first = batch[0].key;
    if (dryRun) return { ok: true, fee };
    if (!canSpend(fee)) return { ok: false, aborted: true, fee, error: "fee cap reached: batch not sent" };
    sent.push(first);
    if (fail.has(first)) return { ok: false, hash: `h-${first}`, fee, error: "transaction FAILED" };
    if (unconfirmed.has(first)) return { ok: false, unconfirmed: true, hash: `h-${first}`, fee, error: "unconfirmed" };
    return { ok: true, hash: `h-${first}`, fee };
  };
  return { send, sent };
}

describe("sendBatches fee cap", () => {
  it("sends every batch within the cap", async () => {
    const { send, sent } = sender();
    const out = await sendBatches({ plan, send, capStroops: 300 });
    expect(sent).toEqual(["a", "c", "d"]);
    expect(out.spentStroops).toBe(300);
    expect(out.stoppedBy).toBeNull();
    expect([...out.extended].sort()).toEqual(["a", "b", "c", "d"]);
  });

  it("stops before the batch that would pass the cap and never pays past it", async () => {
    const { send, sent } = sender();
    const out = await sendBatches({ plan, send, capStroops: 250 });
    expect(sent).toEqual(["a", "c"]);
    expect(out.spentStroops).toBe(200);
    expect(out.stoppedBy).toBe("fee cap");
    expect(out.results.at(-1)).toMatchObject({ aborted: true, keys: ["d"] });
    expect(out.extended.has("d")).toBe(false);
  });

  it("sends nothing with a cap of 0", async () => {
    const { send, sent } = sender();
    const out = await sendBatches({ plan, send, capStroops: 0 });
    expect(sent).toEqual([]);
    expect(out.spentStroops).toBe(0);
    expect(out.extended.size).toBe(0);
  });

  it("goes on after a failed batch, and stops at an unconfirmed one", async () => {
    const failed = await sendBatches({ plan, send: sender({ fail: new Set(["a"]) }).send, capStroops: 1_000 });
    expect(failed.results).toHaveLength(3);
    expect(failed.extended.has("a")).toBe(false);
    const pending = await sendBatches({ plan, send: sender({ unconfirmed: new Set(["c"]) }).send, capStroops: 1_000 });
    expect(pending.results).toHaveLength(2);
    expect(pending.stoppedBy).toBe("unconfirmed");
  });
});

describe("sendBatches dry run", () => {
  it("simulates every batch, extends nothing, and says when a real run would hit the cap", async () => {
    const logs = [];
    const out = await sendBatches({ plan, send: sender({ dryRun: true }).send, capStroops: 150, dryRun: true, log: (m) => logs.push(m) });
    expect(out.results).toHaveLength(3);
    expect(out.extended.size).toBe(0);
    expect(out.wouldPassCap).toBe(true);
    expect(logs.at(-1)).toMatch(/a real run would stop/);
  });
});
