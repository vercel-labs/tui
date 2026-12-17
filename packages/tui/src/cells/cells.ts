import type { NoThrow } from "@scriptc/types"
import { clusterEnd, clusterWidth, isControl, scan } from "../text/text.ts"

const SPACE = 0x20
const CLUSTER = 0x80000000
const CONTINUATION = 0
const MAX_CELLS = 16777216

/**
 * A count of cells from a size: a fractional one is rounded down, and a negative or not finite
 * one leaves no room at all.
 */
function cellCount(value: number) {
  const size = Math.floor(value)
  if (!(size >= 0) || size > 0x7fffffff) {
    return 0
  }
  return size
}

/**
 * A screen of cells, row by row: a character, its style and its width in each. A wide
 * character's second cell is a continuation (width 0). Characters of more than one code point,
 * like a family emoji, are kept in `clusters`, and the cell holds their index.
 * @experimental
 */
function createCells(columns: number, rows: number) {
  const width = cellCount(columns)
  const height = cellCount(rows)
  const total = width * height
  const fits = total <= MAX_CELLS
  const size = fits ? total : 0
  const cells = {
    columns: fits ? width : 0,
    rows: fits ? height : 0,
    chars: new Uint32Array(size).fill(SPACE),
    styles: new Uint32Array(size),
    widths: new Uint8Array(size).fill(1),
    clusters: [] as string[],
    ambiguousWidth: 1,
  }
  return cells
}

/** @experimental */
type Cells = ReturnType<typeof createCells>

/** @experimental */
interface Rect {
  x: number
  y: number
  columns: number
  rows: number
}

/** The character a control code is drawn as, so it never reaches the terminal. */
function pictureOf(codePoint: number): NoThrow<number> {
  if (codePoint === 0x09) {
    return SPACE
  }
  if (codePoint < 0x20) {
    return 0x2400 + codePoint
  }
  if (codePoint === 0x7f) {
    return 0x2421
  }
  return 0xfffd
}

/**
 * The code a cell holds for `value`: a control code as its picture, and anything that isn't a
 * code point at all, like half a surrogate pair, as U+FFFD, so nothing drawn can break the frame
 * it's in.
 */
function cellCodeOf(value: number) {
  if (!Number.isInteger(value) || value < 0 || value > 0x10ffff) {
    return 0xfffd
  }
  if (value >= 0xd800 && value <= 0xdfff) {
    return 0xfffd
  }
  return isControl(value) ? pictureOf(value) : value
}

function blank(cells: Cells, at: number, style: number) {
  cells.chars[at] = SPACE
  cells.widths[at] = 1
  cells.styles[at] = style
}

/** Clears what a write at `at` breaks: half of a wide character on either side. */
function release(cells: Cells, at: number, rowStart: number, rowEnd: number) {
  if (cells.widths[at] === 0 && at > rowStart) {
    blank(cells, at - 1, cells.styles[at - 1])
  }
  if (cells.widths[at] === 2 && at + 1 < rowEnd) {
    blank(cells, at + 1, cells.styles[at + 1])
  }
}

/**
 * Writes one line of `text` at column `x` of row `y`, in `style`, clipped to `left` and `right`
 * (exclusive) and the screen. Returns the column after the last cell written. A cluster that
 * starts before `left` is left out. A wide character that would cross the right edge is left
 * out and its cell filled with a space, and half of a surrogate pair, in a cluster or not, is
 * drawn as U+FFFD.
 * @experimental
 */
function write(
  cells: Cells,
  x: number,
  y: number,
  text: string,
  style: number = 0,
  right: number = cells.columns,
  left: number = 0,
) {
  let column = x | 0
  const row = y | 0
  const edge = Math.min(right | 0, cells.columns)
  const origin = Math.max(left | 0, 0)
  if (row < 0 || row >= cells.rows || column >= edge) {
    return column
  }
  const rowStart = row * cells.columns
  const rowEnd = rowStart + cells.columns
  const chars = cells.chars
  const widths = cells.widths
  const styles = cells.styles
  const clusters = cells.clusters
  const ambiguous = cells.ambiguousWidth
  const length = text.length
  let index = 0
  let unit = text.charCodeAt(0)
  while (index < length && column < edge) {
    if (unit >= 0x20 && unit < 0x7f && column >= origin) {
      let next = index + 1 < length ? text.charCodeAt(index + 1) : 0
      while (unit >= 0x20 && unit < 0x7f && next < 0x80 && column < edge) {
        const at = rowStart + column
        if (widths[at] !== 1) {
          release(cells, at, rowStart, rowEnd)
        }
        chars[at] = unit
        widths[at] = 1
        styles[at] = style
        column++
        index++
        if (index === length) {
          return column
        }
        unit = next
        next = index + 1 < length ? text.charCodeAt(index + 1) : 0
      }
      if (column >= edge) {
        break
      }
    }
    const first = unit
    const packed = scan(text, index, ambiguous)
    const end = clusterEnd(packed)
    const width = clusterWidth(packed)
    const start = index
    index = end
    unit = text.charCodeAt(index)
    if (width === 0 || column < origin) {
      column += width
      continue
    }
    const at = rowStart + column
    if (column + width > edge) {
      release(cells, at, rowStart, rowEnd)
      blank(cells, at, style)
      column = edge
      continue
    }
    if (widths[at] !== 1) {
      release(cells, at, rowStart, rowEnd)
    }
    if (end === start + 1 && first >= 0x20 && first < 0x7f) {
      chars[at] = first
      widths[at] = 1
      styles[at] = style
      column += 1
      continue
    }
    const codePoint = text.codePointAt(start) ?? SPACE
    if (end - start === (codePoint > 0xffff ? 2 : 1)) {
      const surrogate = codePoint >= 0xd800 && codePoint <= 0xdfff
      chars[at] = surrogate ? 0xfffd : isControl(codePoint) ? pictureOf(codePoint) : codePoint
    } else {
      chars[at] = (CLUSTER | clusters.length) >>> 0
      const slice = text.slice(start, end)
      clusters.push(slice.isWellFormed() ? slice : slice.toWellFormed())
    }
    widths[at] = width
    styles[at] = style
    if (width === 2) {
      if (widths[at + 1] !== 1) {
        release(cells, at + 1, rowStart, rowEnd)
      }
      chars[at + 1] = CONTINUATION
      widths[at + 1] = 0
      styles[at + 1] = style
    }
    column += width
  }
  return column
}

/**
 * Sets one cell to a single-width character, without the work of `write`: what a canvas,
 * meter or sparkline draws with, cell by cell. Outside the screen it does nothing.
 * @experimental
 */
function setCell(cells: Cells, x: number, y: number, codePoint: number, style: number = 0) {
  const column = x | 0
  const row = y | 0
  if (column < 0 || row < 0 || column >= cells.columns || row >= cells.rows) {
    return
  }
  const rowStart = row * cells.columns
  const at = rowStart + column
  if (cells.widths[at] !== 1) {
    release(cells, at, rowStart, rowStart + cells.columns)
  }
  cells.chars[at] = cellCodeOf(codePoint)
  cells.widths[at] = 1
  cells.styles[at] = style
}

/**
 * Sets one cell to a character of several code points kept as they are, one cell wide: what an
 * image's placeholders are drawn with. A cluster holding a control code or half a surrogate pair
 * is drawn as one replacement character. Outside the screen it does nothing.
 * @experimental
 */
function setCluster(cells: Cells, x: number, y: number, cluster: string, style: number = 0) {
  const column = x | 0
  const row = y | 0
  if (column < 0 || row < 0 || column >= cells.columns || row >= cells.rows) {
    return
  }
  const rowStart = row * cells.columns
  const at = rowStart + column
  if (cells.widths[at] !== 1) {
    release(cells, at, rowStart, rowStart + cells.columns)
  }
  for (let index = 0; index < cluster.length; index++) {
    const unit = cluster.charCodeAt(index)
    const low = index + 1 < cluster.length ? cluster.charCodeAt(index + 1) : 0
    const paired = unit >= 0xd800 && unit <= 0xdbff && low >= 0xdc00 && low <= 0xdfff
    if (isControl(unit) || (unit >= 0xd800 && unit <= 0xdfff && !paired)) {
      cells.chars[at] = 0xfffd
      cells.widths[at] = 1
      cells.styles[at] = style
      return
    }
    if (paired) {
      index++
    }
  }
  cells.chars[at] = (CLUSTER | cells.clusters.length) >>> 0
  cells.clusters.push(cluster)
  cells.widths[at] = 1
  cells.styles[at] = style
}

/**
 * Fills a rectangle with spaces in `style`, mending the wide characters it cuts in two.
 * @experimental
 */
function fill(cells: Cells, rect: Rect, style: number = 0) {
  const left = Math.max(0, rect.x | 0)
  const top = Math.max(0, rect.y | 0)
  const right = Math.min(cells.columns, (rect.x + rect.columns) | 0)
  const bottom = Math.min(cells.rows, (rect.y + rect.rows) | 0)
  const chars = cells.chars
  const widths = cells.widths
  const styles = cells.styles
  for (let row = top; row < bottom; row++) {
    const rowStart = row * cells.columns
    if (left >= right) {
      continue
    }
    release(cells, rowStart + left, rowStart, rowStart + cells.columns)
    release(cells, rowStart + right - 1, rowStart, rowStart + cells.columns)
    const rowEnd = rowStart + right
    for (let at = rowStart + left; at < rowEnd; at++) {
      chars[at] = SPACE
      widths[at] = 1
      styles[at] = style
    }
  }
}

/**
 * Empties the screen for the next frame.
 * @experimental
 */
function clear(cells: Cells) {
  cells.chars.fill(SPACE)
  cells.styles.fill(0)
  cells.widths.fill(1)
  cells.clusters.length = 0
}

/** The text of the cell at `at`, or "" for the right half of a wide character. */
function cellText(cells: Cells, at: number) {
  if (cells.widths[at] === 0) {
    return ""
  }
  const value = cells.chars[at] ?? 0x20
  return value >= CLUSTER
    ? (cells.clusters[value - CLUSTER] ?? "\ufffd")
    : value > 0x10ffff
      ? "\ufffd"
      : String.fromCodePoint(value)
}

/**
 * The text of row `y`, as a person would read it: for tests and agents. Off the screen, it's "".
 * @experimental
 */
function rowText(cells: Cells, y: number) {
  if (!(y >= 0) || y >= cells.rows) {
    return ""
  }
  let text = ""
  const rowStart = (y | 0) * cells.columns
  for (let column = 0; column < cells.columns; column++) {
    text += cellText(cells, rowStart + column)
  }
  return text
}

export {
  type Cells,
  cellText,
  clear,
  CLUSTER,
  createCells,
  fill,
  type Rect,
  rowText,
  setCell,
  setCluster,
  write,
}
