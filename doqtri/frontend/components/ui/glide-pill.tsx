"use client"

import * as React from "react"

import { cn } from "@/lib/utils"

const LEAD = "160ms var(--ease-lead)"
const TRAIL = "280ms var(--ease-trail)"
/** The back edge keeps closer on a long trip, or the pill would fill the whole ribbon on its way to the foot. */
const LONG_TRAIL = "220ms var(--ease-lead)"
const LONG_TRIP = 500

/**
 * The active item's background, gliding from one item to the next: the front
 * edge moves first and the back edge catches up. Put it first in a `relative`
 * track of `relative` buttons, with `data-active` on the active one (Base UI's
 * tabs already set it).
 *
 * The track gets `data-glide` once the pill is on an item. Before that (the
 * server's HTML), items draw the same look themselves with `unglided:`.
 */
function GlidePill({ className }: { className?: string }) {
  const ref = React.useRef<HTMLSpanElement>(null)

  React.useLayoutEffect(() => {
    const pill = ref.current
    const track = pill?.parentElement
    if (!pill || !track) return
    let placedOn: Element | null = null
    let placedAt = ""

    const place = () => {
      const item = track.querySelector("[data-active]")
      const to = item?.getBoundingClientRect()
      if (!item || !to?.width) {
        placedOn = null
        delete track.dataset.glide
        return
      }
      const box = track.getBoundingClientRect()
      const borderRight = track.offsetWidth - track.clientWidth - track.clientLeft
      const borderBottom = track.offsetHeight - track.clientHeight - track.clientTop
      const inset = [
        to.top - box.top - track.clientTop,
        box.right - to.right - borderRight,
        box.bottom - to.bottom - borderBottom,
        to.left - box.left - track.clientLeft,
      ]
        .map((edge) => `${edge}px`)
        .join(" ")
      if (item === placedOn && inset === placedAt) return

      if (placedOn && placedOn !== item) {
        // Measured from where the pill is now, so a click mid-glide turns it around.
        const from = pill.getBoundingClientRect()
        const [dx, dy] = [to.left - from.left, to.top - from.top]
        const trail = Math.hypot(dx, dy) > LONG_TRIP ? LONG_TRAIL : TRAIL
        const [left, right] = dx > 0 ? [trail, LEAD] : [LEAD, trail]
        const [top, bottom] = dy > 0 ? [trail, LEAD] : [LEAD, trail]
        pill.style.transition = `left ${left}, right ${right}, top ${top}, bottom ${bottom}`
      } else {
        // First placement, or the layout moved under it: no glide.
        pill.style.transition = "none"
      }
      pill.style.inset = inset
      placedOn = item
      placedAt = inset
      track.dataset.glide = ""
    }

    // Resizes, late fonts and new labels all change a button's or the track's size.
    const sizes = new ResizeObserver(place)
    const watch = () => {
      sizes.observe(track)
      track.querySelectorAll("button").forEach((button) => sizes.observe(button))
    }
    const items = new MutationObserver((changes) => {
      if (changes.some((change) => change.type === "childList")) watch()
      place()
    })
    items.observe(track, { subtree: true, childList: true, attributeFilter: ["data-active"] })
    watch()
    place()
    return () => {
      items.disconnect()
      sizes.disconnect()
      delete track.dataset.glide
    }
  }, [])

  return (
    <span
      ref={ref}
      aria-hidden
      data-slot="glide-pill"
      className={cn("pointer-events-none absolute hidden in-data-glide:block", className)}
    />
  )
}

export { GlidePill }
