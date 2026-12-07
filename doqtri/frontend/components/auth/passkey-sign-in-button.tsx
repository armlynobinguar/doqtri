"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { KeyRoundIcon, Loader2Icon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { passkeySignIn, type PasskeySignInConfig } from "@/lib/passkey-sign-in";
import { passkeysSupported } from "@/lib/passkey-wallet";
import { markReturningVisitor } from "@/lib/returning-visitor";

/** /login, while SEP-45 is served (DOQ-66): an email account's passkey wallet signs its owner in. */
export function PasskeySignInButton({ config, next = "/vault" }: { config: PasskeySignInConfig; next?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function handleSignIn() {
    if (!passkeysSupported()) {
      toast.error("This browser can't use passkeys.");
      return;
    }
    setBusy(true);
    try {
      await passkeySignIn(config);
      markReturningVisitor();

      router.refresh();
      router.push(next);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not sign in with your passkey");
      setBusy(false);
    }
  }

  return (
    <Button type="button" size="lg" variant="ghost" disabled={busy} className="w-full rounded-full" onClick={() => void handleSignIn()}>
      {busy ? <Loader2Icon className="animate-spin" /> : <KeyRoundIcon />}
      {busy ? "Signing in…" : "Use a passkey"}
    </Button>
  );
}
