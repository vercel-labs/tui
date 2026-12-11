import type { Frame } from "../app/frame.ts"
import { installPointerCapture } from "./capture.ts"
import type { Key, MouseButton } from "../terminal/keys.ts"

/** One pointer sample during a drag. Reused between moves. @experimental */
interface DragSample {
  /** The pointer's cell now. */
  x: number
  y: number
  /** The cell where the press started. */
  startX: number
  startY: number
  /** The distance from the press in cells. */
  dx: number
  dy: number
  /** The change since the previous move, in cells. */
  stepX: number
  stepY: number
  /** The mouse report behind this sample. */
  key: Key
}

/** @experimental */
interface DragOptions {
  /** Cells the pointer must move before `onStart` and `onMove` fire. 0 unless set. */
  threshold?: number
  /** Whether Escape cancels the drag, restoring the caller's pre-drag state. False unless set. */
  cancelOnEscape?: boolean
  /** Which button starts it. `"left"` unless set. */
  button?: MouseButton
  /** Runs when the drag starts. Return false to refuse it. */
  onStart?: (sample: DragSample) => boolean | void
  /** Runs on each move after the drag started. */
  onMove: (sample: DragSample) => void
  /** Runs when the button is released or the drag is canceled. */
  onEnd?: (sample: DragSample, canceled: boolean) => void
}

/**
 * A pointer drag over the whole frame, built on pointer capture: a press starts it, the pointer
 * keeps reporting after it leaves the part, and release or Escape ends it. It reuses one sample
 * object, so a move allocates nothing, and calls the caller's callbacks only.
 * @experimental
 */
function createDrag(options: DragOptions) {
  const threshold = Math.max(0, options.threshold ?? 0)
  const button: MouseButton = options.button ?? "left"
  const sample: DragSample = {
    x: 0,
    y: 0,
    startX: 0,
    startY: 0,
    dx: 0,
    dy: 0,
    stepX: 0,
    stepY: 0,
    key: null as unknown as Key,
  }
  let active = false
  let started = false
  let activeFrame: Frame | null = null
  let lastX = 0
  let lastY = 0

  function finish(canceled: boolean) {
    if (!active) {
      return
    }
    active = false
    if (started) {
      started = false
      options.onEnd?.(sample, canceled)
    }
    activeFrame?.releasePointer?.()
    activeFrame = null
  }

  function update(key: Key, x: number, y: number) {
    sample.key = key
    sample.x = x
    sample.y = y
    sample.dx = x - sample.startX
    sample.dy = y - sample.startY
    sample.stepX = x - lastX
    sample.stepY = y - lastY
    lastX = x
    lastY = y
  }

  function move(key: Key, x: number, y: number) {
    if (!active) {
      return false
    }
    update(key, x, y)
    if (!started) {
      const distance = Math.max(Math.abs(sample.dx), Math.abs(sample.dy))
      if (distance < threshold) {
        return true
      }
      started = true
      if (options.onStart?.(sample) === false) {
        finish(true)
        return true
      }
    }
    if (started) {
      options.onMove(sample)
    }
    return true
  }

  function mouse(key: Key, frame: Frame) {
    const report = key.mouse
    if (!report) {
      return false
    }
    if (!active) {
      if (report.action !== "press" || report.button !== button) {
        return false
      }
      active = true
      activeFrame = frame
      started = threshold === 0
      lastX = report.x
      lastY = report.y
      sample.x = report.x
      sample.y = report.y
      sample.startX = report.x
      sample.startY = report.y
      sample.dx = 0
      sample.dy = 0
      sample.stepX = 0
      sample.stepY = 0
      sample.key = key
      installPointerCapture(frame)
      frame.capturePointer?.(
        (next) => {
          const now = next.mouse
          if (!now) {
            return false
          }
          if (now.action === "release") {
            if (now.button !== button) {
              return true
            }
            update(next, now.x, now.y)
            finish(false)
            return true
          }
          if (now.action === "drag" || now.action === "move") {
            return move(next, now.x, now.y)
          }
          return true
        },
        {
          cancelOnEscape: options.cancelOnEscape === true,
          button,
          onCancel: () => finish(true),
        },
      )
      if (started && options.onStart?.(sample) === false) {
        finish(true)
      }
      return true
    }
    return false
  }

  return {
    /** Pass to a slot's `mouse` handler. Takes a press and the reports that follow it. */
    mouse,
    /** Whether a drag is active. */
    isDragging: () => active,
    /** Ends an active drag as canceled. */
    cancel: () => finish(true),
  }
}

export { createDrag, type DragOptions, type DragSample }
