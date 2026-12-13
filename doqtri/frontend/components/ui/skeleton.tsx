import { cn } from "@/lib/utils"

function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      className={cn("animate-pulse rounded-lg bg-glass-strong", className)}
      {...props}
    />
  )
}

/** A list that is still loading: placeholder rows, announced once as loading. */
function SkeletonList({
  rows = 3,
  label = "Loading",
  rowClassName,
  className,
  ...props
}: React.ComponentProps<"div"> & {
  rows?: number
  /** Read to screen readers in place of the rows. */
  label?: string
  rowClassName?: string
}) {
  return (
    <div role="status" data-slot="skeleton-list" className={cn("grid gap-2", className)} {...props}>
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className={cn("h-12 rounded-xl", rowClassName)} />
      ))}
    </div>
  )
}

export { Skeleton, SkeletonList }
