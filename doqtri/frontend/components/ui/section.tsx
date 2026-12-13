import { cn } from "@/lib/utils"

/** A titled glass card that groups related rows on a settings-style page. */
function Section({
  title,
  icon: Icon,
  aside,
  children,
  className,
  ...props
}: Omit<React.ComponentProps<"section">, "title"> & {
  title: React.ReactNode
  icon?: React.ComponentType<{ className?: string; strokeWidth?: number }>
  /** Sits at the end of the title's line. */
  aside?: React.ReactNode
}) {
  return (
    <section data-slot="section" className={cn("glass grid gap-3 rounded-2xl px-4 py-4 sm:px-5", className)} {...props}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-lg font-medium">
          {Icon ? <Icon className="size-4 text-muted-foreground" strokeWidth={1.5} /> : null}
          {title}
        </h2>
        {aside}
      </div>
      <div className="grid gap-2.5">{children}</div>
    </section>
  )
}

export { Section }
