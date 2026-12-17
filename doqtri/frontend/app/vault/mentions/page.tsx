import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { MentionsView } from "@/components/vault/mentions-view";
import { loadMentions } from "@/lib/comments/inbox";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Mentions · Doqtri", robots: { index: false } };

/** Where the signed-in user was mentioned (WP-1.7). A static segment, so it wins over `[docId]`. */
export default async function MentionsPage() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  return <MentionsView mentions={await loadMentions(supabase)} me={user.id} />;
}
