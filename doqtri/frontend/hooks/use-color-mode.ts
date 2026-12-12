"use client";

import { useSyncExternalStore } from "react";

/** Profile → Settings puts `dark` or `light` on <html>. */
function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => observer.disconnect();
}

/** The theme on <html>; null on the server and while hydrating, when it cannot be read. */
export function useColorMode(): "dark" | "light" | null {
  return useSyncExternalStore(
    subscribe,
    () => (document.documentElement.classList.contains("light") ? "light" : "dark"),
    () => null,
  );
}
