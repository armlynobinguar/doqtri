import type { ReactNode } from "react";

/** The bar that opens each section of a note's right panel. */
export function PanelSectionHeader({
  icon,
  title,
  action,
}: {
  icon: ReactNode;
  title: ReactNode;
  /** Right of the title: the section's status, or a button such as GitHub's Check. */
  action?: ReactNode;
}) {
  return (
    <header className="bg-glass-strong border-border flex min-h-9 shrink-0 items-center justify-between gap-2 border-y px-3 py-1">
      <h2 className="text-foreground flex min-w-0 items-center gap-2 text-sm font-medium max-lg:text-base [&>svg]:text-muted-foreground [&>svg]:size-3.5 [&>svg]:shrink-0">
        {icon}
        {title}
      </h2>
      {action ?? null}
    </header>
  );
}

/** One section of a note's right panel: its bar, then its content. */
export function PanelSection({
  icon,
  title,
  action,
  children,
  testId,
}: {
  icon: ReactNode;
  title: string;
  action?: ReactNode;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <section data-testid={testId}>
      <PanelSectionHeader icon={icon} title={title} action={action} />
      <div className="grid grid-cols-1 gap-3 px-3 pt-3 pb-5">{children}</div>
    </section>
  );
}
