import { writeActivity, type Activity } from "@/components/vault/activity-list";
import { createPager, type Pager } from "@/components/vault/pager";
import { HORIZON_URL } from "@/lib/stellar/config";
import { NETWORK } from "@/lib/stellar/smart-wallet-config";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

export const ACTIVITY_PAGE_SIZE = 5;

const FAILED = "Activity couldn't be loaded right now.";

export type ActivityPage = {
  page: number;
  entries: Activity[];
  hasNext: boolean;
  /** The entry each page reads on from: page 1's, this page's, and the next one's when there is one. */
  after: (Activity | null)[];
};

/**
 * On-chain writes, newest first, reading on from `after`. A passkey wallet's
 * writes are sent from shared relay accounts, so Horizon can't list them by
 * owner; they come from chain_writes (public, like the ledger itself), with a
 * paid write still pending marked as such (DOQ-5). A Freighter account is the
 * transaction source, so Horizon lists them directly.
 */
export async function loadActivity(address: string, after: Activity | null, limit: number): Promise<Activity[]> {
  if (address.startsWith("C")) {
    const supabase = createSupabaseBrowserClient();
    let query = supabase
      .from("chain_writes")
      .select("tx_hash, fn, created_at, document_id, status")
      .eq("network", NETWORK)
      .eq("owner", address);
    // tx_hash is unique within a network, so it settles rows written at the same moment.
    if (after) query = query.or(`created_at.lt."${after.at}",and(created_at.eq."${after.at}",tx_hash.lt.${after.hash})`);
    const { data, error } = await query
      .order("created_at", { ascending: false })
      .order("tx_hash", { ascending: false })
      .limit(limit);
    if (error) throw new Error(error.message);
    const rows = data ?? [];
    const ids = [...new Set(rows.map((r) => r.document_id as string))];
    const { data: docs } = ids.length
      ? await supabase.from("documents").select("id, title").in("id", ids)
      : { data: [] as { id: string; title: string }[] };
    const titles = new Map((docs ?? []).map((d) => [d.id as string, d.title as string]));
    return rows.map((r) =>
      writeActivity(
        { tx_hash: r.tx_hash as string, fn: r.fn as string, created_at: r.created_at as string, status: r.status as string | null },
        titles.get(r.document_id as string) ?? null,
      ),
    );
  }
  const cursor = after?.pagingToken ? `&cursor=${after.pagingToken}` : "";
  const res = await fetch(`${HORIZON_URL}/accounts/${address}/transactions?order=desc&limit=${limit}${cursor}`);
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`Horizon answered ${res.status}`);
  const body = (await res.json()) as {
    _embedded?: {
      records?: { hash: string; created_at: string; successful: boolean; operation_count: number; paging_token: string }[];
    };
  };
  return (body._embedded?.records ?? []).map((t) => ({
    hash: t.hash,
    label: t.successful ? "Transaction" : "Failed transaction",
    detail: `${t.operation_count} operation${t.operation_count === 1 ? "" : "s"}`,
    at: t.created_at,
    ok: t.successful,
    pagingToken: t.paging_token,
  }));
}

/**
 * Pages through an address's activity. Each page reads on from the last entry
 * of the one before, so writes that land meanwhile neither repeat nor hide an
 * entry. One entry more than fits is asked for, to know whether a next page
 * exists: neither source says how many there are.
 */
export function createActivityPager(address: string): Pager<ActivityPage> {
  const pager: Pager<ActivityPage> = createPager<ActivityPage>(async (page) => {
    const after = (pager.getState().data?.after ?? [null]).slice(0, page);
    try {
      const found = await loadActivity(address, after[page - 1], ACTIVITY_PAGE_SIZE + 1);
      const entries = found.slice(0, ACTIVITY_PAGE_SIZE);
      const hasNext = found.length > ACTIVITY_PAGE_SIZE;
      return {
        kind: "ready",
        data: { page, entries, hasNext, after: hasNext ? [...after, entries[entries.length - 1]] : after },
      };
    } catch {
      return { kind: "error", message: FAILED };
    }
  });
  return pager;
}
