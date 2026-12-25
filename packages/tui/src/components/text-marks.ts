import { mergeStylesInto } from "../app/theme.ts"
import type { Frame } from "../app/frame.ts"
import type { Rect } from "../cells/cells.ts"
import {
  BOLD,
  type Color,
  DIM,
  INVERSE,
  ITALIC,
  PACKED,
  packedColor,
  RGB,
  STRIKETHROUGH,
  type StyleInput,
  type Styles,
  UNDERLINE,
} from "../cells/style.ts"
import { clusterAt, clusterEnd, clusterWidth } from "../text/text.ts"

/**
 * A range of a field's text, drawn in a style of its own: a command, a mention, a mistake.
 * `start` and `end` count UTF-16 code units from the start of the value, as a cursor does, and a
 * range that isn't numbers in order draws nothing. What the range's style leaves unset is the
 * field's, so a background stays behind a mark that only sets a color, and a selection still
 * draws over a mark.
 * @experimental
 */
interface TextMark {
  /** Where the range starts. */
  start: number
  /** Where it ends, not including the character at that index. */
  end: number
  /** Drawn over the field's style. */
  style: StyleInput
}

/**
 * A mark as it was drawn last: its range, the settings it drew with, and the style they made.
 * @internal
 */
interface MarkRecord {
  start: number
  end: number
  style: StyleInput
  id: number
}

/** The styles marks of a field draw with, and what they were worked out over. */
function createMarkStyles() {
  return {
    /** The style table's generation and the field's style the styles were worked out for. */
    generation: -1,
    base: -1,
    /** The field's style as `StyleInput` takes it: what each mark's style is merged over. */
    under: {} as StyleInput,
    /** What each mark was drawn as, by its place in the field's `marks`, for the marks drawn. */
    records: [] as (MarkRecord | undefined)[],
    /** The marks that fall on the row being drawn, refilled for each row. */
    candidates: [] as number[],
  }
}

/** @experimental The styles marks of a field draw with, kept between frames. */
type MarkStyles = ReturnType<typeof createMarkStyles>

/** The style a mark's settings make: reused, so a frame that draws marks allocates none. */
const merged: StyleInput = {}

/** A color as `StyleInput` takes it: the terminal's own, a palette index, or `#rrggbb`. */
function colorInput(value: number): Color {
  if (value < 0) {
    return "default"
  }
  if (value < RGB) {
    return value
  }
  let out = "#"
  for (let shift = 20; shift >= 0; shift -= 4) {
    out += "0123456789abcdef"[(value >> shift) & 0xf] ?? "0"
  }
  return out as Color
}

/** The style an id holds, as `StyleInput` takes it: what a mark is drawn over. */
function styleInputOf(id: number, styles: Styles): StyleInput {
  const out: StyleInput = {}
  if (id >= PACKED) {
    out.fg = colorInput(RGB | packedColor(id, false))
    out.bg = colorInput(RGB | packedColor(id, true))
    out.bold = false
    out.dim = false
    out.italic = false
    out.underline = false
    out.inverse = false
    out.strikethrough = false
    out.link = ""
    return out
  }
  const attrs = styles.attributes[id] ?? 0
  out.fg = colorInput(styles.foregrounds[id] ?? -1)
  out.bg = colorInput(styles.backgrounds[id] ?? -1)
  out.bold = (attrs & BOLD) !== 0
  out.dim = (attrs & DIM) !== 0
  out.italic = (attrs & ITALIC) !== 0
  out.underline = (attrs & UNDERLINE) !== 0
  out.inverse = (attrs & INVERSE) !== 0
  out.strikethrough = (attrs & STRIKETHROUGH) !== 0
  out.link = styles.links[id] ?? ""
  return out
}

/** One style's settings, copied: what a mark drew with, to tell a changed style from the same one. */
function copyStyle(style: StyleInput): StyleInput {
  return {
    fg: style.fg,
    bg: style.bg,
    bold: style.bold,
    dim: style.dim,
    italic: style.italic,
    underline: style.underline,
    inverse: style.inverse,
    strikethrough: style.strikethrough,
    link: style.link,
  }
}

/** Whether two styles draw the same, setting by setting: a style changed in place draws again. */
function sameStyle(drawn: StyleInput, style: StyleInput) {
  return (
    drawn.fg === style.fg &&
    drawn.bg === style.bg &&
    drawn.bold === style.bold &&
    drawn.dim === style.dim &&
    drawn.italic === style.italic &&
    drawn.underline === style.underline &&
    drawn.inverse === style.inverse &&
    drawn.strikethrough === style.strikethrough &&
    drawn.link === style.link
  )
}

/** What a mark draws: its style over the field's, worked out again when either one changed. */
function drawnStyle(frame: Frame, cache: MarkStyles, index: number, mark: TextMark) {
  const record = cache.records[index]
  if (
    record &&
    record.start === mark.start &&
    record.end === mark.end &&
    sameStyle(record.style, mark.style)
  ) {
    return record
  }
  const drawn: MarkRecord = {
    start: mark.start,
    end: mark.end,
    style: copyStyle(mark.style),
    id: frame.styles.style(mergeStylesInto(merged, cache.under, mark.style)),
  }
  cache.records[index] = drawn
  return drawn
}

/**
 * The mark drawn at a character of the row, the last of the marks that hold it, or null where
 * none does: a style is only worked out for a mark that reaches a row that is drawn.
 */
function covering(frame: Frame, cache: MarkStyles, marks: readonly TextMark[], at: number) {
  const candidates = cache.candidates
  for (let index = candidates.length - 1; index >= 0; index--) {
    const place = candidates[index] ?? 0
    const mark = marks[place]
    if (mark && mark.start <= at && at < mark.end) {
      return drawnStyle(frame, cache, place, mark)
    }
  }
  return null
}

/**
 * Draws the marks that fall on one row of a field's text, as it was drawn at `rect` by `text`
 * and starts at `start` of the value: each mark colors the cells its characters took, and only
 * those. The row is drawn first, so this only replaces styles, and a character the writer left
 * out, before the left edge or past the right one, keeps the style it has, as does every cell of
 * a row the field drew nothing on.
 */
function paintMarks(
  cache: MarkStyles,
  frame: Frame,
  rect: Rect,
  y: number,
  row: string,
  start: number,
  style: number | StyleInput,
  marks: readonly TextMark[],
) {
  const cells = frame.cells
  const rowIndex = y | 0
  const left = rect.x | 0
  const origin = left > 0 ? left : 0
  const edge = Math.min((rect.x + rect.columns) | 0, cells.columns)
  const end = start + row.length
  // Only a row the field's own `text` drew is painted: it leaves a field of no height, and a row
  // outside its rect, untouched, so painting there would color what is behind it.
  if (
    !row.length ||
    !marks.length ||
    !(y >= rect.y) ||
    !(y < rect.y + rect.rows) ||
    rowIndex < 0 ||
    rowIndex >= cells.rows ||
    edge <= origin
  ) {
    return
  }
  const candidates = cache.candidates
  candidates.length = 0
  for (let index = 0; index < marks.length; index++) {
    const mark = marks[index]
    if (mark && mark.style && mark.start < end && mark.end > start) {
      candidates.push(index)
    }
  }
  if (!candidates.length) {
    return
  }
  const baseId = typeof style === "number" ? style : frame.styles.style(style)
  const generation = frame.styles.generation()
  if (cache.generation !== generation || cache.base !== baseId) {
    cache.generation = generation
    cache.base = baseId
    cache.under = styleInputOf(baseId, frame.styles)
    // The ids from before belong to other styles now, so no mark is drawn in one.
    cache.records.length = 0
  }
  const ambiguousWidth = cells.ambiguousWidth
  const offset = rowIndex * cells.columns
  let at = 0
  let column = left
  let drawn = -1
  let from = 0
  let to = 0
  while (at < row.length && column < edge) {
    const packed = clusterAt(row, at, ambiguousWidth)
    const clusterEndAt = clusterEnd(packed)
    const width = clusterWidth(packed)
    if (width === 0 || column < origin) {
      column += width
      at = clusterEndAt
      continue
    }
    if (column + width > edge) {
      break
    }
    const record = covering(frame, cache, marks, start + at)
    const id = record ? record.id : -1
    if (id !== drawn) {
      if (drawn >= 0 && to > from) {
        cells.styles.fill(drawn, offset + from, offset + to)
      }
      drawn = id
      from = column
    }
    if (id >= 0) {
      to = column + width
    }
    column += width
    at = clusterEndAt
  }
  if (drawn >= 0 && to > from) {
    cells.styles.fill(drawn, offset + from, offset + to)
  }
}

export { createMarkStyles, paintMarks, type MarkRecord, type MarkStyles, type TextMark }
