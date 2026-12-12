/**
 * An error or not-found message inside the vault shell (DOQ-73): the ribbon and
 * the explorer stay, so the way back is still on screen.
 */
export function VaultNotice({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <main className="flex h-full flex-col items-center justify-center gap-3 px-6 py-8 text-center">
      <h1 className="display text-3xl">{title}</h1>
      <p className="text-muted-foreground max-w-sm text-[13px] leading-relaxed">{description}</p>
      <div className="mt-2 flex flex-wrap justify-center gap-2">{children}</div>
    </main>
  );
}
