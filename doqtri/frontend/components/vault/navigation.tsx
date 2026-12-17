"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { DoqtriLoader } from "@/components/brand/doqtri-loader";

/*
 * `loading.tsx` only shows when Next.js decides a route needs it: a revisited
 * or partly prefetched route skips it and leaves the old page frozen until the
 * new one arrives. Every vault navigation instead runs in a transition, and
 * the loader covers the main pane for as long as that transition is pending.
 */

// Long enough for the ring to visibly leave its first node, so a fast
// navigation reads as feedback rather than a flicker.
const MIN_VISIBLE_MS = 450;

/** `replace` takes the current history entry's place, for a URL that must not be gone back to. */
type Navigate = (href: string, options?: { replace?: boolean }) => void;

const NavigateContext = createContext<Navigate | null>(null);
const PendingContext = createContext(false);

/**
 * Whether a vault navigation is under way, for code that must not start a
 * router.refresh() meanwhile: Next runs a refresh dispatched during a push
 * in the same batch, so the page would not change until the refresh came
 * back. `navigating` is the rendered state, to react to it ending;
 * `isNavigating` is exact from the moment navigate() is called. `started` and
 * `startedNow` count the navigations begun, the same two ways.
 */
type NavigationStatus = {
  navigating: boolean;
  isNavigating: () => boolean;
  started: number;
  startedNow: () => number;
};

const StatusContext = createContext<NavigationStatus>({
  navigating: false,
  isNavigating: () => false,
  started: 0,
  startedNow: () => 0,
});

export function NavigationProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  // Keeps the loader up for MIN_VISIBLE_MS even when the transition settles
  // sooner, e.g. a route the router already has cached.
  const [holding, setHolding] = useState(false);
  const startedAt = useRef(0);
  const navigatingNow = useRef(false);
  // Navigations started: the ref counts at once, the state with the render.
  const startedRef = useRef(0);
  const [started, setStarted] = useState(0);

  const navigate = useCallback<Navigate>(
    (href, options) => {
      startedAt.current = Date.now();
      navigatingNow.current = true;
      startedRef.current += 1;
      setStarted((count) => count + 1);
      setHolding(true);
      startTransition(() => (options?.replace ? router.replace(href) : router.push(href)));
    },
    [router],
  );

  // The navigation is done once this provider renders without the
  // transition pending and no navigate() has run since that render. A layout
  // effect, because those all run before any passive effect: code below that
  // reacts to `navigating` going false in an effect must see it cleared.
  useLayoutEffect(() => {
    if (!isPending && startedRef.current === started) navigatingNow.current = false;
  }, [isPending, started]);
  const isNavigating = useCallback(() => navigatingNow.current, []);
  const startedNow = useCallback(() => startedRef.current, []);
  const status = useMemo(
    () => ({ navigating: isPending, isNavigating, started, startedNow }),
    [isPending, isNavigating, started, startedNow],
  );

  useEffect(() => {
    if (!holding || isPending) return;
    const remaining = MIN_VISIBLE_MS - (Date.now() - startedAt.current);
    const id = setTimeout(() => setHolding(false), Math.max(0, remaining));
    return () => clearTimeout(id);
  }, [holding, isPending]);

  return (
    <NavigateContext.Provider value={navigate}>
      <StatusContext.Provider value={status}>
        <PendingContext.Provider value={isPending || holding}>{children}</PendingContext.Provider>
      </StatusContext.Provider>
    </NavigateContext.Provider>
  );
}

/** Whether a vault navigation is under way; see NavigationStatus. */
export function useNavigationStatus(): NavigationStatus {
  return useContext(StatusContext);
}

/** Push a vault route with the loader up until the new page commits. */
export function useNavigate(): Navigate {
  const navigate = useContext(NavigateContext);
  const router = useRouter();
  // Outside the vault there is no pane to cover; fall back to a plain push.
  return navigate ?? ((href) => router.push(href));
}

/**
 * A `Link` whose client-side navigations go through `useNavigate`. Prefetch,
 * the real `href` and modifier-clicks (new tab, etc.) behave as normal.
 */
export function NavLink({
  href,
  onNavigate,
  ...props
}: Omit<React.ComponentProps<typeof Link>, "href"> & { href: string }) {
  const navigate = useNavigate();
  return (
    <Link
      {...props}
      href={href}
      onNavigate={(event) => {
        onNavigate?.(event);
        event.preventDefault();
        navigate(href);
      }}
    />
  );
}

/** Covers its parent while a navigation is pending. Parent must be `relative`. */
export function NavigationOverlay() {
  if (!useContext(PendingContext)) return null;
  return (
    <div className="bg-background absolute inset-0 z-20 flex items-center justify-center">
      <DoqtriLoader className="w-20" />
    </div>
  );
}
