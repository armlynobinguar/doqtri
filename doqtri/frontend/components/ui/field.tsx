"use client"

import { cloneElement, useId } from "react"

import { cn } from "@/lib/utils"

type ControlProps = {
  id?: string
  "aria-describedby"?: string
  "aria-invalid"?: React.AriaAttributes["aria-invalid"]
}

/**
 * The ids and aria a field's control gets: its own id (kept if it has one),
 * the description and error it is described by, and invalid while an error shows.
 */
function fieldControlProps(
  baseId: string,
  own: ControlProps,
  { description, error }: { description: boolean; error: boolean }
) {
  const id = own.id ?? `${baseId}-control`
  const describedBy = [own["aria-describedby"], description && `${baseId}-description`, error && `${baseId}-error`]
    .filter(Boolean)
    .join(" ")
  return {
    id,
    "aria-describedby": describedBy || undefined,
    "aria-invalid": error ? true : own["aria-invalid"],
  }
}

/** A label, one control, an optional line of help and an error, wired together for assistive tech. */
function Field({
  label,
  description,
  error,
  children,
  className,
}: {
  label: React.ReactNode
  description?: React.ReactNode
  error?: React.ReactNode
  children: React.ReactElement<ControlProps>
  className?: string
}) {
  const baseId = useId()
  const control = fieldControlProps(baseId, children.props, { description: !!description, error: !!error })
  return (
    <div data-slot="field" className={cn("grid gap-1.5", className)}>
      <label htmlFor={control.id} className="text-base font-medium text-foreground">
        {label}
      </label>
      {cloneElement(children, control)}
      {description ? (
        <p id={`${baseId}-description`} className="text-sm text-muted-foreground">
          {description}
        </p>
      ) : null}
      {error ? (
        <p id={`${baseId}-error`} className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  )
}

export { Field, fieldControlProps }
