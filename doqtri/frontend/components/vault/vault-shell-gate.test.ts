import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

/*
 * The referral dashboard's switch on its way through the real vault shell to the
 * real ribbon and top bar (WP-4.6, DOQ-24). referrals-gate.test.ts checks the
 * layout hands the shell the answer; this checks what the shell does with it, so
 * hardcoding it anywhere inside fails here. Only the shell's other panes are
 * stubbed, and they have nothing to do with the switch.
 */

const nav = vi.hoisted(() => ({ pathname: "/vault/referrals" }));

vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  useSelectedLayoutSegments: () => nav.pathname.split("/").slice(2),
}));

const nothing = () => null;
const passThrough = ({ children }: { children?: ReactNode }) => children;

vi.mock("@/components/ui/resizable", () => ({
  ResizablePanelGroup: passThrough,
  ResizablePanel: passThrough,
  ResizableHandle: nothing,
}));
vi.mock("@/components/ui/sheet", () => ({ Sheet: nothing, SheetContent: nothing, SheetTitle: nothing }));
vi.mock("@/components/vault/account-menu", () => ({ AccountMenu: nothing }));
vi.mock("@/components/vault/file-explorer", () => ({ FileExplorer: nothing }));
vi.mock("@/components/vault/note-host", () => ({ NoteHost: nothing }));
vi.mock("@/components/vault/status-bar", () => ({ StatusBar: nothing }));
vi.mock("@/components/vault/quick-switcher", () => ({ QuickSwitcher: nothing }));
vi.mock("@/components/vault/upload-dialog", () => ({ UploadDialog: nothing }));
vi.mock("@/components/vault/delete-note-dialog", () => ({ DeleteNoteDialog: nothing }));
vi.mock("@/components/vault/rename-note-dialog", () => ({ RenameNoteDialog: nothing }));
vi.mock("@/components/vault/settings-dialog", () => ({ SettingsDialog: nothing }));
vi.mock("@/components/vault/wallet-provider", () => ({ WalletProvider: passThrough }));
vi.mock("@/components/vault/wallet-setup-dialog", () => ({ WalletSetupDialog: nothing }));
vi.mock("@/components/vault/workspace-switcher", () => ({ WorkspaceSwitcher: nothing }));

const { VaultShell } = await import("@/components/vault/vault-shell");
const { TooltipProvider } = await import("@/components/ui/tooltip");

const workspace = { id: "w", name: "Acme team", personal: false, role: "owner", mine: true } as const;

function shell(referralsLive: boolean, pathname = "/vault/referrals") {
  nav.pathname = pathname;
  return renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(
        VaultShell,
        {
          notes: [],
          failedImports: [],
          identity: { kind: "email", email: "me@example.com", smartWallet: null },
          isAdmin: false,
          referralsLive,
          workspace,
          workspaces: [workspace],
        } as unknown as Parameters<typeof VaultShell>[0],
        null,
      ),
    ),
  );
}

// The phone top bar's title: a plain line, not a heading (DOQ-78).
const topBarTitle = (html: string) => /<header[^>]*>[\s\S]*?<p[^>]*>([^<]*)<\/p>/.exec(html)?.[1];

/** Whether the ribbon button with this label shows as the current one. */
const ribbonActive = (html: string, label: string) =>
  new RegExp(`<button[^>]*aria-label="${label}"[^>]*>`).exec(html)![0].includes(" data-active=");

describe("while off", () => {
  it("the ribbon has no Referrals item, on any route", () => {
    expect(shell(false)).not.toContain('aria-label="Referrals"');
    expect(shell(false, "/vault")).not.toContain('aria-label="Referrals"');
  });

  it("/vault/referrals is any unknown path: no Referrals title on a phone", () => {
    expect(topBarTitle(shell(false))).toBe("Acme team");
  });
});

describe("once on", () => {
  it("the ribbon has its item, on every route", () => {
    expect(shell(true)).toContain('aria-label="Referrals"');
    expect(shell(true, "/vault")).toContain('aria-label="Referrals"');
  });

  it("on the page, the phone's title says so and the ribbon marks it", () => {
    const html = shell(true);
    expect(topBarTitle(html)).toBe("Referrals");
    expect(ribbonActive(html, "Referrals")).toBe(true);
    expect(ribbonActive(html, "Graph view")).toBe(false);
  });

  it("elsewhere, it doesn't", () => {
    const html = shell(true, "/vault/graph");
    expect(topBarTitle(html)).toBe("Graph view");
    expect(ribbonActive(html, "Referrals")).toBe(false);
    expect(ribbonActive(html, "Graph view")).toBe(true);
  });
});

describe("landmarks (DOQ-78)", () => {
  it("one main to skip to, the skip link first, and no heading in the top bar", () => {
    const html = shell(true, "/vault/graph");
    expect(html.match(/<main\b/g)).toHaveLength(1);
    expect(html).toContain('<main id="main" tabindex="-1"');
    expect(/<(a|button)\b[^>]*>([^<]*)/.exec(html)?.[2]).toBe("Skip to content");
    expect(html).not.toContain("<h1");
  });
});
