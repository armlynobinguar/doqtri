"use client";

import { useSyncExternalStore } from "react";
import { isMacPlatform, shortcutLabel, type Shortcut } from "@/lib/editor-shortcuts";

const noSubscribe = () => () => {};

/** A shortcut as this device writes it, `⌘K` or `Ctrl+K`; undefined until hydrated, since the server can't know. */
export function useShortcutLabel(shortcut: Shortcut): string | undefined {
  return useSyncExternalStore(
    noSubscribe,
    () => shortcutLabel(shortcut, isMacPlatform(navigator.platform || navigator.userAgent)),
    () => undefined,
  );
}
