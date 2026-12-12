"use client";

import { Component, type ReactNode } from "react";
import { DocWorkspace } from "@/components/vault/doc-workspace";
import { useNoteStore } from "@/components/vault/note-store";
import { VaultErrorNotice } from "@/components/vault/vault-error-notice";

/**
 * The open note's editor, in the vault shell's main pane (DOQ-43); see
 * note-store.tsx for why it lives here and not in the note page. Mounted
 * with `key` per note, so the edit lock and the saver start over for each
 * note exactly as when the page remounted it.
 */
export function NoteHost() {
  const store = useNoteStore();
  if (!store?.shown) return null;
  const { shown, docs, unsaved, recheck, leave } = store;
  return (
    <NoteErrorBoundary key={shown.id}>
      <DocWorkspace
        key={shown.id}
        docs={docs}
        active={shown}
        unsaved={unsaved.get(shown.id)}
        recheck={recheck}
        onLeave={(copy, outlivesPage) => leave(shown.id, copy, outlivesPage)}
      />
    </NoteErrorBoundary>
  );
}

/**
 * The editor sits in the vault layout, outside app/vault/error.tsx, so its
 * crash is caught here and shown as that page is. Try again remounts it.
 */
class NoteErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error(error);
  }

  render() {
    if (this.state.failed) return <VaultErrorNotice onRetry={() => this.setState({ failed: false })} />;
    return this.props.children;
  }
}
