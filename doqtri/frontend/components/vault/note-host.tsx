"use client";

import { Component, useEffect, useRef, type ReactNode } from "react";
import { DocWorkspace } from "@/components/vault/doc-workspace";
import { useNoteStore } from "@/components/vault/note-store";
import { VaultErrorNotice } from "@/components/vault/vault-error-notice";
import { notePathId } from "@/lib/note-store";
import { noteTabTitle } from "@/lib/title";

/**
 * The open note's editor, in the vault shell's main pane (DOQ-43); see
 * note-store.tsx for why it lives here and not in the note page. Mounted
 * with `key` per note, so the edit lock and the saver start over for each
 * note exactly as when the page remounted it.
 */
export function NoteHost() {
  const store = useNoteStore();
  // A client switch pushes the URL without new metadata, so the tab follows the note here.
  const title = store?.shown?.title;
  const tab = useRef<{ note: string; page: string } | null>(null);
  useEffect(() => {
    if (title !== undefined) {
      const note = noteTabTitle(title);
      tab.current = { note, page: tab.current?.page ?? document.title };
      document.title = note;
      return;
    }
    if (!tab.current || notePathId(window.location.pathname)) return;
    // Back on the page a new note was opened over (DOQ-95): Next never left
    // it, so it does not set its title again.
    if (document.title === tab.current.note) document.title = tab.current.page;
    tab.current = null;
  }, [title]);
  // The editor's own chunk, loaded before a new note needs it.
  useEffect(() => {
    void import("@/components/vault/live-editor/markdown-editor").catch(() => {});
  }, []);
  if (!store?.shown) return null;
  const { shown, docs, unsaved, creations, recheck, leave } = store;
  return (
    <NoteErrorBoundary key={shown.id}>
      {/* The page's one heading; the visible title is an input in the title bar. */}
      <h1 className="sr-only">{shown.title}</h1>
      <DocWorkspace
        key={shown.id}
        docs={docs}
        active={shown}
        unsaved={unsaved.get(shown.id)}
        recheck={recheck}
        creation={creations.get(shown.id)}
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
