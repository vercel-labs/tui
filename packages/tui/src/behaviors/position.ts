import type { Rect } from "../cells/cells.ts"
import type { Align } from "../app/frame.ts"

/** Which side of its anchor a rect is placed on. @experimental */
type Side = "bottom" | "top" | "left" | "right"

/** @experimental */
interface PositionOptions {
  /** The side to try first. `"bottom"` unless set. */
  side?: Side
  /** Where along the anchor's edge it lines up. `"start"` unless set. */
  align?: Align
  /** Cells between the anchor and the rect. 0 unless set. */
  sideOffset?: number
  /** Cells along the anchor's edge. 0 unless set. */
  alignOffset?: number
  /** Cells to keep clear of `bounds`' edges. 0 unless set. */
  padding?: number
  /** Turn to the other side when this one does not fit. True unless set. */
  flip?: boolean
  /** Slide along the anchor's edge to stay inside `bounds`. True unless set. */
  shift?: boolean
  /** Shrink to fit inside `bounds` when it is larger than the room there. True unless set. */
  shrink?: boolean
}

/** A placed rect, and how it was placed. @experimental */
interface PositionedRect {
  rect: Rect
  /** The side it ended on, after any flip. */
  side: Side
  /** The alignment it was asked for. */
  align: Align
  /** Whether the rect was shrunk to fit inside `bounds`. */
  clipped: boolean
}

const OPPOSITE: Record<Side, Side> = {
  bottom: "top",
  top: "bottom",
  left: "right",
  right: "left",
}

function clamp(value: number, low: number, high: number) {
  return Math.max(low, Math.min(high, value))
}

/** One axis of an edge-aligned rect: its start, its size and the room it has. */
function fitAxis(
  anchorStart: number,
  anchorSize: number,
  size: number,
  boundsStart: number,
  boundsSize: number,
  padding: number,
  align: Align,
  offset: number,
  shift: boolean,
  shrink: boolean,
) {
  const low = boundsStart + padding
  const high = Math.max(low, boundsStart + boundsSize - padding)
  const room = Math.max(0, high - low)
  const clippedSize = shrink ? Math.min(size, room) : size
  const start =
    align === "center"
      ? anchorStart + Math.floor((anchorSize - clippedSize) / 2)
      : align === "end"
        ? anchorStart + anchorSize - clippedSize
        : anchorStart
  const wanted = start + offset
  const placed = shift ? clamp(wanted, low, high - clippedSize) : wanted
  return { start: placed, size: clippedSize, clipped: clippedSize < size }
}

/** Whether a rect of `size` fits on `side` of the anchor inside `bounds`. */
function fits(
  anchor: Rect,
  size: { columns: number; rows: number },
  bounds: Rect,
  side: Side,
  padding: number,
  gap: number,
) {
  if (side === "bottom") {
    return anchor.y + anchor.rows + gap + size.rows <= bounds.y + bounds.rows - padding
  }
  if (side === "top") {
    return anchor.y - gap - size.rows >= bounds.y + padding
  }
  if (side === "right") {
    return anchor.x + anchor.columns + gap + size.columns <= bounds.x + bounds.columns - padding
  }
  return anchor.x - gap - size.columns >= bounds.x + padding
}

/**
 * Places a rect of `size` beside an anchor in a cell grid, as a popup, tooltip or menu: on the
 * side asked for when it fits, flipped when it does not, slid along the anchor to stay inside
 * `bounds`, and shrunk when it is larger than the room there. Pure cell arithmetic.
 * @experimental
 */
function positionRect(
  anchor: Rect | { x: number; y: number },
  size: { columns: number; rows: number },
  bounds: Rect,
  options: PositionOptions = {},
): PositionedRect {
  const anchorRect: Rect = {
    x: anchor.x,
    y: anchor.y,
    columns: "columns" in anchor ? Math.max(0, anchor.columns) : 0,
    rows: "rows" in anchor ? Math.max(0, anchor.rows) : 0,
  }
  const wanted = options.side ?? "bottom"
  const align = options.align ?? "start"
  const gap = Math.max(0, options.sideOffset ?? 0)
  const offset = options.alignOffset ?? 0
  const padding = Math.max(0, options.padding ?? 0)
  const columns = Math.max(0, size.columns)
  const rows = Math.max(0, size.rows)
  let side = wanted
  if (
    options.flip !== false &&
    !fits(anchorRect, { columns, rows }, bounds, wanted, padding, gap)
  ) {
    const other = OPPOSITE[wanted]
    if (fits(anchorRect, { columns, rows }, bounds, other, padding, gap)) {
      side = other
    }
  }
  const horizontal = side === "bottom" || side === "top"
  const alongAnchor = horizontal ? anchorRect.columns : anchorRect.rows
  const alongSize = horizontal ? columns : rows
  const crossSize = horizontal ? rows : columns
  const along = fitAxis(
    horizontal ? anchorRect.x : anchorRect.y,
    alongAnchor,
    alongSize,
    horizontal ? bounds.x : bounds.y,
    horizontal ? bounds.columns : bounds.rows,
    padding,
    align,
    offset,
    options.shift !== false,
    options.shrink !== false,
  )
  let crossStart: number
  let crossRoom: number
  if (horizontal) {
    const low = bounds.y + padding
    const high = Math.max(low, bounds.y + bounds.rows - padding)
    const start = side === "bottom" ? anchorRect.y + anchorRect.rows + gap : anchorRect.y - gap
    const room = side === "bottom" ? high - Math.max(start, low) : Math.min(start, high) - low
    crossRoom = Math.max(0, room)
    const placed = options.shrink === false ? crossSize : Math.min(crossSize, crossRoom)
    crossStart = side === "bottom" ? start : start - placed
  } else {
    const low = bounds.x + padding
    const high = Math.max(low, bounds.x + bounds.columns - padding)
    const start = side === "right" ? anchorRect.x + anchorRect.columns + gap : anchorRect.x - gap
    const room = side === "right" ? high - Math.max(start, low) : Math.min(start, high) - low
    crossRoom = Math.max(0, room)
    const placed = options.shrink === false ? crossSize : Math.min(crossSize, crossRoom)
    crossStart = side === "right" ? start : start - placed
  }
  const crossSizePlaced = options.shrink === false ? crossSize : Math.min(crossSize, crossRoom)
  const crossPlaced =
    options.shift === false
      ? crossStart
      : clamp(
          crossStart,
          horizontal ? bounds.y + padding : bounds.x + padding,
          horizontal
            ? bounds.y + bounds.rows - padding - crossSizePlaced
            : bounds.x + bounds.columns - padding - crossSizePlaced,
        )
  const rect: Rect = horizontal
    ? { x: along.start, y: crossPlaced, columns: along.size, rows: crossSizePlaced }
    : { x: crossPlaced, y: along.start, columns: crossSizePlaced, rows: along.size }
  return {
    rect,
    side,
    align,
    clipped: along.clipped || crossSizePlaced < crossSize,
  }
}

export { positionRect, type PositionOptions, type PositionedRect, type Side }
