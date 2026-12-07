"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2Icon, StampIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { FeeConfirmHost } from "@/components/vault/fee-confirm";
import { announceWrite, ReceiptCard, type Receipt } from "@/components/vault/receipt-card";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { walletAddressFromEmail } from "@/lib/wallet-address";
import { NETWORK } from "@/lib/stellar/smart-wallet-config";
import { setPasskeyWallet, type PasskeyWalletRef } from "@/lib/passkey-wallet";
import { connectWallet, getWalletAddress, shortenAddress } from "@/lib/wallet";
import { DoqtriError } from "@/lib/stellar/errors";
import { isFeeDeclined } from "@/lib/stellar/fee-preview";
import { DoqtriRegistry } from "@/lib/stellar/contract-client";
import { DoqtriSignoff, noteHash, signoffVersionProblem } from "@/lib/stellar/signoff-client";

/*
 * "Sign off on version N" on the public audit page (WP-4.8, DOQ-62). The
 * page itself is public and cached, so who is signed in is read here, in the
 * browser: a wallet account signs with its own wallet, an email account
 * with its passkey wallet, the same signers the vault uses. Nothing shows
 * unless that wallet is one of the note's reviewers. Only the note's hash
 * goes on-chain (`attest`); the note itself is kept nowhere.
 */

/** The signed-in user's signing wallet, as the vault layout reads it; null when signed out or without one. */
async function signedInSigner(): Promise<{ address: string; passkey: PasskeyWalletRef | null } | null> {
  const supabase = createSupabaseBrowserClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const address = walletAddressFromEmail(user.email);
  if (address) return { address, passkey: null };
  // RLS: only the caller's own wallet and passkeys are visible.
  const [{ data: wallet }, { data: passkeys }] = await Promise.all([
    supabase.from("smart_wallets").select("address, created_tx").eq("network", NETWORK).maybeSingle(),
    supabase
      .from("wallet_passkeys")
      .select("credential_id, public_key, created_at")
      .eq("network", NETWORK)
      .order("created_at", { ascending: true }),
  ]);
  if (!wallet || !passkeys?.length) return null;
  return {
    address: wallet.address,
    passkey: {
      address: wallet.address,
      createdTx: wallet.created_tx,
      passkeys: passkeys.map((p) => ({
        credentialId: p.credential_id as string,
        // bytea arrives as "\x" + hex over PostgREST.
        publicKey: String(p.public_key).replace(/^\\x/, ""),
        createdAt: p.created_at as string,
      })),
    },
  };
}

export function ReviewerSignoff({
  docId,
  version,
  reviewers,
  signedBy,
}: {
  docId: string;
  /** The registry's current version: the one a sign-off accepts. */
  version: number;
  reviewers: string[];
  /** Reviewers who already signed off on `version`, as the page read them. */
  signedBy: string[];
}) {
  const [signer, setSigner] = useState<{ address: string; passkey: PasskeyWalletRef | null } | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const router = useRouter();

  useEffect(() => {
    let cancelled = false;
    signedInSigner()
      .catch(() => null)
      .then((found) => {
        if (!cancelled) setSigner(found);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // The registry client signs as a C… address by looking its passkey up there.
  useEffect(() => {
    if (!signer?.passkey) return;
    setPasskeyWallet(signer.passkey);
    return () => setPasskeyWallet(null);
  }, [signer]);

  if (!signer || !reviewers.includes(signer.address)) return null;
  const signed = receipt !== null || signedBy.includes(signer.address);

  async function signOff() {
    if (!signer) return;
    setBusy(true);
    try {
      if (!signer.passkey) {
        // Freighter or another wallet: it must be on the account this session belongs to.
        const connected = (await getWalletAddress()) ?? (await connectWallet());
        if (connected !== signer.address) {
          throw new DoqtriError(
            "WRONG_ACCOUNT",
            `You're signed in as ${shortenAddress(signer.address)}, but your wallet is on ${shortenAddress(connected)}. Switch accounts in your wallet.`,
          );
        }
      }
      // The page is cached for 30 s: never sign off on a version that is no longer current.
      const problem = signoffVersionProblem(version, (await DoqtriRegistry.getDocument(docId))?.version ?? null);
      if (problem) {
        toast.error(problem);
        router.refresh();
        return;
      }
      const hash = await noteHash(note);
      const result = await DoqtriSignoff.attest(signer.address, docId, version, hash);
      setReceipt({ ...result, kind: "signoff", version, noteHash: hash });
      announceWrite(result, `Signed off on v${version}`);
    } catch (e) {
      if (isFeeDeclined(e)) toast.info(e.message);
      else toast.error(e instanceof Error ? e.message : "Sign-off failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div data-testid="reviewer-signoff" className="glass grid gap-2.5 rounded-2xl px-5 py-4 text-[13px]">
      <FeeConfirmHost />
      <p className="font-medium">You&apos;re a reviewer of this document.</p>
      {receipt ? (
        <ReceiptCard
          receipt={receipt}
          onCopyHash={(hash) => void navigator.clipboard.writeText(hash).then(() => toast.success("Transaction hash copied"))}
        />
      ) : signed ? (
        <p className="text-muted-foreground" data-testid="already-signed">
          You signed off on v{version}.
        </p>
      ) : null}
      {signed ? null : (
        <>
          <label className="text-muted-foreground grid gap-1 text-[12px]">
            Note (optional)
            <Textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="What you checked, or anything to add"
              className="text-[13px]"
            />
          </label>
          <p className="text-muted-foreground text-[12px]">
            Only the note&apos;s SHA-256 hash goes on-chain, and Doqtri doesn&apos;t keep the note. Keep a copy if
            you want to show what it said.
          </p>
          <Button type="button" className="justify-self-start" disabled={busy} onClick={() => void signOff()}>
            {busy ? <Loader2Icon className="animate-spin" /> : <StampIcon />}
            Sign off on version {version}
          </Button>
        </>
      )}
    </div>
  );
}
