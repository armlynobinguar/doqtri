import type { Metadata } from "next";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { noteTabTitle } from "@/lib/title";

/** Metadata for a vault note route; RLS only lets it read a note the caller may open. */
export async function noteMetadata(docId: string, suffix = ""): Promise<Metadata> {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from("documents").select("title").eq("id", docId).maybeSingle();
  return { title: data?.title ? noteTabTitle(data.title, suffix) : "Note not found · Doqtri" };
}
