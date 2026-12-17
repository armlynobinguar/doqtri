"use client"

import * as React from "react"

import { prefersReducedMotion } from "@/hooks/use-reduced-motion"
import { cn } from "@/lib/utils"

function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      className={cn("skeleton-shimmer rounded-lg bg-glass-strong", className)}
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

/** Matches the skeleton-sweep animation in globals.css. */
const SWEEP_MS = 500

/**
 * Hands a skeleton over to what it stood for: wrap both, and say which one
 * `children` is with `loading`. When loading ends, one shimmer band crosses
 * the box, uncovering the content behind it and wiping the skeleton ahead of
 * it. Content that was never loading just shows.
 */
function SkeletonHandoff({
  loading,
  className,
  children,
}: {
  loading: boolean
  /** For the box and the content in it, where the content needs its parent's layout. */
  className?: string
  children: React.ReactNode
}) {
  const box = React.useRef<HTMLDivElement>(null)
  const [skeleton, setSkeleton] = React.useState(children)
  const [wasLoading, setWasLoading] = React.useState(loading)
  const [sweeping, setSweeping] = React.useState(false)
  if (loading && skeleton !== children) setSkeleton(children)
  if (loading !== wasLoading) {
    setWasLoading(loading)
    setSweeping(!loading && !prefersReducedMotion())
  }

  React.useLayoutEffect(() => {
    if (!sweeping) return
    // The box eases (--ease-lead, which animate() can't read) to the content's height instead of jumping there.
    const [from, to] = Array.from(box.current!.children, (layer) => `${(layer as HTMLElement).offsetHeight}px`)
    box.current!.animate({ height: [from, to] }, { duration: 200, easing: "cubic-bezier(0.23, 1, 0.32, 1)" })
    // A timer rather than animationend, which a hidden tab may never fire.
    const timer = setTimeout(() => setSweeping(false), SWEEP_MS)
    return () => clearTimeout(timer)
  }, [sweeping])

  return (
    <div
      ref={box}
      data-slot="skeleton-handoff"
      data-sweeping={sweeping || undefined}
      className={cn("relative data-sweeping:skeleton-sweep", className)}
    >
      {loading || sweeping ? (
        <div key="skeleton" aria-hidden={sweeping || undefined} inert={sweeping} className="flow-root">
          {skeleton}
        </div>
      ) : null}
      {loading ? null : (
        <div key="content" className={cn("flow-root", className)}>
          {children}
        </div>
      )}
    </div>
  )
}

export { Skeleton, SkeletonHandoff, SkeletonList }
