"use client";

import { useCallback, useEffect, useState } from "react";
import { GitBranchIcon, ShieldCheckIcon, ShieldOffIcon, XIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { StatusTag } from "@/components/ui/status-tag";
import { SignerAddress } from "@/components/audit/signer-address";
import { useWallet } from "@/components/vault/wallet-provider";
import { announceWrite } from "@/components/vault/receipt-card";
import { AUTO_ANCHOR_COPY, type AutoAnchorState } from "@/lib/github/auto-anchor-state";
import type { DeliveryView, WebhookSetup } from "@/lib/github/connections";
import { isFeeDeclined } from "@/lib/stellar/fee-preview";
import { DoqtriRegistry } from "@/lib/stellar/contract-client";
import { expertTxUrl } from "@/lib/stellar/config";
import { PageHeader } from "@/components/ui/page-header";
import { SkeletonHandoff, SkeletonList } from "@/components/ui/skeleton";

/*
 * Settings → GitHub (WP-4.8, DOQ-76): connect a repository, set up its
 * webhook, choose whether the Doqtri GitHub bot may anchor node moves
 * unattended, and read the recent deliveries.
 */

type Connection = { id: string; repo: string; mode: string; createdAt: string; setup?: WebhookSetup };
type Loaded = { admin: boolean; bot: string | null; connections: Connection[]; deliveries: DeliveryView[] };

const RESULT_TONE: Record<string, "verified" | "info" | "planned" | "warning" | "danger"> = {
  applied: "verified",
  queued: "info",
  "no-change": "planned",
  ignored: "planned",
  processing: "warning",
  error: "danger",
};

export function GithubSettingsView({
  workspaceId,
  workspaceName,
  state,
  canManage,
}: {
  workspaceId: string;
  workspaceName: string;
  /** Read on the server from the ledger. */
  state: AutoAnchorState;
  /** Admin or owner: may connect repos and turn auto-anchor on or off. */
  canManage: boolean;
}) {
  const wallet = useWallet();
  const [loaded, setLoaded] = useState<Loaded | null | "error">(null);
  const [repo, setRepo] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [autoState, setAutoState] = useState(state);
  const [shown, setShown] = useState<Record<string, boolean>>({});
  const [confirmDisconnect, setConfirmDisconnect] = useState<Connection | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/github/connections?workspaceId=${encodeURIComponent(workspaceId)}`, { cache: "no-store" });
      setLoaded(res.ok ? ((await res.json()) as Loaded) : "error");
    } catch {
      setLoaded("error");
    }
  }, [workspaceId]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);

  async function connect() {
    setBusy("connect");
    const res = await fetch("/api/github/connections", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceId, repo }),
    }).catch(() => null);
    setBusy(null);
    const body = (await res?.json().catch(() => ({}))) as { error?: string; connection?: Connection };
    if (!res?.ok || !body.connection) {
      toast.error(body.error ?? "The repository could not be connected");
      return;
    }
    setRepo("");
    setShown((s) => ({ ...s, [body.connection!.id]: true }));
    toast.success(`${body.connection.repo} connected. Add the webhook below on GitHub.`);
    await load();
  }

  async function disconnect(c: Connection) {
    setBusy(`disconnect:${c.id}`);
    const res = await fetch("/api/github/connections", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceId, id: c.id }),
    }).catch(() => null);
    setBusy(null);
    if (!res?.ok) toast.error("The repository could not be disconnected");
    await load();
  }

  async function setBot(on: boolean) {
    const bot = loaded && loaded !== "error" ? loaded.bot : null;
    if (!bot) return;
    setBusy("bot");
    try {
      const source = await wallet.ensureWallet();
      const receipt = on
        ? await DoqtriRegistry.addEditor(source, workspaceId, bot)
        : await DoqtriRegistry.removeEditor(source, workspaceId, bot);
      announceWrite(receipt, on ? "The GitHub bot is now an editor on-chain" : "The GitHub bot's access was revoked on-chain");
      setAutoState(on ? "enabled" : "available");
    } catch (e) {
      if (isFeeDeclined(e)) toast.info(e.message);
      else toast.error(e instanceof Error ? e.message : "The change failed");
    } finally {
      setBusy(null);
    }
  }

  const data = loaded && loaded !== "error" ? loaded : null;

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-8" data-testid="github-settings">
      <PageHeader
        title="GitHub"
        description={
          <>
            Auto-verify for <b>{workspaceName}</b>: when a pull request linked to a mindmap node is merged, the node moves
            to <b>Built</b>; once every check on its head commit is green, to <b>Verified</b>. A node never moves back.
          </>
        }
      />

      <section className="glass grid gap-3 rounded-2xl px-5 py-4 text-base" data-testid="auto-anchor">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-extrabold">Anchor automatically</h2>
          <StatusTag tone={autoState === "enabled" ? "verified" : autoState === "available" ? "planned" : "info"} data-testid="auto-anchor-state">
            {autoState === "enabled" ? "on" : autoState === "available" ? "off" : autoState === "personal" ? "one-tap confirm" : autoState}
          </StatusTag>
        </div>
        <p className="text-muted-foreground">{AUTO_ANCHOR_COPY[autoState]}</p>
        {data?.bot ? (
          <p className="text-muted-foreground flex flex-wrap items-center gap-1 text-sm">
            Bot address <SignerAddress address={data.bot} />. Every status it writes is signed by this address and labelled
            &ldquo;auto-verified by GitHub&rdquo; on the audit page.
          </p>
        ) : null}
        <p className="text-muted-foreground text-sm">
          The registry&apos;s editor role lets an editor change more than statuses. Doqtri&apos;s server only ever has the bot
          call <code>set_node_status_as</code>, to Built or Verified, forward only, for nodes linked to the PR, and never
          changes a note&apos;s hash. Revoke removes the role on-chain at once.
        </p>
        {canManage && data?.bot && (autoState === "available" || autoState === "enabled") ? (
          <div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              loading={busy === "bot"}
              disabled={busy !== null}
              onClick={() => void setBot(autoState !== "enabled")}
            >
              {autoState === "enabled" ? <ShieldOffIcon /> : <ShieldCheckIcon />}
              {autoState === "enabled" ? "Revoke the bot" : "Turn on: make the bot an editor"}
            </Button>
          </div>
        ) : null}
      </section>

      <section className="grid gap-3 text-base" data-testid="github-repos">
        <h2 className="text-lg font-extrabold">Repositories</h2>
        <SkeletonHandoff loading={loaded === null}>
          {loaded === null ? (
            <SkeletonList rows={2} label="Loading repositories" />
          ) : loaded === "error" ? (
            <p className="text-muted-foreground">GitHub connections couldn&apos;t be read just now.</p>
          ) : loaded.connections.length === 0 ? (
            <p className="text-muted-foreground">No repository connected yet.</p>
          ) : (
            <ul className="glass divide-y divide-glass-lo rounded-2xl">
              {loaded.connections.map((c) => (
                <li key={c.id} className="grid gap-2 px-4 py-3" data-testid="github-repo">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-mono">
                      <GitBranchIcon className="size-3.5" /> {c.repo}
                    </span>
                    {canManage ? (
                      <Button loading={busy === `disconnect:${c.id}`} type="button" size="sm" variant="ghost" disabled={busy !== null} onClick={() => setConfirmDisconnect(c)} aria-label={`Disconnect ${c.repo}`}>
                        <XIcon />
                        Disconnect
                      </Button>
                    ) : null}
                  </div>
                  {c.setup ? (
                    <details open={shown[c.id]} className="text-sm">
                      <summary className="text-muted-foreground cursor-pointer">Webhook setup on GitHub</summary>
                      <ol className="text-muted-foreground mt-2 grid list-decimal gap-1 pl-5">
                        <li>
                          In <b>{c.repo}</b> → Settings → Webhooks → Add webhook.
                        </li>
                        <li>
                          Payload URL: <code className="break-all">{c.setup.payloadUrl}</code>
                        </li>
                        <li>
                          Content type: <code>{c.setup.contentType}</code>
                        </li>
                        <li>
                          Secret:{" "}
                          {c.setup.secret ? (
                            <code className="break-all" data-testid="github-secret">
                              {c.setup.secret}
                            </code>
                          ) : (
                            <span>not available: the server has no GITHUB_WEBHOOK_SEED</span>
                          )}
                        </li>
                        <li>
                          Events: <i>Let me select individual events</i> → {c.setup.events.join(", ")}.
                        </li>
                      </ol>
                    </details>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </SkeletonHandoff>
        {canManage ? (
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (repo.trim()) void connect();
            }}
          >
            <Input
              value={repo}
              onChange={(e) => setRepo(e.target.value)}
              placeholder="owner/name or https://github.com/owner/name"
              aria-label="Repository"
              className="h-9 min-w-0 flex-1 font-mono text-sm"
            />
            <Button loading={busy === "connect"} type="submit" size="sm" disabled={busy !== null || !repo.trim()}>
              <GitBranchIcon />
              Connect repository
            </Button>
          </form>
        ) : (
          <p className="text-muted-foreground text-sm">Only an admin of this workspace can connect repositories.</p>
        )}
      </section>

      <section className="grid gap-3 text-base" data-testid="github-deliveries">
        <h2 className="text-lg font-extrabold">Recent deliveries</h2>
        {data && data.deliveries.length ? <DeliveryList deliveries={data.deliveries} /> : <p className="text-muted-foreground">None yet.</p>}
      </section>

      <ConfirmDialog
        open={confirmDisconnect !== null}
        onOpenChange={(open) => !open && setConfirmDisconnect(null)}
        destructive
        title={`Disconnect ${confirmDisconnect?.repo ?? "this repository"} from ${workspaceName}?`}
        description="Doqtri stops accepting its webhook, so merged pull requests no longer move nodes in this workspace. Nodes keep the status they have now."
        confirmLabel="Disconnect"
        onConfirm={() => confirmDisconnect && void disconnect(confirmDisconnect)}
      />
    </div>
  );
}

export function DeliveryList({ deliveries }: { deliveries: DeliveryView[] }) {
  return (
    <ol className="glass divide-y divide-glass-lo rounded-2xl">
      {deliveries.map((d) => (
        <li key={d.deliveryId} className="grid gap-1 px-4 py-2.5" data-testid="github-delivery">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-sm">
              {d.event}
              {d.action ? `.${d.action}` : ""} · {d.repo ?? "?"}
            </span>
            <StatusTag tone={RESULT_TONE[d.status] ?? "planned"}>{d.status}</StatusTag>
          </div>
          <span className="text-muted-foreground text-sm">
            {new Date(d.receivedAt).toLocaleString()} · {d.detail ?? ""} · <span className="font-mono">{d.deliveryId}</span>
          </span>
          {d.outcome.map((o, i) => (
            <span key={i} className="text-muted-foreground text-sm" data-testid="github-delivery-move">
              {o.node || "—"} (PR #{o.pr}): {o.result} — {o.reason}
              {o.tx ? (
                <>
                  {" "}
                  <a className="text-primary underline-offset-2 hover:underline" href={expertTxUrl(o.tx)} target="_blank" rel="noreferrer">
                    tx →
                  </a>
                </>
              ) : null}
            </span>
          ))}
        </li>
      ))}
    </ol>
  );
}
