import { cn } from "@/lib/utils"

/** What a page or list shows when it has nothing: an icon, a title, a line, one action. */
function EmptyState({
  icon,
  title,
  line,
  action,
  titleAs: Title = "h2",
  children,
  className,
  ...props
}: Omit<React.ComponentProps<"section">, "title"> & {
  icon?: React.ReactNode
  title: React.ReactNode
  line?: React.ReactNode
  action?: React.ReactNode
  /** The title's heading level; h1 when the empty state is the whole page. */
  titleAs?: "h1" | "h2" | "h3"
}) {
  return (
    <section
      data-slot="empty-state"
      className={cn("glass grid justify-items-start gap-2 rounded-2xl px-6 py-7", className)}
      {...props}
    >
      {icon ? (
        <span className="text-muted-foreground [&_svg]:size-5" aria-hidden>
          {icon}
        </span>
      ) : null}
      <Title className="display text-2xl">{title}</Title>
      {line ? <p className="text-md text-muted-foreground">{line}</p> : null}
      {children}
      {action ? <div className="mt-2">{action}</div> : null}
    </section>
  )
}

export { EmptyState }
