import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { ReviewsView } from "@/components/vault/reviews-view";
import { loadInbox } from "@/lib/signoff/inbox";
import { SIGNOFF_CONTRACT_ID } from "@/lib/stellar/config";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Reviews · Doqtri", robots: { index: false } };

/**
 * The signed-in reviewer's invites (WP-4.8, DOQ-75), with where each stands
 * on-chain. A static segment, so it wins over `[docId]`. Doesn't exist
 * where DoqtriSignoff isn't configured.
 */
export default async function ReviewsPage() {
  if (!SIGNOFF_CONTRACT_ID) notFound();
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  return <ReviewsView items={await loadInbox(supabase)} />;
}
