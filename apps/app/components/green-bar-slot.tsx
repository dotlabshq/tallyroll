'use client'

// The slot at the right of the top bar for controls a page brings (the home's "− Lx +" layer
// control). The shell renders an empty `<div id="gs-bar-slot">` there; a page puts its controls in
// it from anywhere in its own tree:
//
//   import { GreenBarSlot } from '@/components/green-bar-slot'
//   <GreenBarSlot><LayerControl … /></GreenBarSlot>
//
// It is a portal: the controls stay part of the page's React tree (its state, its context), are
// drawn in the bar, and leave the bar when the page unmounts. Nothing is drawn on the server or
// in the first client render (the target is looked up after mount), so the bar never mismatches.

import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

export const BAR_SLOT_ID = 'gs-bar-slot'

export function GreenBarSlot({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<HTMLElement | null>(null)
  useEffect(() => setTarget(document.getElementById(BAR_SLOT_ID)), [])
  return target ? createPortal(children, target) : null
}
