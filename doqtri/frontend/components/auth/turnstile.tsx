"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { RotateCwIcon } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * Cloudflare Turnstile, the CAPTCHA Supabase Auth checks on email sign-up,
 * password sign-in, reset, and resend once "Enable CAPTCHA protection" is on.
 *
 * Without NEXT_PUBLIC_TURNSTILE_SITE_KEY nothing renders and no token is sent,
 * which only works while CAPTCHA protection is off in Supabase (local dev).
 *
 * If the script is blocked or the widget errors, the form's submit stays
 * disabled (no token), so this says why and offers a Retry (DOQ-75).
 */
export const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() || "";

const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
/** A request that hangs never fires onerror, so give up on it after this. */
const SCRIPT_TIMEOUT_MS = 10_000;

type TurnstileApi = {
  render: (el: HTMLElement, options: Record<string, unknown>) => string;
  reset: (id: string) => void;
  remove: (id: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let scriptLoading: Promise<TurnstileApi> | null = null;

function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  scriptLoading ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT_SRC;
    script.async = true;
    const fail = () => {
      clearTimeout(timer);
      // Forget the failed attempt so Retry loads the script again.
      scriptLoading = null;
      script.remove();
      reject(new Error("Turnstile failed to load"));
    };
    const timer = setTimeout(fail, SCRIPT_TIMEOUT_MS);
    script.onload = () => {
      clearTimeout(timer);
      if (window.turnstile) resolve(window.turnstile);
      else fail();
    };
    script.onerror = fail;
    document.head.appendChild(script);
  });
  return scriptLoading;
}

export type TurnstileHandle = {
  /** Tokens are single-use: call after every request that consumed one. */
  reset: () => void;
};

export const Turnstile = forwardRef<TurnstileHandle, { onToken: (token: string | null) => void }>(
  function Turnstile({ onToken }, ref) {
    const container = useRef<HTMLDivElement>(null);
    const widget = useRef<string | null>(null);
    const onTokenRef = useRef(onToken);
    const status = useRef<HTMLDivElement>(null);
    const [failed, setFailed] = useState(false);
    // Bumped by Retry to tear the widget down and load it again.
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
      onTokenRef.current = onToken;
    }, [onToken]);

    useImperativeHandle(ref, () => ({
      reset() {
        onTokenRef.current(null);
        if (widget.current && window.turnstile) window.turnstile.reset(widget.current);
      },
    }));

    useEffect(() => {
      if (!TURNSTILE_SITE_KEY) return;
      let cancelled = false;
      const fail = () => {
        if (cancelled) return;
        setFailed(true);
        onTokenRef.current(null);
      };
      loadTurnstile()
        .then((api) => {
          if (cancelled || !container.current) return;
          widget.current = api.render(container.current, {
            sitekey: TURNSTILE_SITE_KEY,
            theme: "dark",
            size: "flexible",
            callback: (token: string) => {
              setFailed(false);
              onTokenRef.current(token);
            },
            "expired-callback": () => onTokenRef.current(null),
            "error-callback": fail,
            "timeout-callback": fail,
            "unsupported-callback": fail,
          });
        })
        .catch(fail);
      return () => {
        cancelled = true;
        if (widget.current && window.turnstile) window.turnstile.remove(widget.current);
        widget.current = null;
      };
    }, [attempt]);

    function retry() {
      // Retry unmounts itself, so keep focus on the status line, which stays.
      status.current?.focus();
      setFailed(false);
      setAttempt((n) => n + 1);
    }

    if (!TURNSTILE_SITE_KEY) return null;
    return (
      <>
        <div ref={container} data-testid="turnstile" className={failed ? "w-full" : "min-h-[65px] w-full"} />
        {/* Always mounted, so screen readers hear each failure and focus has a place to land. */}
        <div
          ref={status}
          role="alert"
          tabIndex={-1}
          data-testid="turnstile-status"
          className={failed ? "flex items-center justify-between gap-3 outline-none" : "sr-only"}
        >
          {failed ? (
            <>
              <p className="text-destructive text-[12px]">
                Security check didn&apos;t load. Turn off blockers for this site or retry.
              </p>
              <Button type="button" variant="outline" size="sm" onClick={retry}>
                <RotateCwIcon strokeWidth={1.5} />
                Retry
              </Button>
            </>
          ) : null}
        </div>
      </>
    );
  },
);
