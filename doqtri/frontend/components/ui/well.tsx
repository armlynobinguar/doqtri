import { cn } from "@/lib/utils"

/** An inset track: the sunken surface segmented controls and wells sit in. */
function Well({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="well" className={cn("rounded-xl border border-glass-lo bg-well", className)} {...props} />
}

export { Well }
