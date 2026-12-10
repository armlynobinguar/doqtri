/**
 * The ops dashboard's vocabulary (DOQ-14, WP-4.3). Every check answers one
 * OpsResult; the dashboard lists them worst first, per section.
 *
 *   ok       within its threshold
 *   warn     needs a look soon
 *   crit     broken now, or about to run out
 *   off      not used by this deployment (unset key, feature off, other network)
 *   unknown  the check failed or did not answer in time
 */

export type OpsStatus = "ok" | "warn" | "crit" | "off" | "unknown";

export type OpsSection = "spendable" | "statuses" | "health";

export type OpsResult = {
  status: OpsStatus;
  /** The reading, formatted for display ("1,240 XLM", "3 pending"). */
  value: string;
  /** What ok means, in words ("warn < 2,000 · crit < 1,000"). */
  threshold?: string;
  /** One line of context. Never a secret, a keyed URL or user data. */
  detail?: string;
};

export type OpsCheck = OpsResult & { id: string; section: OpsSection; label: string };

export type OpsCheckDef = {
  id: string;
  section: OpsSection;
  label: string;
  run: () => Promise<OpsResult>;
};

/** One relay channel account on this network (relay_channels), for the per-channel table. */
export type OpsChannel = {
  idx: number;
  publicKey: string;
  /** Its stellar.expert account page. */
  explorerUrl: string;
  /** Spendable XLM, or null when the account does not exist or its balance could not be read. */
  xlm: number | null;
  status: OpsStatus;
  /** When its current lease runs out, or null when it is free. */
  leasedUntil: string | null;
};

export type OpsChannels =
  | { ok: true; poolOn: boolean; limits: { warn: number; crit: number }; rows: OpsChannel[] }
  | { ok: false; error: string };

/** One storage keeper run, for the recent-runs table (DOQ-77). */
export type OpsKeeperRun = {
  id: string;
  finishedAt: string;
  trigger: string;
  command: string;
  dryRun: boolean;
  status: "ok" | "alert" | "archived" | "failed";
  inspected: number;
  extended: number;
  planned: number;
  alertCount: number;
  /** Fewest days left on any watched entry after the run. */
  minDaysLeftAfter: number | null;
  feeXlm: number;
  /** The workflow run, on GitHub. */
  runUrl: string | null;
};

export type OpsKeeper = { ok: true; runs: OpsKeeperRun[] } | { ok: false; error: string };

export type OpsReport = {
  generatedAt: string;
  /** VERCEL_ENV (production, preview) or NODE_ENV locally. */
  environment: string;
  network: string;
  /** The deployed commit, first 8 characters, when Vercel says. */
  commit: string | null;
  checks: OpsCheck[];
  channels: OpsChannels;
  keeper: OpsKeeper;
};
