"use client";

import { useState, useSyncExternalStore } from "react";
import { CheckIcon, CopyIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { badgeUrl, EMBED_SIZE, embedUrl, shareSnippets, type EmbedTheme, type Snippets } from "@/lib/audit/embed";

/*
 * Share / Embed (WP-4.8, DOQ-72): copyable snippets for a document's badge
 * and proof card, with a live preview of both. On the public audit page and
 * in the vault's ship panel. Everything it links to is public already: the
 * badge and card show what the audit page shows, no more.
 */

const ROWS: { key: keyof Snippets; label: string; hint: string }[] = [
  { key: "markdown", label: "Markdown", hint: "A README badge that links to the audit page" },
  { key: "iframe", label: "HTML card", hint: "The card in an iframe, for a site or blog" },
  { key: "badge", label: "HTML badge", hint: "The badge as an image link" },
  { key: "link", label: "Link", hint: "Paste into Notion's /embed, or anywhere that embeds a URL" },
];

const noSubscribe = () => () => {};

/** This page's own origin once in the browser, so a preview deployment shares its own URLs. */
function useOrigin(fallback: string): string {
  return useSyncExternalStore(noSubscribe, () => window.location.origin, () => fallback);
}

export function ShareEmbed({
  docId,
  origin: fallbackOrigin,
  compact = false,
}: {
  docId: string;
  /** The site's public origin, used until the browser's is known. */
  origin: string;
  /** Narrow layout for the ship panel: a smaller preview. */
  compact?: boolean;
}) {
  const origin = useOrigin(fallbackOrigin);
  const [theme, setTheme] = useState<EmbedTheme>("dark");
  const [copied, setCopied] = useState<keyof Snippets | null>(null);
  const snippets = shareSnippets(origin, docId, theme);

  async function copy(key: keyof Snippets) {
    try {
      await navigator.clipboard.writeText(snippets[key]);
      setCopied(key);
      toast.success("Copied");
      setTimeout(() => setCopied((current) => (current === key ? null : current)), 1500);
    } catch {
      toast.error("Could not copy. Select the text and copy it instead.");
    }
  }

  return (
    <div className="grid gap-4 text-[13px]" data-testid="share-embed">
      <div className="grid gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="eyebrow text-[10px]">Preview</span>
          <div className="flex gap-1" role="group" aria-label="Card theme">
            {(["dark", "light"] as const).map((t) => (
              <Button
                key={t}
                type="button"
                size="sm"
                variant={theme === t ? "secondary" : "ghost"}
                className="h-7 px-2.5 text-[12px] capitalize"
                aria-pressed={theme === t}
                onClick={() => setTheme(t)}
              >
                {t}
              </Button>
            ))}
          </div>
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element -- the badge is an SVG from our own API, shown as it will be in a README */}
        <img src={badgeUrl(origin, docId)} alt="Verified on Stellar badge" className="h-5 w-auto self-start" />
        <iframe
          key={theme}
          src={embedUrl(origin, docId, theme)}
          title="Doqtri proof card preview"
          loading="lazy"
          className="w-full rounded-2xl border-0"
          style={{ maxWidth: EMBED_SIZE.width, height: compact ? EMBED_SIZE.height - 10 : EMBED_SIZE.height }}
        />
      </div>
      <ul className="grid gap-3">
        {ROWS.map((row) => (
          <li key={row.key} className="grid gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <span>
                <span className="font-semibold">{row.label}</span>
                <span className="text-muted-foreground block text-[11px]">{row.hint}</span>
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 shrink-0 px-2 text-[11px]"
                data-testid={`copy-${row.key}`}
                onClick={() => void copy(row.key)}
              >
                {copied === row.key ? <CheckIcon /> : <CopyIcon />}
                {copied === row.key ? "Copied" : "Copy"}
              </Button>
            </div>
            <textarea
              readOnly
              value={snippets[row.key]}
              rows={row.key === "iframe" ? 3 : 2}
              aria-label={`${row.label} snippet`}
              onFocus={(e) => e.currentTarget.select()}
              className="text-muted-foreground w-full resize-none rounded-xl border border-[var(--glass-lo)] bg-[var(--glass)] px-3 py-2 font-mono text-[11px] break-all"
            />
          </li>
        ))}
      </ul>
    </div>
  );
}
