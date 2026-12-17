"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { StatusTag } from "@/components/ui/status-tag";
import { CommentBody } from "@/components/vault/comment-thread";
import { useNavigate } from "@/components/vault/navigation";
import { useActiveWorkspace } from "@/components/vault/workspace-context";
import { markMentionsRead } from "@/lib/comments/client";
import type { Mention } from "@/lib/comments/inbox";
import { threadHref } from "@/lib/comments/link";
import { authorName, threadPlace, timeAgo } from "@/lib/comments/threads";
import { workspaceLabel } from "@/lib/workspace-scope";
import { writeFailureMessage } from "@/lib/write-outcome";

/** Every comment that mentions the user, in all their workspaces (WP-1.7). */
export function MentionsView({ mentions, me }: { mentions: Mention[] | null; me: string }) {
  const navigate = useNavigate();
  const { active, workspaces, switchTo } = useActiveWorkspace();
  const [allRead, setAllRead] = useState(false);
  const [busy, setBusy] = useState(false);
  const unread = allRead ? 0 : (mentions ?? []).filter((m) => m.unread).length;

  async function readAll() {
    setBusy(true);
    try {
      await markMentionsRead();
      setAllRead(true);
    } catch (error) {
      toast.error(writeFailureMessage(error, "They could not be marked read"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5 px-4 py-8" data-testid="mentions-view">
      <PageHeader title="Mentions" description="Comments that name you, in every workspace you belong to." />
      {unread > 0 ? (
        <Button type="button" size="sm" variant="outline" loading={busy} className="self-start" onClick={() => void readAll()}>
          Mark all read
        </Button>
      ) : null}
      {mentions === null ? (
        <p className="text-muted-foreground text-base" data-testid="mentions-unavailable">
          Your mentions couldn&apos;t be read just now.
        </p>
      ) : mentions.length === 0 ? (
        <p className="text-muted-foreground text-base" data-testid="mentions-empty">
          Nobody has mentioned you yet. When someone writes @ and your name in a comment, it shows here.
        </p>
      ) : (
        <ul className="glass divide-glass-lo divide-y rounded-2xl">
          {mentions.map((m) => {
            const handles = new Map(m.handles);
            const elsewhere = m.workspaceId === active.id ? null : workspaces.find((w) => w.id === m.workspaceId);
            return (
              <li key={m.commentId} className="grid gap-1.5 px-4 py-3" data-testid="mention">
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="text-muted-foreground min-w-0">
                    <span className="text-foreground font-medium">{authorName(m.authorId, handles)}</span> in{" "}
                    <span className="text-foreground">{m.docTitle}</span>
                    {m.nodeId === "root" ? "" : `, ${threadPlace(m)}`}
                    {elsewhere ? ` · ${workspaceLabel(elsewhere)}` : ""} · {timeAgo(m.createdAt)}
                  </span>
                  <span className="flex gap-1.5">
                    {m.resolved ? <StatusTag tone="planned">resolved</StatusTag> : null}
                    {m.unread && !allRead ? <StatusTag tone="info">new</StatusTag> : null}
                  </span>
                </div>
                <CommentBody body={m.body} handles={handles} me={me} />
                <Link
                  href={threadHref(m.docId, m.threadId)}
                  className="text-primary justify-self-start text-sm underline-offset-2 hover:underline"
                  // A note in another workspace opens by switching to it first.
                  onNavigate={(event) => {
                    event.preventDefault();
                    const href = threadHref(m.docId, m.threadId);
                    if (elsewhere) void switchTo(m.workspaceId, { to: href });
                    else navigate(href);
                  }}
                >
                  Open the thread →
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
