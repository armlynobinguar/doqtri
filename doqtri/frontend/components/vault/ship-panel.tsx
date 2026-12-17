"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AnchorIcon,
  CircleCheckIcon,
  FlagIcon,
  ArrowUpFromLineIcon,
  LinkIcon,
  ListChecksIcon,
  Loader2Icon,
  RefreshCwIcon,
  Share2Icon,
  StoreIcon,
} from "lucide-react";
import { toast } from "sonner";
import { MAX_USER_FEE_STROOPS, USER_PAYS_FEES } from "@/lib/stellar/smart-wallet-config";
import { formatXlm } from "@/lib/stellar/wallet-balance";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusTag } from "@/components/ui/status-tag";
import {
  DoqtriRegistry,
  type ChainDocument,
  type ChainNode,
  type WriteReceipt,
} from "@/lib/stellar/contract-client";
import { REGISTRY_EDITORS } from "@/lib/stellar/config";
import { sha256Hex } from "@/lib/stellar/hash";
import { DoqtriError } from "@/lib/stellar/errors";
import {
  getDocumentHistory,
  readPendingWrites,
  type DocumentHistory,
  type PendingChainWrite,
} from "@/lib/stellar/history";
import { loadNoteSigner, NOTE_SIGNING_NOTICE, noteSigningRefusal, type NoteSigner } from "@/lib/stellar/note-signing";
import { loadWriteTarget, reportWorkspaceAssignment } from "@/lib/stellar/write-target";
import { NODE_STATUSES, type NodeStatus } from "@/lib/stellar/types";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { useWallet } from "@/components/vault/wallet-provider";
import { NodeLinks } from "@/components/vault/node-links";
import { PanelSection } from "@/components/vault/panel-section";
import { IS_MAINNET, MARKET_CONTRACT_ID, SIGNOFF_CONTRACT_ID } from "@/lib/stellar/config";
import { ReviewersPanel } from "@/components/vault/reviewers-panel";
import { GithubPending } from "@/components/vault/github-pending";
import { PublishTemplateDialog } from "@/components/vault/publish-template-dialog";
import { ShareEmbedButton } from "@/components/vault/share-embed-dialog";
import { diffHref } from "@/lib/plan-diff/url";
import { hasVersionHistory, pendingVersions, VersionHistory, type VersionList } from "@/components/vault/version-history";
import { announceWrite, ReceiptCard, type Receipt } from "@/components/vault/receipt-card";
import { buildMindmap } from "@/lib/mindmap";
import { isFeeDeclined } from "@/lib/stellar/fee-preview";
import {
  backfillSnapshot,
  captureSnapshot,
  describeStore,
  listStoredSnapshots,
  shouldCapture,
  type SnapshotSummary,
} from "@/lib/snapshots/client";

type Props = {
  docId: string;
  title: string;
  markdown: string;
  /** Saves the note now and resolves with the exact text stored. */
  onSave: () => Promise<string>;
};

/**
 * "Mark mindmap done" sets the mindmap's root node to Verified with this tool,
 * and the anchored version it confirms as the artifact (e.g. "v3"), in the
 * same registry `anchor` call that anchors the text: one transaction.
 */
const DONE_NODE = "root";
const DONE_TOOL = "doqtri-done";
const doneRef = (version: number) => `v${version}`;

/** Why Save & anchor and Mark done wait while a note's first anchor is pending. */
const REGISTRATION_PENDING =
  "This note's first anchor is still pending. Anchor again once the network confirms it, or once it has failed.";

/**
 * The note's pending first anchor, from the write index. Only writes that
 * make a version count; an unreadable index holds nothing back.
 */
async function readFirstAnchor(docId: string): Promise<PendingChainWrite[]> {
  return pendingVersions(await readPendingWrites(docId).catch(() => []));
}

/**
 * The panel reads the ledger through the browser's public RPC and Horizon,
 * which can trail the ledger a write was just confirmed on (the relay may
 * use another RPC). These are the waits before reading again.
 */
const CATCH_UP_DELAYS_MS = [1_000, 2_000, 4_000];

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** What a confirmed write left on the ledger, to wait for before trusting a read. */
type Expected = { contentHash: string; version: number };

/** The read has this write, or a later one (a teammate's, on a team note). */
function caughtUp(doc: ChainDocument | null, expected: Expected): boolean {
  if (doc == null) return false;
  return doc.version > expected.version || (doc.version === expected.version && doc.contentHash === expected.contentHash);
}

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`${what} copied`);
  } catch {
    toast.error(`Could not copy ${what.toLowerCase()}`);
  }
}

export function ShipPanel({ docId, title, markdown, onSave }: Props) {
  const [chainDoc, setChainDoc] = useState<ChainDocument | null>(null);
  const [localHash, setLocalHash] = useState<string | null>(null);
  const [history, setHistory] = useState<DocumentHistory | null>(null);
  // A note the ledger doesn't have yet: its first anchor, if the relay
  // answered 202 for it and the chain-jobs run hasn't settled it (DOQ-5).
  const [firstAnchor, setFirstAnchor] = useState<PendingChainWrite[]>([]);
  const [busy, setBusy] = useState(false);
  // Which half of Save & anchor is running, for the button label.
  const [anchorStep, setAnchorStep] = useState<"saving" | "signing" | null>(null);
  // Which step of Mark mindmap done is running, for the button label.
  const [doneStep, setDoneStep] = useState<"saving" | "anchoring" | null>(null);
  // The root node's on-chain record: says which version was marked done.
  const [rootNode, setRootNode] = useState<ChainNode | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [nodeId, setNodeId] = useState("root");
  const [status, setStatus] = useState<NodeStatus>("Planned");
  const [tool, setTool] = useState("");
  const [artifact, setArtifact] = useState("");
  // null until loaded; undefined when the column is unavailable.
  const [publishHeadings, setPublishHeadings] = useState<boolean | null | undefined>(null);
  // The same for publishing each anchored version's text (DOQ-74), which
  // lets public pages check snapshots in the visitor's browser.
  const [publishSnapshots, setPublishSnapshots] = useState<boolean | null | undefined>(null);
  // Only admins and owners of the note's workspace may change it (D-40); the
  // database enforces that, this only keeps the checkbox honest.
  const [canPublishHeadings, setCanPublishHeadings] = useState(false);
  // The user's standing on a note, keyed by the note it was read for; null
  // when it couldn't be read (the buttons stay and the relay decides).
  const [loadedSigner, setLoadedSigner] = useState<{ docId: string; signer: NoteSigner | null } | null>(null);
  // Versions whose text is stored (DOQ-74), keyed by the note they were read
  // for; null inside when they couldn't be read (no table yet, offline).
  const [loadedSnapshots, setLoadedSnapshots] = useState<{ docId: string; stored: SnapshotSummary[] | null } | null>(null);
  // Versions this panel already asked the server to capture, per note.
  const triedCapture = useRef<{ docId: string; versions: Set<number> }>({ docId, versions: new Set() });

  const wallet = useWallet();
  const [fundingError, setFundingError] = useState<string | null>(null);
  const [funding, setFunding] = useState(false);
  const unfunded = wallet.balance?.funded === false;
  // Email accounts sign with a passkey wallet; until they create one there is
  // nothing to sign with.
  const smartWallet = wallet.identity.kind === "email" ? wallet.identity.smartWallet : null;
  const noWallet = wallet.sessionAddress === null && smartWallet === null;
  const [creatingWallet, setCreatingWallet] = useState(false);
  const [addingPasskey, setAddingPasskey] = useState(false);
  // Once something is anchored, losing the only passkey would lock it.
  const needsBackup = smartWallet !== null && smartWallet.passkeys.length < 2;
  // Where users pay their own fees, a wallet below the most one write can cost
  // can't anchor until it's topped up.
  const paysOwnFees = USER_PAYS_FEES && smartWallet !== null;
  const preparing = wallet.preparingWallet;
  const lowBalance =
    paysOwnFees && !preparing && wallet.walletXlm !== null && wallet.walletXlm < MAX_USER_FEE_STROOPS;
  const [toppingUp, setToppingUp] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  // Turning a public toggle on waits for this confirm; turning it off does not.
  const [confirmPublic, setConfirmPublic] = useState<"headings" | "snapshots" | null>(null);

  async function topUp() {
    setToppingUp(true);
    try {
      await wallet.topUp();
      toast.success("Wallet topped up with test XLM");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "The top-up failed. Try again.");
    } finally {
      setToppingUp(false);
    }
  }

  async function addBackupPasskey() {
    setAddingPasskey(true);
    try {
      await wallet.addPasskey();
      toast.success("Backup passkey added");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "The passkey could not be added.");
    } finally {
      setAddingPasskey(false);
    }
  }

  async function createSmartWallet() {
    setCreatingWallet(true);
    try {
      await wallet.createSmartWallet();
      toast.success("Passkey wallet created");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Your wallet could not be created.");
    } finally {
      setCreatingWallet(false);
    }
  }

  // Undefined while this note's is loading. Writes the relay would refuse are
  // hidden, not offered (D-43, D-44).
  const signer = loadedSigner?.docId === docId ? loadedSigner.signer : undefined;
  const signingRefusal = signer ? noteSigningRefusal(signer, REGISTRY_EDITORS) : null;
  const canSign = signingRefusal === null;
  const signerLoading = signer === undefined;

  const tree = buildMindmap(title, markdown);
  const flatNodes = flattenNodes(tree);
  const chainVersion = chainDoc?.version ?? null;
  // A second register while the first may still land would be a second fee,
  // and one of the two would fail on-chain.
  const registrationPending = chainDoc == null && firstAnchor.length > 0;
  const versionList: VersionList | null = chainDoc
    ? history
    : registrationPending
      ? { versions: [], pending: firstAnchor }
      : null;
  const unanchored =
    chainDoc != null && localHash != null && localHash !== chainDoc.contentHash;
  // The contract bumps the version even for an unchanged hash, so re-anchoring
  // identical text would spend a fee on nothing.
  const upToDate = chainDoc != null && !unanchored;
  // This exact version was confirmed done.
  const markedDone =
    upToDate &&
    chainVersion != null &&
    rootNode?.status === "Verified" &&
    rootNode.tool === DONE_TOOL &&
    rootNode.artifactRef === doneRef(chainVersion);

  // Reads that finish after the panel unmounted or moved to another note are
  // dropped, and their retries stop.
  const docIdRef = useRef(docId);
  const mountedRef = useRef(true);
  useEffect(() => {
    docIdRef.current = docId;
  }, [docId]);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  /**
   * Re-reads the note's ledger state. With `expected` (a confirmed write the
   * panel already shows), a read that has not caught up with it is retried,
   * and never replaces what the receipt showed.
   */
  const refreshChain = useCallback(
    async (expected?: Expected) => {
      const current = () => mountedRef.current && docIdRef.current === docId;
      let doc = await DoqtriRegistry.getDocument(docId);
      for (const delay of expected ? CATCH_UP_DELAYS_MS : []) {
        if (caughtUp(doc, expected!)) break;
        await sleep(delay);
        if (!current()) return;
        doc = await DoqtriRegistry.getDocument(docId);
      }
      if (!current()) return;
      // Still behind: keep the receipt's state; reopening the note reads again.
      if (expected && !caughtUp(doc, expected)) return;
      setChainDoc(doc);
      if (!doc) {
        setHistory(null);
        setRootNode(null);
        setFirstAnchor(await readFirstAnchor(docId));
        return;
      }
      setFirstAnchor([]);
      const root = await DoqtriRegistry.getNode(docId, DONE_NODE).catch(() => null);
      if (!current()) return;
      setRootNode(root);
      // Horizon and the write index can trail the RPC too, so after a write a
      // history short of the ledger's version is read again before it is left
      // as it is. Other refreshes read it once: a short history can be final.
      for (const [attempt, delay] of [0, ...(expected ? CATCH_UP_DELAYS_MS : [])].entries()) {
        if (delay) await sleep(delay);
        if (!current()) return;
        let loaded: DocumentHistory | null;
        try {
          loaded = await getDocumentHistory(docId);
        } catch {
          // History is supplementary; the badge still works from get_document.
          if (attempt === 0 && current()) setHistory(null);
          continue;
        }
        if (!current()) return;
        setHistory(loaded);
        if (loaded == null || (!loaded.incomplete && loaded.versions.length >= doc.version)) return;
      }
    },
    [docId],
  );

  /**
   * Shows a confirmed text write at once, from its receipt, instead of after
   * the ledger reads; returns what the follow-up read should wait for. A
   * pending write (DOQ-5) is not on any ledger yet, so it shows nothing.
   */
  function showConfirmed(result: WriteReceipt, version: number, contentHash: string): Expected | null {
    if (result.pending) return null;
    setChainDoc((prev) => ({
      version,
      contentHash,
      nodeCount: prev?.nodeCount ?? 0,
      updatedAt: Math.floor(Date.now() / 1000),
      owner: prev?.owner,
    }));
    setFirstAnchor([]);
    return { contentHash, version };
  }

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const doc = await DoqtriRegistry.getDocument(docId);
      if (cancelled) return;
      setChainDoc(doc);
      if (!doc) {
        const first = await readFirstAnchor(docId);
        if (!cancelled) setFirstAnchor(first);
        return;
      }
      const root = await DoqtriRegistry.getNode(docId, DONE_NODE).catch(() => null);
      if (cancelled) return;
      setRootNode(root);
      try {
        const loaded = await getDocumentHistory(docId);
        if (!cancelled) setHistory(loaded);
      } catch {
        if (!cancelled) setHistory(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [docId]);

  // Hashing is cheap, but the editor fires on every keystroke.
  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      void sha256Hex(markdown).then((hash) => {
        if (!cancelled) setLocalHash(hash);
      });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [markdown]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const supabase = createSupabaseBrowserClient();
      const { data, error } = await supabase
        .from("documents")
        .select("publish_headings, workspace_id")
        .eq("id", docId)
        .maybeSingle();
      if (cancelled) return;
      setPublishHeadings(
        error || !data ? undefined : Boolean(data.publish_headings),
      );
      if (error || !data) return;
      // Read apart from publish_headings: a database without the DOQ-74
      // migration answers this one with an error and only this toggle hides.
      const { data: snapshotsFlag, error: snapshotsError } = await supabase
        .from("documents")
        .select("publish_snapshots")
        .eq("id", docId)
        .maybeSingle();
      if (cancelled) return;
      setPublishSnapshots(snapshotsError || !snapshotsFlag ? undefined : Boolean(snapshotsFlag.publish_snapshots));
      const { data: isAdmin } = await supabase.rpc("is_workspace_member", {
        p_workspace_id: data.workspace_id,
        p_min_role: "admin",
      });
      if (!cancelled) setCanPublishHeadings(isAdmin === true);
    })();
    return () => {
      cancelled = true;
    };
  }, [docId]);

  useEffect(() => {
    let cancelled = false;
    loadNoteSigner(createSupabaseBrowserClient(), docId)
      .catch(() => null)
      .then((loaded) => {
        if (!cancelled) setLoadedSigner({ docId, signer: loaded });
      });
    return () => {
      cancelled = true;
    };
  }, [docId]);

  useEffect(() => {
    let cancelled = false;
    void listStoredSnapshots(docId).then((stored) => {
      if (!cancelled) setLoadedSnapshots({ docId, stored });
    });
    return () => {
      cancelled = true;
    };
  }, [docId]);

  const storedSnapshots = loadedSnapshots?.docId === docId ? loadedSnapshots.stored : null;

  // Stores the latest anchored version's text once the ledger has it and the
  // saved note is that text (DOQ-74): right after Save & anchor or Mark done,
  // and for a version anchored before snapshots existed or relayed and
  // confirmed later. The server hashes the saved note and compares it with
  // the ledger itself; right after a write its RPC can trail the receipt by
  // a few seconds, so "not the anchored text" is asked again a few times.
  useEffect(() => {
    if (triedCapture.current.docId !== docId) triedCapture.current = { docId, versions: new Set() };
    const tried = triedCapture.current.versions;
    if (!shouldCapture({ chainVersion, upToDate, stored: storedSnapshots, tried, canWrite: canSign })) return;
    tried.add(chainVersion!);
    void (async () => {
      let answer = await captureSnapshot(docId);
      for (const delay of CATCH_UP_DELAYS_MS) {
        if (answer.ok || answer.state !== "not-current") break;
        await sleep(delay);
        if (!mountedRef.current || docIdRef.current !== docId) return;
        answer = await captureSnapshot(docId);
      }
      if (!mountedRef.current || docIdRef.current !== docId) return;
      if (answer.ok) {
        setLoadedSnapshots((prev) =>
          prev?.docId === docId && prev.stored
            ? {
                docId,
                stored: [
                  { version: answer.version, contentHash: answer.contentHash, source: "anchor", createdAt: new Date().toISOString() },
                  ...prev.stored.filter((s) => s.version !== answer.version),
                ],
              }
            : prev,
        );
      }
      // A failed capture stays quiet: the note is anchored either way, and
      // the next open of this note asks again.
    })();
  }, [docId, chainVersion, upToDate, storedSnapshots, canSign]);

  /** Stores an uploaded past version, if the server finds its hash on the ledger for that version. */
  async function addPastVersion(version: number, file: File) {
    const answer = await backfillSnapshot(docId, version, await file.text());
    if (!answer.ok) {
      toast.error(describeStore(answer, `v${version}`));
      return;
    }
    toast.success(describeStore(answer, file.name));
    setLoadedSnapshots({ docId, stored: await listStoredSnapshots(docId) });
  }

  async function withWallet<T>(fn: (address: string) => Promise<T>) {
    // Opens the wallet modal in place when disconnected, and refuses to sign
    // with an account other than the one that owns this vault.
    const address = await wallet.ensureWallet();
    return fn(address);
  }

  /** Funding problems stay on screen next to the buttons; the rest are toasts. */
  function reportError(e: unknown, fallback: string) {
    if (isFeeDeclined(e)) {
      toast.info(e.message);
      return;
    }
    if (e instanceof DoqtriError && e.code === "NOT_FUNDED") {
      setFundingError(e.message);
      void wallet.refreshBalance();
      return;
    }
    toast.error(e instanceof Error ? e.message : fallback);
  }

  async function saveAndAnchor() {
    setBusy(true);
    setReceipt(null);
    setFundingError(null);
    try {
      // Save first and hash what was stored: anchoring text Supabase doesn't
      // hold would leave the audit page unable to match it.
      setAnchorStep("saving");
      const saved = await onSave();
      const contentHash = await sha256Hex(saved);
      if (chainDoc != null && contentHash === chainDoc.contentHash) {
        toast.success(`Saved — v${chainDoc.version} already anchors this text`);
        return;
      }
      const registering = chainVersion == null;
      if (registering && registrationPending) {
        toast.info(`Saved. ${REGISTRATION_PENDING}`);
        await refreshChain();
        return;
      }
      setAnchorStep("signing");
      const result = await withWallet(async (address) => {
        const target = await loadWriteTarget(docId);
        if (registering) {
          return DoqtriRegistry.registerDocument(address, docId, contentHash, target);
        }
        return DoqtriRegistry.updateDocument(address, docId, contentHash, target);
      });
      reportWorkspaceAssignment(result);
      setReceipt({
        ...result,
        kind: registering ? "register" : "update",
        contentHash,
      });
      announceWrite(
        result,
        registering
          ? `Saved & registered as v${result.version ?? 1}`
          : `Saved & updated to v${result.version ?? "?"}`,
      );
      const expected = showConfirmed(result, result.version ?? (chainVersion ?? 0) + 1, contentHash);
      if (expected) void refreshChain(expected);
      else await refreshChain();
      void wallet.refreshBalance();
    } catch (e) {
      reportError(e, "Save & anchor failed");
    } finally {
      setAnchorStep(null);
      setBusy(false);
    }
  }

  async function syncNode() {
    setBusy(true);
    setReceipt(null);
    setFundingError(null);
    try {
      if (chainVersion == null) {
        throw new DoqtriError("NOT_REGISTERED", "Anchor the document first");
      }
      const result = await withWallet(async (address) =>
        DoqtriRegistry.setNodeStatus(
          address,
          docId,
          nodeId,
          status,
          tool || "manual",
          artifact,
          await loadWriteTarget(docId),
        ),
      );
      reportWorkspaceAssignment(result);
      setReceipt({ ...result, kind: "node", nodeId, version: chainVersion });
      announceWrite(result, `Node “${nodeId}” synced on-chain`);
      await refreshChain();
      void wallet.refreshBalance();
    } catch (e) {
      reportError(e, "Ship failed");
    } finally {
      setBusy(false);
    }
  }

  /**
   * One click for "this mindmap is finished": save, then one registry
   * `anchor` call that anchors the text (a new version only if it changed)
   * and marks the root node Verified for that version. One transaction, so
   * one signature.
   */
  async function markDone() {
    setBusy(true);
    setReceipt(null);
    setFundingError(null);
    try {
      setDoneStep("saving");
      const saved = await onSave();
      if (registrationPending) {
        toast.info(`Saved. ${REGISTRATION_PENDING}`);
        await refreshChain();
        return;
      }
      const contentHash = await sha256Hex(saved);
      const address = await wallet.ensureWallet();
      const target = await loadWriteTarget(docId);

      // The version this call will leave: the same one if the text is already
      // anchored, otherwise the next (v1 for a new document).
      const current = chainDoc?.version ?? null;
      const version =
        current != null && contentHash === chainDoc?.contentHash ? current : (current ?? 0) + 1;

      setDoneStep("anchoring");
      const anchored = await DoqtriRegistry.anchor(
        address,
        docId,
        contentHash,
        [{ nodeId: DONE_NODE, status: "Verified", tool: DONE_TOOL, artifactRef: doneRef(version) }],
        target,
      );
      reportWorkspaceAssignment(anchored);
      const doneVersion = anchored.version ?? version;
      setReceipt({ ...anchored, kind: "done", version: doneVersion, contentHash });
      announceWrite(anchored, `Mindmap marked done and anchored as v${version}`);
      const expected = showConfirmed(anchored, doneVersion, contentHash);
      if (expected) {
        setRootNode({
          status: "Verified",
          tool: DONE_TOOL,
          artifactRef: doneRef(doneVersion),
          updatedAt: Math.floor(Date.now() / 1000),
        });
        void refreshChain(expected);
      } else {
        await refreshChain();
      }
      void wallet.refreshBalance();
    } catch (e) {
      reportError(e, "Mark done failed");
    } finally {
      setDoneStep(null);
      setBusy(false);
    }
  }

  async function fundAccount() {
    setFunding(true);
    try {
      await wallet.fund();
      setFundingError(null);
      toast.success("Funded with Friendbot");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Friendbot failed");
    } finally {
      setFunding(false);
    }
  }

  function downloadAnchored() {
    // The exact bytes sha256Hex hashed: a Blob encodes strings as UTF-8, no BOM.
    const blob = new Blob([markdown], {
      type: "text/markdown;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${title || docId}.v${chainVersion}.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function togglePublishHeadings(next: boolean) {
    const previous = publishHeadings;
    setPublishHeadings(next);
    const supabase = createSupabaseBrowserClient();
    const { error } = await supabase
      .from("documents")
      .update({ publish_headings: next })
      .eq("id", docId);
    if (error) {
      setPublishHeadings(previous);
      toast.error(
        error.code === "42501"
          ? "Only an admin of this workspace can change this"
          : "Could not update public page setting",
      );
      return;
    }
    toast.success(next ? "Headings now show on the public page." : "Headings are hidden from the public page.");
  }

  async function togglePublishSnapshots(next: boolean) {
    const previous = publishSnapshots;
    setPublishSnapshots(next);
    const supabase = createSupabaseBrowserClient();
    const { error } = await supabase.from("documents").update({ publish_snapshots: next }).eq("id", docId);
    if (error) {
      setPublishSnapshots(previous);
      toast.error(error.code === "42501" ? "Only an admin of this workspace can change this" : "Could not update public page setting");
      return;
    }
    toast.success(next ? "The text of anchored versions is public now." : "The text of anchored versions is hidden from public pages.");
  }

  return (
    <div className="text-sm">
      <PanelSection
        icon={<AnchorIcon />}
        title="Stellar proof"
        action={<ProofStatus version={chainVersion} unanchored={unanchored} />}
      >
        {noWallet ? (
          <div
            data-testid="no-wallet-notice"
            className="glass text-muted-foreground grid gap-1.5 rounded-xl px-2.5 py-2 text-xs"
          >
            <span>
              Anchoring on Stellar needs a wallet. Create one with a passkey — your fingerprint,
              face, or device PIN. Doqtri covers the fees.
            </span>
            <Button
              loading={creatingWallet}
              type="button"
              size="sm"
              variant="outline"
              disabled={creatingWallet}
              className="h-6 justify-self-start px-2 text-xs max-lg:text-sm"
              onClick={() => void createSmartWallet()}
            >
              {creatingWallet ? "Creating wallet…" : "Create passkey wallet"}
            </Button>
          </div>
        ) : null}

        {preparing ? (
          <div
            role="status"
            data-testid="wallet-preparing-notice"
            className="glass text-muted-foreground flex items-center gap-2 rounded-xl px-2.5 py-2 text-xs"
          >
            <Loader2Icon className="size-3.5 shrink-0 animate-spin" />
            <span>
              {smartWallet
                ? "Getting your wallet ready: adding free test XLM for network fees. Usually about 10 seconds."
                : "Funding your testnet account with Friendbot so it can pay network fees…"}
            </span>
          </div>
        ) : null}

        {lowBalance ? (
          <div
            role="alert"
            data-testid="low-balance-notice"
            className="glass relative grid gap-1.5 rounded-xl py-2 pr-2.5 pl-6 text-xs before:absolute before:top-[13px] before:left-2.5 before:size-1.5 before:rounded-full before:bg-warning before:shadow-[0_0_6px_var(--warning)]"
          >
            <span>
              Your wallet has {formatXlm(wallet.walletXlm!)} XLM. Each write takes its network fee from the wallet, so
              it needs at least {formatXlm(MAX_USER_FEE_STROOPS)} XLM to anchor.
            </span>
            <Button
              loading={toppingUp}
              type="button"
              size="sm"
              variant="outline"
              disabled={toppingUp}
              className="h-6 justify-self-start px-2 text-xs max-lg:text-sm"
              onClick={() => void topUp()}
            >
              {toppingUp ? "Topping up…" : "Top up with test XLM"}
            </Button>
          </div>
        ) : null}

        {needsBackup && chainVersion != null ? (
          <div
            data-testid="backup-passkey-notice"
            className="glass relative grid gap-1.5 rounded-xl py-2 pr-2.5 pl-6 text-xs before:absolute before:top-[13px] before:left-2.5 before:size-1.5 before:rounded-full before:bg-warning before:shadow-[0_0_6px_var(--warning)]"
          >
            <span>
              This note is anchored with your only passkey. Add a backup on another device or a security key, so
              losing this one doesn&apos;t lock it.
            </span>
            <Button
              loading={addingPasskey}
              type="button"
              size="sm"
              variant="outline"
              disabled={addingPasskey}
              className="h-6 justify-self-start px-2 text-xs max-lg:text-sm"
              onClick={() => void addBackupPasskey()}
            >
              {addingPasskey ? "Adding passkey…" : "Add a backup passkey"}
            </Button>
          </div>
        ) : null}

        {!noWallet && !preparing && (fundingError || unfunded) ? (
          <div
            role="alert"
            data-testid="funding-warning"
            className="glass relative grid gap-1.5 rounded-xl py-2 pr-2.5 pl-6 text-xs before:absolute before:top-[13px] before:left-2.5 before:size-1.5 before:rounded-full before:bg-warning before:shadow-[0_0_6px_var(--warning)]"
          >
            <span>
              {fundingError ??
                "This wallet is not funded yet, so it cannot pay transaction fees."}
            </span>
            {!IS_MAINNET ? (
              <Button
                loading={funding}
                type="button"
                size="sm"
                variant="outline"
                disabled={funding}
                className="h-6 justify-self-start px-2 text-xs max-lg:text-sm"
                onClick={() => void fundAccount()}
              >
                Fund with Friendbot
              </Button>
            ) : null}
          </div>
        ) : null}

        {markedDone ? (
          <div
            data-testid="marked-done"
            className="glass flex items-center gap-2 rounded-xl px-2.5 py-2 text-sm max-lg:text-base"
          >
            <CircleCheckIcon className="text-success size-4 shrink-0" strokeWidth={2} aria-hidden />
            <span className="flex-1">
              Done · v{chainVersion}
              {rootNode?.updatedAt ? (
                <span className="text-muted-foreground"> · {new Date(rootNode.updatedAt * 1000).toLocaleDateString()}</span>
              ) : null}
            </span>
          </div>
        ) : canSign ? (
          <Button
            loading={doneStep !== null || preparing}
            type="button"
            size="sm"
            data-testid="mark-done"
            disabled={busy || unfunded || noWallet || lowBalance || preparing || signerLoading}
            title="Save, anchor this version and record on Stellar that the mindmap is done"
            className="w-full"
            onClick={() => void markDone()}
          >
            <FlagIcon />
            {doneStep === "saving"
              ? "Saving…"
              : doneStep === "anchoring"
                ? "Anchoring…"
                : preparing
                    ? "Wallet getting ready…"
                    : rootNode?.tool === DONE_TOOL
                      ? "Mark this version done"
                      : "Mark mindmap done"}
          </Button>
        ) : null}

        {signingRefusal ? (
          <p data-testid="signing-notice" className="glass text-muted-foreground rounded-xl px-2.5 py-2 text-xs">
            {NOTE_SIGNING_NOTICE[signingRefusal]}
          </p>
        ) : (
          <Button
            loading={anchorStep !== null || preparing}
            type="button"
            size="sm"
            variant="outline"
            disabled={busy || unfunded || noWallet || lowBalance || preparing || upToDate || signerLoading}
            title={
              upToDate
                ? "This version of the note is already anchored"
                : preparing
                  ? "Your wallet is almost ready"
                  : undefined
            }
            className="w-full"
            onClick={() => void saveAndAnchor()}
          >
            <AnchorIcon />
            {anchorStep === "saving"
              ? "Saving…"
              : anchorStep === "signing"
                ? "Signing & confirming…"
                : preparing
                  ? "Wallet getting ready…"
                  : "Save & anchor"}
          </Button>
        )}
        {canSign && paysOwnFees && !lowBalance ? (
          <p className="text-muted-foreground text-xs" data-testid="fee-note">
            Each write pays its network fee from your wallet, never more than {formatXlm(MAX_USER_FEE_STROOPS)} XLM.
          </p>
        ) : null}

        {registrationPending ? (
          <p data-testid="registration-pending" className="glass text-muted-foreground rounded-xl px-2.5 py-2 text-xs">
            {REGISTRATION_PENDING}
          </p>
        ) : null}

        {receipt ? (
          <ReceiptCard receipt={receipt} onCopyHash={(hash) => void copy(hash, "Transaction hash")} />
        ) : null}

        {/* The version number lives with its history rather than in the header,
            where it crowded the status and wrapped the "Stellar proof" title. */}
        {hasVersionHistory(versionList) ? (
          <VersionHistory
            history={versionList}
            current={chainVersion}
            compareHref={diffHref(docId)}
            stored={storedSnapshots}
            onAddCopy={canSign && !history?.incomplete ? (version, file) => void addPastVersion(version, file) : null}
          />
        ) : chainVersion != null ? (
          <div className="text-muted-foreground flex items-center justify-between gap-2 text-xs">
            On-chain version
            <StatusTag tone="onchain" className="font-mono">
              v{chainVersion}
            </StatusTag>
          </div>
        ) : null}
      </PanelSection>

      {chainVersion != null || MARKET_CONTRACT_ID ? (
        <PanelSection icon={<Share2Icon />} title="Share">
          {chainVersion != null ? (
            <div className="flex gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 flex-1 px-2 text-xs max-lg:text-base"
                onClick={() =>
                  void copy(`${window.location.origin}/d/${docId}`, "Audit link")
                }
              >
                <LinkIcon />
                Audit link
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 flex-1 px-2 text-xs max-lg:text-base"
                disabled={unanchored || localHash == null}
                title={
                  unanchored
                    ? "The note has changed since it was anchored. Save & anchor it first."
                    : "Download the exact text whose hash is on-chain"
                }
                onClick={downloadAnchored}
              >
                <ArrowUpFromLineIcon />
                Anchored .md
              </Button>
            </div>
          ) : null}
          {chainVersion != null ? <ShareEmbedButton docId={docId} /> : null}

          {MARKET_CONTRACT_ID ? (
            <>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={noWallet}
                title={noWallet ? "Create a passkey wallet first" : "Share this note as a community template"}
                className="h-7 w-full px-2 text-xs max-lg:text-base"
                data-testid="publish-template"
                onClick={() => setPublishOpen(true)}
              >
                <StoreIcon />
                Publish as template
              </Button>
              {publishOpen ? (
                <PublishTemplateDialog
                  key={docId}
                  open={publishOpen}
                  onOpenChange={setPublishOpen}
                  docId={docId}
                  title={title}
                  onSave={onSave}
                />
              ) : null}
            </>
          ) : null}

          {chainVersion != null && publishHeadings !== undefined ? (
            <label
              className="text-muted-foreground flex items-center gap-2 text-xs"
              title={canPublishHeadings ? undefined : "Only an admin of this workspace can change this"}
            >
              <input
                type="checkbox"
                className="accent-primary"
                checked={publishHeadings === true}
                disabled={publishHeadings === null || !canPublishHeadings}
                onChange={(e) => (e.target.checked ? setConfirmPublic("headings") : void togglePublishHeadings(false))}
              />
              Show headings on public page
            </label>
          ) : null}
          {chainVersion != null && publishSnapshots !== undefined ? (
            <label
              className="text-muted-foreground flex items-center gap-2 text-xs"
              title={
                canPublishHeadings
                  ? "Anyone can then read each anchored version's full text, and the plan vs shipped page checks it against the ledger in their browser"
                  : "Only an admin of this workspace can change this"
              }
            >
              <input
                type="checkbox"
                className="accent-primary"
                checked={publishSnapshots === true}
                disabled={publishSnapshots === null || !canPublishHeadings}
                onChange={(e) => (e.target.checked ? setConfirmPublic("snapshots") : void togglePublishSnapshots(false))}
                data-testid="publish-snapshots"
              />
              Publish anchored versions&apos; text
            </label>
          ) : null}
          <ConfirmDialog
            open={confirmPublic !== null}
            onOpenChange={(open) => !open && setConfirmPublic(null)}
            title={confirmPublic === "snapshots" ? "Publish the text of anchored versions?" : "Show headings on the public page?"}
            description={
              confirmPublic === "snapshots"
                ? "Anyone who opens this note's public pages can read the full text of each anchored version. You can turn it off later, but anyone could have copied the text by then."
                : "Anyone who opens this note's public page can read its title and headings. The rest of the text stays private."
            }
            confirmLabel={confirmPublic === "snapshots" ? "Publish text" : "Show headings"}
            onConfirm={() =>
              void (confirmPublic === "snapshots" ? togglePublishSnapshots(true) : togglePublishHeadings(true))
            }
          />
        </PanelSection>
      ) : null}

      {canSign ? (
        <PanelSection icon={<ListChecksIcon />} title="Node status">
          {chainDoc ? (
            <GithubPending
              key={`github-pending-${docId}`}
              docId={docId}
              chainHash={chainDoc.contentHash}
              labels={new Map(flatNodes.map((n) => [n.id, n.label]))}
              onAnchored={() => void refreshChain()}
            />
          ) : null}

          <label className="text-muted-foreground grid gap-1">
            Node
            <Select
              value={nodeId}
              onValueChange={(next) => next && setNodeId(next as string)}
              items={Object.fromEntries(flatNodes.map((n) => [n.id, n.label]))}
            >
              <SelectTrigger aria-label="Node" className="h-8 text-sm max-lg:h-10 max-lg:text-[16px]/[calc(24/16)]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {flatNodes.map((n) => (
                  <SelectItem key={n.id} value={n.id}>
                    {n.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>

          <label className="text-muted-foreground grid gap-1">
            Status
            <Select value={status} onValueChange={(next) => next && setStatus(next as NodeStatus)}>
              <SelectTrigger aria-label="Status" className="h-8 text-sm max-lg:h-10 max-lg:text-[16px]/[calc(24/16)]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {NODE_STATUSES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {s}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>

          <label className="text-muted-foreground grid gap-1">
            Tool
            <input
              className="text-foreground focus-visible:border-ring focus-visible:ring-ring/50 h-8 max-lg:h-10 max-lg:text-[16px]/[calc(24/16)] rounded-[10px] border border-glass-lo bg-glass px-2.5 shadow-[inset_0_1px_0_0_var(--glass-hi)] outline-none focus-visible:ring-3"
              placeholder="n8n / Make / Retool"
              value={tool}
              onChange={(e) => setTool(e.target.value)}
            />
          </label>

          <label className="text-muted-foreground grid gap-1">
            Artifact
            <input
              className="text-foreground focus-visible:border-ring focus-visible:ring-ring/50 h-8 max-lg:h-10 max-lg:text-[16px]/[calc(24/16)] rounded-[10px] border border-glass-lo bg-glass px-2.5 shadow-[inset_0_1px_0_0_var(--glass-hi)] outline-none focus-visible:ring-3"
              placeholder="wf_id or URL"
              value={artifact}
              onChange={(e) => setArtifact(e.target.value)}
            />
          </label>

          <Button
            loading={busy && anchorStep === null}
            type="button"
            size="sm"
            variant="secondary"
            disabled={busy || unfunded || noWallet || lowBalance || signerLoading}
            className="w-full"
            onClick={() => void syncNode()}
          >
            <RefreshCwIcon />
            Sync node status
          </Button>
        </PanelSection>
      ) : null}

      {SIGNOFF_CONTRACT_ID && chainVersion != null ? (
        <ReviewersPanel key={`reviewers-${docId}`} docId={docId} owner={chainDoc?.owner} version={chainVersion} />
      ) : null}

      <NodeLinks
        key={docId}
        docId={docId}
        title={title}
        nodes={flatNodes}
        anchored={chainVersion != null}
        canSign={canSign}
        signerLoading={signerLoading}
        onSynced={() => void refreshChain()}
        onSave={onSave}
      />
    </div>
  );
}

/** One pill for the header: is this note's current text on the ledger? */
function ProofStatus({
  version,
  unanchored,
}: {
  version: number | null;
  unanchored: boolean;
}) {
  if (version == null) {
    return <StatusTag tone="planned">local</StatusTag>;
  }
  return unanchored ? (
    <StatusTag tone="warning" title={`The note has changed since v${version} was anchored`}>
      unanchored changes
    </StatusTag>
  ) : (
    <StatusTag tone="verified" title={`v${version} is anchored on Stellar`}>
      anchored
    </StatusTag>
  );
}

function flattenNodes(
  root: { id: string; label: string; children: { id: string; label: string; children: unknown[] }[] },
): { id: string; label: string }[] {
  const out: { id: string; label: string }[] = [{ id: root.id, label: root.label }];
  const walk = (nodes: typeof root.children) => {
    for (const n of nodes) {
      out.push({ id: n.id, label: n.label });
      walk(n.children as typeof root.children);
    }
  };
  walk(root.children);
  return out;
}
