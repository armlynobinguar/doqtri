import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: () => ({}) }));
vi.mock("@/lib/log-error", () => ({ logError: () => {} }));
const keeperContext = vi.fn();
const recordKeeperRun = vi.fn();
vi.mock("@/lib/ops/keeper-runs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ops/keeper-runs")>()),
  keeperContext: (...args: unknown[]) => keeperContext(...args),
  recordKeeperRun: (...args: unknown[]) => recordKeeperRun(...args),
}));

const { GET, POST } = await import("./route");

const url = "https://doqtri.test/api/ops/keeper";
const auth = { authorization: "Bearer k33per" };
const record = {
  network: "testnet",
  command: "extend",
  dryRun: true,
  trigger: "schedule",
  startedAt: "2026-12-10T04:17:00.000Z",
  finishedAt: "2026-12-10T04:20:00.000Z",
  exitCode: 4,
  counts: { inspected: 3 },
};

beforeEach(() => {
  vi.stubEnv("KEEPER_APP_TOKEN", "k33per");
  keeperContext.mockReset();
  keeperContext.mockResolvedValue({ network: "testnet", wallets: ["C1"], spent24hStroops: 0 });
  recordKeeperRun.mockReset();
  recordKeeperRun.mockResolvedValue("run-1");
});

describe("GET /api/ops/keeper", () => {
  it("answers the wallets and spend for the keeper's bearer", async () => {
    const res = await GET(new Request(`${url}?network=testnet`, { headers: auth }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ network: "testnet", wallets: ["C1"], spent24hStroops: 0 });
    expect(keeperContext).toHaveBeenCalledWith(expect.anything(), "testnet");
  });

  it("refuses a wrong or missing bearer, and any bearer when the token is unset", async () => {
    expect((await GET(new Request(`${url}?network=testnet`, { headers: { authorization: "Bearer nope" } }))).status).toBe(401);
    expect((await GET(new Request(`${url}?network=testnet`))).status).toBe(401);
    vi.stubEnv("KEEPER_APP_TOKEN", "");
    expect((await GET(new Request(`${url}?network=testnet`, { headers: { authorization: "Bearer " } }))).status).toBe(401);
    expect(keeperContext).not.toHaveBeenCalled();
  });

  it("needs a known network, and answers 503 when the database fails", async () => {
    expect((await GET(new Request(`${url}?network=futurenet`, { headers: auth }))).status).toBe(400);
    keeperContext.mockRejectedValue(new Error("down"));
    expect((await GET(new Request(`${url}?network=testnet`, { headers: auth }))).status).toBe(503);
  });
});

describe("POST /api/ops/keeper", () => {
  const post = (body: string, headers: Record<string, string> = auth) => POST(new Request(url, { method: "POST", headers, body }));

  it("stores a run record and answers its id", async () => {
    const res = await post(JSON.stringify(record));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ id: "run-1" });
    expect(recordKeeperRun).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ status: "alert", dry_run: true, inspected: 3 }));
  });

  it("refuses without the bearer, malformed JSON, a bad record and an oversized body", async () => {
    expect((await post(JSON.stringify(record), {})).status).toBe(401);
    expect((await post("{not json")).status).toBe(400);
    expect((await post(JSON.stringify({ ...record, network: "x" }))).status).toBe(400);
    expect((await post("x".repeat(300 * 1024))).status).toBe(413);
    expect(recordKeeperRun).not.toHaveBeenCalled();
  });

  it("answers 503 when the row cannot be written", async () => {
    recordKeeperRun.mockRejectedValue(new Error("down"));
    expect((await post(JSON.stringify(record))).status).toBe(503);
  });
});
