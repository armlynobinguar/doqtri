"use client"

import { cn } from "@/lib/utils"

type FilterChip<T extends string> = {
  value: T
  label: React.ReactNode
  testId?: string
}

/**
 * A row of single-choice filters over one list. Toggle buttons in a labelled
 * group, not tabs: the list stays the same view, only narrower.
 */
function FilterChips<T extends string>({
  label,
  value,
  options,
  onValueChange,
  className,
}: {
  label: string
  value: T
  options: readonly FilterChip<T>[]
  onValueChange: (value: T) => void
  className?: string
}) {
  return (
    <div role="group" aria-label={label} data-slot="filter-chips" className={cn("flex flex-wrap gap-1.5", className)}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          data-testid={option.testId}
          onClick={() => onValueChange(option.value)}
          className="inline-flex items-center gap-1.5 rounded-full border border-glass-lo px-3 py-1 text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:focus-ring aria-pressed:border-glass-hi aria-pressed:bg-glass-strong aria-pressed:text-foreground aria-pressed:shadow-[inset_0_1px_0_0_var(--glass-hi)] [&_svg]:size-3.5 [&_svg]:shrink-0"
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

export { FilterChips }
export type { FilterChip }
