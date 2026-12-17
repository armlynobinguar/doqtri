"use client";

import { useEffect, useState } from "react";
import { MENTIONS_CHANGED, unreadMentions } from "@/lib/comments/client";

const POLL_MS = 60_000;

/**
 * How many mentions the user hasn't read (WP-1.7), for the account button:
 * asked when the vault opens, every minute and when the tab comes back to the
 * front, and after some are read. 0 when it can't be read.
 */
export function useUnreadMentions(): number {
  const [count, setCount] = useState(0);
  useEffect(() => {
    let live = true;
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      unreadMentions().then(
        (n) => live && setCount(n),
        () => {},
      );
    };
    const first = setTimeout(refresh, 0);
    const timer = setInterval(refresh, POLL_MS);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener(MENTIONS_CHANGED, refresh);
    return () => {
      live = false;
      clearTimeout(first);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener(MENTIONS_CHANGED, refresh);
    };
  }, []);
  return count;
}
