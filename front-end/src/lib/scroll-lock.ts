export interface StyleTargetLike {
  style: {
    overflow: string
  }
}

let activeLocks = 0
let savedOverflow = ""

/**
 * Reference-counted body scroll lock.
 * Prevents child-before-parent React effect races from capturing `"hidden"`
 * as the previous overflow value and leaving all pages permanently unscrollable.
 */
export function acquireBodyScrollLock(target?: StyleTargetLike | null): () => void {
  const body: StyleTargetLike | null =
    target ?? (typeof document !== "undefined" ? document.body : null)
  if (!body) return () => {}

  if (activeLocks === 0) {
    const current = body.style.overflow
    savedOverflow = current === "hidden" ? "" : current
    body.style.overflow = "hidden"
  }
  activeLocks += 1

  let released = false
  return () => {
    if (released) return
    released = true
    activeLocks = Math.max(0, activeLocks - 1)
    if (activeLocks === 0) {
      body.style.overflow = savedOverflow
    }
  }
}

export function resetBodyScrollLockForTest(): void {
  activeLocks = 0
  savedOverflow = ""
}
