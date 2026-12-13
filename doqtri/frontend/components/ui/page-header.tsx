import { cn } from "@/lib/utils"

/** A page's title block: the one h1 style, an optional icon, a line under it. */
function PageHeader({
  title,
  icon,
  aside,
  description,
  children,
  className,
}: {
  title: React.ReactNode
  icon?: React.ReactNode
  /** Sits on the title's line, after it (a version tag, a status). */
  aside?: React.ReactNode
  description?: React.ReactNode
  children?: React.ReactNode
  className?: string
}) {
  const heading = (
    <h1 className={cn("display text-3xl", icon && "flex items-center gap-2 [&_svg]:size-6 [&_svg]:shrink-0")}>
      {icon}
      {title}
    </h1>
  )
  return (
    <header data-slot="page-header" className={cn("grid gap-2", className)}>
      {aside ? (
        <div className="flex flex-wrap items-baseline gap-3">
          {heading}
          {aside}
        </div>
      ) : (
        heading
      )}
      {description ? <p className="text-md text-muted-foreground">{description}</p> : null}
      {children}
    </header>
  )
}

export { PageHeader }
