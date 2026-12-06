import { StatusTag } from "@/components/ui/status-tag";
import { progressLabel, type SignoffProgress } from "@/lib/signoff/progress";

/*
 * One version's review sign-off as a tag (WP-4.8, DOQ-75): "waiting for
 * sign-off (1/2)" or "signed off (2/2)", read from the chain. Nothing when
 * the note has no reviewers.
 */
export function SignoffStatus({ progress, className }: { progress: SignoffProgress | null; className?: string }) {
  const label = progress ? progressLabel(progress) : null;
  if (!progress || !label) return null;
  return (
    <StatusTag
      tone={progress.state === "signed-off" ? "verified" : "warning"}
      className={className}
      title={`v${progress.version}: ${progress.signed} of ${progress.total} reviewers on DoqtriSignoff have signed it`}
      data-testid="signoff-status"
    >
      v{progress.version} {label}
    </StatusTag>
  );
}
