import type { Frame } from "../app/frame.ts"
import type { Rect } from "../cells/cells.ts"
import type { Key } from "../terminal/keys.ts"
import { createDrag } from "./drag.ts"

/** How a resize change was caused. @experimental */
type ResizeSource = "keyboard" | "mouse" | "paste" | "programmatic" | "agent"

/** A cancelable resize change. @experimental */
interface ResizeDetails {
  reason: string
  source: ResizeSource
  key: Key | null
  cancel: () => void
  readonly canceled: boolean
}

/** A settled resize change. @experimental */
interface ResizeCommitDetails {
  reason: string
  source: ResizeSource
  key: Key | null
}

/** The edge or divider a resize moves. @experimental */
type ResizeEdge = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw" | "divider-x" | "divider-y"

/** @experimental */
interface ResizeOptions {
  /** The rect it resizes now. */
  rect: () => Rect
  /** The edge or divider the pointer and keys move. */
  edge: ResizeEdge
  /** What it stays inside. The whole frame's rect unless set. */
  bounds?: () => Rect
  /** The smallest size. 1 by 1 unless set. */
  min?: () => { columns: number; rows: number }
  /** The largest size. The bounds unless set. */
  max?: () => { columns: number; rows: number }
  /** Cells a key moves. 1 unless set. */
  step?: () => number
  /** Cells Shift with a key moves. `step * 5` unless set. */
  largeStep?: () => number
  /** Whether Escape cancels a drag and restores the rect. False unless set. */
  cancelOnEscape?: boolean
  /** Runs on each change. */
  onChange: (next: Rect, details: ResizeDetails) => void
  /** Runs when a drag or key step settles. */
  onCommit?: (next: Rect, details: ResizeCommitDetails) => void
}

function clamp(value: number, low: number, high: number) {
  return Math.max(low, Math.min(high, value))
}

function same(left: Rect, right: Rect) {
  return (
    left.x === right.x &&
    left.y === right.y &&
    left.columns === right.columns &&
    left.rows === right.rows
  )
}

/**
 * A split divider or a box edge that resizes with the pointer and the arrows. It composes
 * `createDrag` for the pointer, clamps to the bounds and the min and max sizes, and reports each
 * change and one commit when an interaction settles.
 * @experimental
 */
function createResize(options: ResizeOptions) {
  let start: Rect | null = null
  let draft: Rect | null = null
  let changed = false
  let lastFrame: Frame | null = null

  function limits() {
    const bounds = options.bounds?.() ?? lastFrame?.rect
    const min = options.min?.() ?? { columns: 1, rows: 1 }
    const max = options.max?.() ?? {
      columns: bounds?.columns ?? Number.MAX_SAFE_INTEGER,
      rows: bounds?.rows ?? Number.MAX_SAFE_INTEGER,
    }
    return {
      bounds,
      minColumns: Math.max(1, min.columns),
      minRows: Math.max(1, min.rows),
      maxColumns: Math.max(1, max.columns),
      maxRows: Math.max(1, max.rows),
    }
  }

  /** `rect` after a drag of `dx` and `dy` cells from `origin`. */
  function resized(origin: Rect, dx: number, dy: number) {
    const { bounds, minColumns, minRows, maxColumns, maxRows } = limits()
    const next: Rect = {
      x: origin.x,
      y: origin.y,
      columns: origin.columns,
      rows: origin.rows,
    }
    const east =
      options.edge === "e" ||
      options.edge === "se" ||
      options.edge === "ne" ||
      options.edge === "divider-x"
    const west = options.edge === "w" || options.edge === "sw" || options.edge === "nw"
    const south =
      options.edge === "s" ||
      options.edge === "se" ||
      options.edge === "sw" ||
      options.edge === "divider-y"
    const north = options.edge === "n" || options.edge === "ne" || options.edge === "nw"
    if (east) {
      next.columns = clamp(origin.columns + dx, minColumns, maxColumns)
    }
    if (west) {
      next.columns = clamp(origin.columns - dx, minColumns, maxColumns)
      next.x = origin.x + origin.columns - next.columns
    }
    if (south) {
      next.rows = clamp(origin.rows + dy, minRows, maxRows)
    }
    if (north) {
      next.rows = clamp(origin.rows - dy, minRows, maxRows)
      next.y = origin.y + origin.rows - next.rows
    }
    if (bounds) {
      const right = Math.min(bounds.x + bounds.columns, next.x + next.columns)
      const bottom = Math.min(bounds.y + bounds.rows, next.y + next.rows)
      next.x = Math.max(bounds.x, next.x)
      next.y = Math.max(bounds.y, next.y)
      next.columns = Math.max(minColumns, right - next.x)
      next.rows = Math.max(minRows, bottom - next.y)
    }
    return next
  }

  function change(next: Rect, reason: string, key: Key | null, source: ResizeSource) {
    if (draft && same(draft, next)) {
      return false
    }
    const previous = draft
    draft = next
    const details = {
      reason,
      source,
      key,
      canceled: false,
      cancel: () => {
        details.canceled = true
      },
    }
    options.onChange(next, details)
    if (details.canceled) {
      draft = previous
      return false
    }
    changed = true
    return true
  }

  const drag = createDrag({
    cancelOnEscape: options.cancelOnEscape === true,
    onStart: () => {
      start = { ...options.rect() }
      draft = start
      changed = false
      return true
    },
    onMove: (sample) => {
      if (!start) {
        return
      }
      change(resized(start, sample.dx, sample.dy), "drag", sample.key, "mouse")
    },
    onEnd: (_sample, canceled) => {
      if (!start) {
        return
      }
      if (canceled) {
        if (draft && !same(draft, start)) {
          change({ ...start }, "cancel", null, "programmatic")
        }
        start = null
        draft = null
        changed = false
        return
      }
      if (changed && draft) {
        options.onCommit?.(draft, {
          reason: "pointer-release",
          source: "mouse",
          key: null,
        })
      }
      start = null
      draft = null
      changed = false
    },
  })

  function keys(key: Key, frame?: Frame) {
    // Ctrl and Alt are the app's, as the lists and grids leave them: either with an arrow is a shortcut.
    if (key.alt || key.ctrl) {
      return false
    }
    if (frame) {
      lastFrame = frame
    }
    const { minColumns, minRows, maxColumns, maxRows } = limits()
    const current = options.rect()
    let dx = 0
    let dy = 0
    const step = key.shift
      ? (options.largeStep?.() ?? (options.step?.() ?? 1) * 5)
      : (options.step?.() ?? 1)
    if (key.name === "left") {
      dx = -step
    } else if (key.name === "right") {
      dx = step
    } else if (key.name === "up") {
      dy = -step
    } else if (key.name === "down") {
      dy = step
    } else if (key.name === "home" || key.name === "end") {
      const first = key.name === "home"
      const west = options.edge === "w" || options.edge === "sw" || options.edge === "nw"
      const north = options.edge === "n"
      if (
        options.edge === "e" ||
        options.edge === "w" ||
        options.edge === "divider-x" ||
        options.edge.endsWith("e") ||
        options.edge.endsWith("w")
      ) {
        const sign = west ? -1 : 1
        dx = (first ? minColumns - current.columns : maxColumns - current.columns) * sign
      } else {
        const sign = north ? -1 : 1
        dy = (first ? minRows - current.rows : maxRows - current.rows) * sign
      }
    } else {
      return false
    }
    const horizontal =
      options.edge === "e" ||
      options.edge === "w" ||
      options.edge === "divider-x" ||
      options.edge === "ne" ||
      options.edge === "nw" ||
      options.edge === "se" ||
      options.edge === "sw"
    const vertical =
      options.edge === "n" ||
      options.edge === "s" ||
      options.edge === "divider-y" ||
      options.edge === "ne" ||
      options.edge === "nw" ||
      options.edge === "se" ||
      options.edge === "sw"
    if ((dx !== 0 && !horizontal) || (dy !== 0 && !vertical)) {
      return false
    }
    const next = resized(current, dx, dy)
    if (same(next, current)) {
      return true
    }
    if (!change(next, "list-navigation", key, "keyboard")) {
      return true
    }
    options.onCommit?.(next, { reason: "keyboard-step", source: "keyboard", key })
    draft = null
    return true
  }

  return {
    /** Pass to a slot's mouse handler. */
    mouse: (key: Key, frame: Frame) => {
      lastFrame = frame
      return drag.mouse(key, frame)
    },
    /** Arrows, Shift with them, Home and End. Ctrl or Alt with them is the app's. True when the edge takes the key. */
    keys,
    /** Whether a drag is active. */
    isResizing: () => drag.isDragging(),
    /** The rect while dragging, or the rect now when idle. */
    draft: () => draft ?? options.rect(),
  }
}

export {
  createResize,
  type ResizeCommitDetails,
  type ResizeDetails,
  type ResizeEdge,
  type ResizeOptions,
  type ResizeSource,
}
