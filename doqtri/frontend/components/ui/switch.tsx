"use client"

import { Switch as SwitchPrimitive } from "@base-ui/react/switch"

import { cn } from "@/lib/utils"

/** An on/off switch: clearer than a checkbox for a setting that applies at once. */
function Switch({ className, ...props }: SwitchPrimitive.Root.Props) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn(
        // The ::after pad gives the 20 px track a 40 px touch target without moving layout.
        "relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border border-glass-lo bg-glass transition-colors outline-none after:absolute after:-inset-x-1 after:-inset-y-2.5 focus-visible:focus-ring data-checked:border-transparent data-checked:bg-primary data-disabled:cursor-not-allowed data-disabled:opacity-50",
        className
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        // Each edge moves on its own clock, the front one first, so the knob stretches and lands round.
        className="absolute inset-y-0.5 right-[17px] left-[3px] rounded-full bg-background shadow [transition:left_140ms_var(--ease-in-out),right_240ms_var(--ease-in-out)] data-checked:right-[2px] data-checked:left-[18px] data-checked:[transition:left_240ms_var(--ease-in-out),right_140ms_var(--ease-in-out)]"
      />
    </SwitchPrimitive.Root>
  )
}

export { Switch }
