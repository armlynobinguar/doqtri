"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { useVaultRefresh } from "@/components/vault/note-overlay";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { DoqtriError } from "@/lib/stellar/errors";
import {
  fundWithFriendbot,
  getAccountBalance,
  type AccountBalance,
} from "@/lib/stellar/horizon";
import {
  connectWallet,
  disconnectWallet,
  getWalletAddress,
  onWalletState,
  shortenAddress,
} from "@/lib/wallet";
import { exchangeWalletSession } from "@/lib/wallet-session";
import {
  addPasskey as addWalletPasskey,
  createPasskeyWallet,
  removePasskey as removeWalletPasskey,
  setPasskeyWallet,
  warmPasskeyWallet,
} from "@/lib/passkey-wallet";
import type { VaultIdentity } from "@/lib/types";
import { IS_MAINNET } from "@/lib/stellar/config";
import { MAX_USER_FEE_STROOPS, USER_PAYS_FEES } from "@/lib/stellar/smart-wallet-config";
import { xlmBalanceStroops } from "@/lib/stellar/wallet-balance";

const BALANCE_POLL_MS = 30_000;
/** While a new wallet waits for its first test XLM, how often to look. */
const SETUP_POLL_MS = 2_000;
/** The server tops up a new wallet itself; ask again from here if it hasn't landed by then. */
const SETUP_FALLBACK_TOP_UP_MS = 40_000;
/** Stop waiting; the low-balance notice and Top up take over. */
const SETUP_GIVE_UP_MS = 90_000;

/**
 * Two addresses that used to be conflated:
 *
 * - `sessionAddress` owns the vault: the wallet the Supabase session was
 *   issued for. It only changes through an explicit exchange.
 * - `walletAddress` is whatever the wallet kit reports right now. It comes and
 *   goes with extension state and account switches.
 *
 * Wallet events only ever update `walletAddress`. Nothing here navigates to
 * /login: a disconnected wallet leaves the session (and the vault) intact
 * with a reconnect affordance, and a different account is surfaced as a
 * mismatch the user resolves on purpose.
 */
type WalletContextValue = {
  identity: VaultIdentity;
  sessionAddress: string | null;
  walletAddress: string | null;
  mismatch: boolean;
  balance: AccountBalance | null;
  balanceError: boolean;
  refreshBalance: () => Promise<void>;
  /** The vault's wallet, connected; opens the wallet modal if it is not. */
  ensureWallet: () => Promise<string>;
  reconnect: () => Promise<void>;
  /** Re-issues the session for the wallet's current account. */
  switchVault: () => Promise<void>;
  disconnect: () => Promise<void>;
  /** Ends the session without touching any wallet (email accounts). */
  signOut: () => Promise<void>;
  /** Email accounts: one passkey prompt, then the deployed wallet's address. */
  createSmartWallet: () => Promise<string>;
  /** Email accounts: create a passkey and add it to the wallet. */
  addPasskey: () => Promise<void>;
  /** Email accounts: remove one passkey (never the last). */
  removePasskey: (credentialId: string) => Promise<void>;
  /** Email accounts where users pay fees: the passkey wallet's XLM, in stroops; null until read. */
  walletXlm: bigint | null;
  /** Testnet: fill the passkey wallet with free test XLM. */
  topUp: () => Promise<void>;
  fund: () => Promise<void>;
  /**
   * A new wallet is being made ready to anchor: a passkey wallet waiting for
   * its first test XLM, or a Freighter account being funded by Friendbot.
   */
  preparingWallet: boolean;
  /** The vault can sign and pay for a write right now. */
  walletReady: boolean;
};

const WalletContext = createContext<WalletContextValue | null>(null);

export function WalletProvider({
  identity,
  children,
}: {
  identity: VaultIdentity;
  children: React.ReactNode;
}) {
  const sessionAddress = identity.kind === "wallet" ? identity.address : null;
  const smartWallet = identity.kind === "email" ? identity.smartWallet : null;
  const router = useRouter();
  const refresh = useVaultRefresh();

  const [walletXlm, setWalletXlm] = useState<bigint | null>(null);
  const smartAddress = smartWallet?.address ?? null;
  const refreshWalletXlm = useCallback(async () => {
    if (!USER_PAYS_FEES || !smartAddress) return;
    try {
      setWalletXlm(await xlmBalanceStroops(smartAddress));
    } catch {
      // Leave the last known value; the next refresh tries again.
    }
  }, [smartAddress]);
  useEffect(() => {
    const first = setTimeout(() => void refreshWalletXlm(), 0);
    const timer = setInterval(() => void refreshWalletXlm(), BALANCE_POLL_MS);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [refreshWalletXlm]);

  const topUp = useCallback(async () => {
    const res = await fetch("/api/chain/topup", { method: "POST" });
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) throw new Error(body.error ?? "The top-up failed. Try again.");
    await refreshWalletXlm();
  }, [refreshWalletXlm]);

  // A wallet that was just created: the server is adding its first test XLM.
  // Look every couple of seconds until it can pay for a write, instead of
  // waiting for the 30s poll.
  const [setupStartedAt, setSetupStartedAt] = useState<number | null>(null);
  useEffect(() => {
    if (setupStartedAt === null || !smartAddress) return;
    let stopped = false;
    let askedAgain = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      let xlm: bigint | null = null;
      try {
        xlm = await xlmBalanceStroops(smartAddress);
      } catch {
        // Try again on the next tick.
      }
      if (stopped) return;
      if (xlm !== null) setWalletXlm(xlm);
      const waited = Date.now() - setupStartedAt;
      if ((xlm !== null && xlm >= MAX_USER_FEE_STROOPS) || waited > SETUP_GIVE_UP_MS) {
        setSetupStartedAt(null);
        return;
      }
      if (waited > SETUP_FALLBACK_TOP_UP_MS && !askedAgain) {
        askedAgain = true;
        await fetch("/api/chain/topup", { method: "POST" }).catch(() => undefined);
        if (stopped) return;
      }
      timer = setTimeout(() => void tick(), SETUP_POLL_MS);
    };
    timer = setTimeout(() => void tick(), 0);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [setupStartedAt, smartAddress]);

  // The registry client signs as a C… address by looking its passkey up here.
  useEffect(() => {
    setPasskeyWallet(smartWallet);
    if (smartWallet) {
      // Fetch the passkey kit while the user reads, not when they anchor.
      const idle = window.requestIdleCallback ?? ((fn: () => void) => window.setTimeout(fn, 1_500));
      idle(() => warmPasskeyWallet());
    }
    return () => setPasskeyWallet(null);
  }, [smartWallet]);
  const [walletAddress, setWalletAddress] = useState<string | null>(null);
  const [balance, setBalance] = useState<AccountBalance | null>(null);
  const [balanceError, setBalanceError] = useState(false);
  const switching = useRef(false);

  useEffect(() => {
    // Email accounts have no browser wallet to track; skip loading the kit.
    if (!sessionAddress) return;
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;
    void getWalletAddress().then((address) => {
      if (!cancelled && address) setWalletAddress(address);
    });
    void onWalletState((address) => {
      if (!cancelled) setWalletAddress(address ?? null);
    }).then((off) => {
      if (cancelled) off();
      else unsubscribe = off;
    });
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [sessionAddress]);

  const refreshBalance = useCallback(async () => {
    if (!sessionAddress) {
      await refreshWalletXlm();
      return;
    }
    try {
      setBalance(await getAccountBalance(sessionAddress));
      setBalanceError(false);
    } catch {
      setBalanceError(true);
    }
  }, [sessionAddress, refreshWalletXlm]);

  useEffect(() => {
    // The first read is deferred a tick so no state is set synchronously
    // inside the effect; polling and focus keep it current afterwards.
    const first = setTimeout(() => void refreshBalance(), 0);
    const timer = setInterval(() => void refreshBalance(), BALANCE_POLL_MS);
    const onFocus = () => void refreshBalance();
    window.addEventListener("focus", onFocus);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [refreshBalance]);

  // Testnet Freighter accounts start empty: fund a new one with Friendbot right
  // away, once, instead of waiting for the user to find the button.
  const [autoFunding, setAutoFunding] = useState(false);
  const autoFunded = useRef<string | null>(null);
  useEffect(() => {
    if (IS_MAINNET || !sessionAddress || balance?.funded !== false || autoFunded.current === sessionAddress) return;
    autoFunded.current = sessionAddress;
    const start = setTimeout(() => {
      setAutoFunding(true);
      void fundWithFriendbot(sessionAddress)
        .then(async () => {
          await refreshBalance();
          toast.success("Your account is now on Stellar testnet and ready to anchor");
        })
        .catch(() => {
          // The funding notice and its Fund with Friendbot button remain.
        })
        .finally(() => setAutoFunding(false));
    }, 0);
    return () => clearTimeout(start);
  }, [sessionAddress, balance, refreshBalance]);

  const ensureWallet = useCallback(async () => {
    if (!sessionAddress) {
      // Email accounts sign with their passkey wallet; the relay pays.
      if (smartWallet) return smartWallet.address;
      throw new DoqtriError("NO_WALLET", "Create your passkey wallet first, from the account menu.");
    }
    let address = walletAddress ?? (await getWalletAddress());
    if (!address) address = await connectWallet();
    setWalletAddress(address);
    if (sessionAddress && address !== sessionAddress) {
      throw new DoqtriError(
        "WRONG_ACCOUNT",
        `This vault belongs to ${shortenAddress(sessionAddress)}, but your wallet is on ` +
          `${shortenAddress(address)}. Switch accounts in your wallet, or switch vaults ` +
          "from the account menu.",
      );
    }
    return address;
  }, [walletAddress, sessionAddress, smartWallet]);

  const reconnect = useCallback(async () => {
    setWalletAddress(await connectWallet());
  }, []);

  const switchVault = useCallback(async () => {
    if (!walletAddress || switching.current) return;
    switching.current = true;
    try {
      await exchangeWalletSession(walletAddress);
      router.push("/vault");
      refresh({ withPush: true });
    } finally {
      switching.current = false;
    }
  }, [walletAddress, router, refresh]);

  const signOut = useCallback(async () => {
    // This browser only: signing out here should not end the same account's
    // sessions in other browsers (the default scope is global).
    await createSupabaseBrowserClient().auth.signOut({ scope: "local" });
    router.push("/");
    refresh({ withPush: true });
  }, [router, refresh]);

  const createSmartWallet = useCallback(async () => {
    if (identity.kind !== "email") throw new Error("Wallet accounts already have a wallet.");
    const { address } = await createPasskeyWallet(identity.email);
    // A new wallet pays for its own writes. The relay starts its first top-up
    // with the deploy; watch for it to land rather than waiting on it here.
    if (USER_PAYS_FEES) setSetupStartedAt(Date.now());
    refresh();
    return address;
  }, [identity, refresh]);

  const addPasskey = useCallback(async () => {
    if (identity.kind !== "email" || !identity.smartWallet) throw new Error("Create your passkey wallet first.");
    await addWalletPasskey(identity.smartWallet, identity.email);
    refresh();
  }, [identity, refresh]);

  const removePasskey = useCallback(
    async (credentialId: string) => {
      if (identity.kind !== "email" || !identity.smartWallet) throw new Error("Create your passkey wallet first.");
      await removeWalletPasskey(identity.smartWallet, credentialId);
      refresh();
    },
    [identity, refresh],
  );

  const disconnect = useCallback(async () => {
    try {
      await disconnectWallet();
    } catch {
      // wallet may already be disconnected
    }
    await signOut();
  }, [signOut]);

  const fund = useCallback(async () => {
    if (!sessionAddress) return;
    await fundWithFriendbot(sessionAddress);
    await refreshBalance();
  }, [sessionAddress, refreshBalance]);

  const preparingWallet = autoFunding || (setupStartedAt !== null && (walletXlm === null || walletXlm < MAX_USER_FEE_STROOPS));
  const walletReady = sessionAddress
    ? balance?.funded === true
    : smartWallet !== null && (!USER_PAYS_FEES || (walletXlm !== null && walletXlm >= MAX_USER_FEE_STROOPS));

  const value = useMemo(
    () => ({
      identity,
      sessionAddress,
      walletAddress,
      mismatch: Boolean(sessionAddress && walletAddress && walletAddress !== sessionAddress),
      balance,
      balanceError,
      refreshBalance,
      ensureWallet,
      reconnect,
      switchVault,
      disconnect,
      signOut,
      createSmartWallet,
      addPasskey,
      removePasskey,
      walletXlm,
      topUp,
      fund,
      preparingWallet,
      walletReady,
    }),
    [
      identity,
      sessionAddress,
      walletAddress,
      balance,
      balanceError,
      refreshBalance,
      ensureWallet,
      reconnect,
      switchVault,
      disconnect,
      signOut,
      createSmartWallet,
      addPasskey,
      removePasskey,
      walletXlm,
      topUp,
      fund,
      preparingWallet,
      walletReady,
    ],
  );

  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

export function useWallet(): WalletContextValue {
  const ctx = useContext(WalletContext);
  if (!ctx) throw new Error("useWallet must be used inside a WalletProvider");
  return ctx;
}
