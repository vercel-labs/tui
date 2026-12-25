import type { NoThrow } from "@scriptc/types"
import type { Cursor } from "../app/frame.ts"
import { CURSOR_DEFAULT } from "../terminal/terminal.ts"
import { type Cells, CLUSTER, createCells, rowText } from "./cells.ts"
import {
  BOLD,
  DEFAULT_COLOR,
  DIM,
  INVERSE,
  ITALIC,
  PACKED,
  packedColor,
  RGB,
  STRIKETHROUGH,
  type Styles,
  UNDERLINE,
} from "./style.ts"

/**
 * How many colors the terminal shows: `"truecolor"`, `"256"`, `"16"` or `"none"`.
 * @experimental
 */
type ColorDepth = "truecolor" | "256" | "16" | "none"

// An unchanged stretch this short is rewritten rather than skipped with a cursor move.
const GAP = 4

// What a call that has nothing to write returns.
const NO_BYTES = new Uint8Array(0)

/** Where a frame's bytes go: grown when they don't fit, and reused for every frame. */
interface Output {
  bytes: Uint8Array
  length: number
}

function createOutput() {
  const out: Output = { bytes: new Uint8Array(64 * 1024), length: 0 }
  return out
}

function room(out: Output, more: number) {
  if (out.length + more <= out.bytes.length) {
    return
  }
  const grown = new Uint8Array(Math.max(out.bytes.length * 2, out.length + more))
  grown.set(out.bytes.subarray(0, out.length))
  out.bytes = grown
}

function writeAscii(out: Output, value: string) {
  room(out, value.length)
  const bytes = out.bytes
  let length = out.length
  for (let index = 0; index < value.length; index++) {
    bytes[length++] = value.charCodeAt(index)
  }
  out.length = length
}

function writeNumber(out: Output, value: number) {
  room(out, 10)
  const bytes = out.bytes
  if (value === 0) {
    bytes[out.length++] = 0x30
    return
  }
  let divisor = 1
  while (divisor * 10 <= value) {
    divisor *= 10
  }
  let length = out.length
  while (divisor > 0) {
    bytes[length++] = 0x30 + (((value / divisor) | 0) % 10)
    divisor = (divisor / 10) | 0
  }
  out.length = length
}

/**
 * `value` when a terminal can draw it: a control code, a lone surrogate, and a number no code
 * point has become U+FFFD, so a cell never sends the terminal a command instead of a character.
 */
function drawable(value: number) {
  if (value > 0x1f && value < 0x7f) {
    return value
  }
  if (value > 0x9f && (value < 0xd800 || (value > 0xdfff && value <= 0x10ffff))) {
    return value
  }
  return 0xfffd
}

function writeCodePoint(out: Output, value: number) {
  const point = drawable(value)
  room(out, 4)
  const bytes = out.bytes
  let length = out.length
  if (point < 0x80) {
    bytes[length++] = point
  } else if (point < 0x800) {
    bytes[length++] = 0xc0 | (point >> 6)
    bytes[length++] = 0x80 | (point & 0x3f)
  } else if (point < 0x10000) {
    bytes[length++] = 0xe0 | (point >> 12)
    bytes[length++] = 0x80 | ((point >> 6) & 0x3f)
    bytes[length++] = 0x80 | (point & 0x3f)
  } else {
    bytes[length++] = 0xf0 | (point >> 18)
    bytes[length++] = 0x80 | ((point >> 12) & 0x3f)
    bytes[length++] = 0x80 | ((point >> 6) & 0x3f)
    bytes[length++] = 0x80 | (point & 0x3f)
  }
  out.length = length
}

function writeText(out: Output, value: string) {
  for (let index = 0; index < value.length;) {
    const point = value.codePointAt(index) ?? 0x20
    writeCodePoint(out, point)
    index += point > 0xffff ? 2 : 1
  }
}

/** `value` as a whole cursor coordinate inside `[0, limit]`, so a move always writes a number. */
function clampCursor(value: number, limit: number) {
  if (!Number.isFinite(value) || value <= 0 || limit <= 0) {
    return 0
  }
  const whole = Math.floor(value)
  return whole < limit ? whole : limit
}

const cube = [0, 95, 135, 175, 215, 255]

function nearestLevel(value: number): NoThrow<number> {
  let best = 0
  for (let index = 1; index < 6; index++) {
    if (Math.abs(cube[index] - value) < Math.abs(cube[best] - value)) {
      best = index
    }
  }
  return best
}

function rgbTo256(rgb: number): NoThrow<number> {
  const red = (rgb >> 16) & 0xff
  const green = (rgb >> 8) & 0xff
  const blue = rgb & 0xff
  const r = nearestLevel(red)
  const g = nearestLevel(green)
  const b = nearestLevel(blue)
  const cubeIndex = 16 + 36 * r + 6 * g + b
  const cubeDistance = (cube[r] - red) ** 2 + (cube[g] - green) ** 2 + (cube[b] - blue) ** 2
  const gray = Math.max(0, Math.min(23, Math.round(((red + green + blue) / 3 - 8) / 10)))
  const level = 8 + gray * 10
  const grayDistance = (level - red) ** 2 + (level - green) ** 2 + (level - blue) ** 2
  return grayDistance < cubeDistance ? 232 + gray : cubeIndex
}

const basic = [
  0x000000, 0x800000, 0x008000, 0x808000, 0x000080, 0x800080, 0x008080, 0xc0c0c0, 0x808080,
  0xff0000, 0x00ff00, 0xffff00, 0x0000ff, 0xff00ff, 0x00ffff, 0xffffff,
]

function rgbOfIndex(index: number): NoThrow<number> {
  if (index < 16) {
    return basic[index]
  }
  if (index >= 232) {
    const level = 8 + (index - 232) * 10
    return (level << 16) | (level << 8) | level
  }
  const value = index - 16
  return (cube[(value / 36) | 0] << 16) | (cube[((value / 6) | 0) % 6] << 8) | cube[value % 6]
}

function rgbTo16(rgb: number): NoThrow<number> {
  let best = 0
  let bestDistance = Infinity
  for (let index = 0; index < 16; index++) {
    const color = basic[index] | 0
    const distance =
      (((color >> 16) & 0xff) - ((rgb >> 16) & 0xff)) ** 2 +
      (((color >> 8) & 0xff) - ((rgb >> 8) & 0xff)) ** 2 +
      ((color & 0xff) - (rgb & 0xff)) ** 2
    if (distance < bestDistance) {
      best = index
      bestDistance = distance
    }
  }
  return best
}

/** @experimental */
interface RendererOptions {
  colors?: ColorDepth
  /**
   * Draws in the rows below the cursor, among what the terminal already shows, instead of on the
   * whole screen: every move is relative to where the frame starts.
   */
  inline?: boolean
  /**
   * Writes the frame's text and nothing else: no styles, links, cursor moves or synchronized
   * output. What a pipe, a file or `TERM=dumb` gets.
   */
  plain?: boolean
}

/** How many cells of row `y` have something on them, from the left. */
function lengthOf(cells: Cells, y: number) {
  const start = y * cells.columns
  for (let x = cells.columns - 1; x >= 0; x--) {
    const at = start + x
    if (cells.chars[at] !== 0x20 || cells.styles[at] !== 0) {
      return x + Math.max(1, cells.widths[at] | 0)
    }
  }
  return 0
}

/**
 * Whether the row from `start` to `end` is as it was: one array at a time, so each loop is a
 * straight compare the compiler can widen and stop at the first cell that differs.
 */
function unchanged(next: Cells, before: Cells, start: number, end: number) {
  const chars = next.chars
  const beforeChars = before.chars
  for (let at = start; at < end; at++) {
    if (chars[at] !== beforeChars[at]) {
      return false
    }
  }
  const cellStyles = next.styles
  const beforeStyles = before.styles
  for (let at = start; at < end; at++) {
    if (cellStyles[at] !== beforeStyles[at]) {
      return false
    }
  }
  const widths = next.widths
  const beforeWidths = before.widths
  for (let at = start; at < end; at++) {
    if (widths[at] !== beforeWidths[at]) {
      return false
    }
  }
  const clusters = next.clusters
  const beforeClusters = before.clusters
  for (let at = start; at < end; at++) {
    if (
      chars[at] >= CLUSTER &&
      clusters[chars[at] - CLUSTER] !== beforeClusters[beforeChars[at] - CLUSTER]
    ) {
      return false
    }
  }
  return true
}

/** A cursor's shape as the DECSCUSR number a terminal takes: 1 to 6, or 0 for the terminal's own. */
function shapeOf(cursor: Cursor) {
  const named = cursor.shape
  if (!named) {
    return 0
  }
  // Odd numbers blink, and the shape picks each pair: block, underline, bar.
  const steady = cursor.blink === false ? 1 : 0
  return (named === "block" ? 1 : named === "underline" ? 3 : 5) + steady
}

/**
 * Turns frames of cells into what the terminal needs to show them: after the first, only the
 * cells that changed, inside synchronized output so a frame never shows half drawn. A frame's
 * bytes are valid until the next call; the bytes of a shape change are the caller's to keep.
 * @experimental
 */
function createRenderer(styles: Styles, options: RendererOptions = {}) {
  const colors = options.colors ?? "truecolor"
  const inline = options.inline ?? false
  const plain = options.plain ?? false
  const out = createOutput()
  // The bytes of a cursor shape change: `CSI Ps SP q`, at most six bytes, which the caller keeps.
  const shapeOut: Output = { bytes: new Uint8Array(6), length: 0 }
  let previous: Cells | null = null
  let style = -1
  // The link the text written now is in, or "".
  let link = ""
  // A plain frame's rows, trimmed as they are scanned, for the pass that writes them.
  const trimmed: string[] = []
  // Inline, the cursor starts at the frame's first row; where in it isn't known.
  let cursorX = -1
  // Whether the terminal's cursor is where cursorX and cursorY say it is: a wide cell or a
  // cluster may have been drawn in a width of its own.
  let placed = false
  let cursorY = inline ? 0 : -1
  let frameColumns = 0
  let frameRows = 0
  // Inline, what goes above the next frame, into the scrollback.
  const printed: Cells[] = []
  // The styles' generation the last frame was drawn from.
  let generation = styles.generation()
  // The shape the terminal's cursor was last asked for, as a DECSCUSR number: 0 for its own.
  let shape = 0

  /** Gives back a shape the app set, if it set one. */
  function resetShape() {
    if (shape === 0) {
      return
    }
    shape = 0
    writeAscii(out, CURSOR_DEFAULT)
  }

  /**
   * The bytes that change the cursor's shape to the one `cursor` asks for, or none when the
   * terminal already has it. The app writes them before the frame, so a frame's own bytes carry no
   * cursor work. They are bytes of the caller's own: a write the terminal takes later is still
   * intact when the frame that follows reuses this renderer's buffer.
   */
  function shapeBytes(cursor: Cursor | null) {
    if (!cursor) {
      return NO_BYTES
    }
    const code = shapeOf(cursor)
    if (code === shape) {
      return NO_BYTES
    }
    shape = code
    shapeOut.length = 0
    writeAscii(shapeOut, "\x1b[")
    writeNumber(shapeOut, code)
    writeAscii(shapeOut, " q")
    return shapeOut.bytes.slice(0, shapeOut.length)
  }

  function color(value: number, background: boolean) {
    if (value === DEFAULT_COLOR || colors === "none") {
      return
    }
    const isRgb = (value & RGB) !== 0
    const rgb = value & 0xffffff
    if (colors === "truecolor" && isRgb) {
      rgbOut(background ? ";48;2;" : ";38;2;", rgb)
      return
    }
    if (colors === "16") {
      const index = isRgb ? rgbTo16(rgb) : value < 16 ? value : rgbTo16(rgbOfIndex(value))
      writeAscii(out, ";")
      writeNumber(out, (background ? 40 : 30) + (index < 8 ? index : 60 + index - 8))
      return
    }
    writeAscii(out, background ? ";48;5;" : ";38;5;")
    writeNumber(out, isRgb ? rgbTo256(rgb) : value)
  }

  /** Writes the truecolor parameters of a color, `0xrrggbb`, after `prefix`. */
  function rgbOut(prefix: string, rgb: number) {
    writeAscii(out, prefix)
    writeNumber(out, (rgb >> 16) & 0xff)
    writeAscii(out, ";")
    writeNumber(out, (rgb >> 8) & 0xff)
    writeAscii(out, ";")
    writeNumber(out, rgb & 0xff)
  }

  /** A style with its colors in its id: after another, only the color that changed is written. */
  function setPacked(id: number) {
    const fg = packedColor(id, false)
    const bg = packedColor(id, true)
    if (style >= PACKED && colors === "truecolor") {
      const fgChanged = fg !== packedColor(style, false)
      const bgChanged = bg !== packedColor(style, true)
      style = id
      if (fgChanged) {
        rgbOut("\x1b[38;2;", fg)
        if (bgChanged) {
          rgbOut(";48;2;", bg)
        }
      } else {
        rgbOut("\x1b[48;2;", bg)
      }
      writeAscii(out, "m")
      return
    }
    style = id
    writeAscii(out, "\x1b[0")
    color(RGB | fg, false)
    color(RGB | bg, true)
    writeAscii(out, "m")
    if (link) {
      writeAscii(out, "\x1b]8;;\x1b\\")
      link = ""
    }
  }

  function setStyle(id: number) {
    if (id === style) {
      return
    }
    if (id >= PACKED) {
      setPacked(id)
      return
    }
    style = id
    const attrs = styles.attributes[id] ?? 0
    writeAscii(out, "\x1b[0")
    if (attrs & BOLD) {
      writeAscii(out, ";1")
    }
    if (attrs & DIM) {
      writeAscii(out, ";2")
    }
    if (attrs & ITALIC) {
      writeAscii(out, ";3")
    }
    if (attrs & UNDERLINE) {
      writeAscii(out, ";4")
    }
    if (attrs & INVERSE) {
      writeAscii(out, ";7")
    }
    if (attrs & STRIKETHROUGH) {
      writeAscii(out, ";9")
    }
    color(styles.foregrounds[id] ?? DEFAULT_COLOR, false)
    color(styles.backgrounds[id] ?? DEFAULT_COLOR, true)
    writeAscii(out, "m")
    const next = styles.links[id] ?? ""
    if (next !== link) {
      writeAscii(out, "\x1b]8;;")
      writeText(out, next)
      writeAscii(out, "\x1b\\")
      link = next
    }
  }

  /** Ends the link the text is in, so nothing written after it is in it. */
  function endLink() {
    if (link) {
      writeAscii(out, "\x1b]8;;\x1b\\")
      link = ""
      // The style written next writes its link again.
      style = -1
    }
  }

  function moveTo(x: number, y: number) {
    const column = clampCursor(x, frameColumns - 1)
    const line = clampCursor(y, frameRows - 1)
    if (column === cursorX && line === cursorY && placed) {
      return
    }
    if (inline) {
      // Rows up or down from where the cursor is, then the column.
      if (line < cursorY) {
        writeAscii(out, "\x1b[")
        writeNumber(out, cursorY - line)
        writeAscii(out, "A")
      } else if (line > cursorY) {
        writeAscii(out, "\x1b[")
        writeNumber(out, line - cursorY)
        writeAscii(out, "B")
      }
      writeAscii(out, "\x1b[")
      writeNumber(out, column + 1)
      writeAscii(out, "G")
      cursorX = column
      cursorY = line
      placed = true
      return
    }
    writeAscii(out, "\x1b[")
    writeNumber(out, line + 1)
    writeAscii(out, ";")
    writeNumber(out, column + 1)
    writeAscii(out, "H")
    cursorX = column
    cursorY = line
    placed = true
  }

  /**
   * Draws the row's cells that changed: whether it drew any. On a cleared screen a blank cell is
   * already there, so it is left out, which also keeps each line as long as what's on it for a
   * terminal that wraps lines again on a resize.
   */
  function row(next: Cells, y: number) {
    const columns = next.columns
    const start = y * columns
    const before = previous
    if (before !== null && unchanged(next, before, start, start + columns)) {
      return false
    }
    const chars = next.chars
    const cellStyles = next.styles
    const widths = next.widths
    const clusters = next.clusters
    const beforeChars = before === null ? chars : before.chars
    const beforeStyles = before === null ? cellStyles : before.styles
    const beforeWidths = before === null ? widths : before.widths
    const beforeClusters = before === null ? clusters : before.clusters
    let x = 0
    // Unchanged cells are skipped here, in the write walk, instead of being found first: a row's
    // changed extent is not known without scanning for it, and on a row that changed that scan
    // costs more than the walk it would save.
    while (x < columns) {
      if (before !== null) {
        const at = start + x
        const char = chars[at]
        const kept = beforeChars[at]
        if (
          cellStyles[at] === beforeStyles[at] &&
          widths[at] === beforeWidths[at] &&
          (char >= CLUSTER && kept >= CLUSTER
            ? clusters[char - CLUSTER] === beforeClusters[kept - CLUSTER]
            : char === kept)
        ) {
          x++
          continue
        }
      }
      if (widths[start + x] === 0 && x > 0) {
        x--
      }
      while (x < columns) {
        const at = start + x
        const width = widths[at] | 0
        const char = chars[at]
        if (before === null && char === 0x20 && cellStyles[at] === 0) {
          x++
          continue
        }
        if (width !== 0) {
          if (x !== cursorX || y !== cursorY || !placed) {
            moveTo(x, y)
          }
          const id = cellStyles[at] >>> 0
          if (id !== style) {
            setStyle(id)
          }
          if (char >= CLUSTER) {
            const entry = clusters[char - CLUSTER]
            if (entry !== undefined) {
              writeText(out, entry)
            } else {
              writeCodePoint(out, 0xfffd)
            }
          } else if (char > 0x1f && char < 0x7f) {
            if (out.length + 1 > out.bytes.length) {
              room(out, 1)
            }
            out.bytes[out.length++] = char
          } else {
            writeCodePoint(out, char)
          }
          cursorX += width
          if (width === 2 || char >= CLUSTER) {
            placed = false
          }
        }
        x += width > 0 ? width : 1
        if (before === null) {
          continue
        }
        let ahead = 0
        while (ahead < GAP && x + ahead < columns) {
          const later = start + x + ahead
          const now = chars[later]
          const old = beforeChars[later]
          if (cellStyles[later] !== beforeStyles[later] || widths[later] !== beforeWidths[later]) {
            break
          }
          if (
            now >= CLUSTER && old >= CLUSTER
              ? clusters[now - CLUSTER] !== beforeClusters[old - CLUSTER]
              : now !== old
          ) {
            break
          }
          ahead++
        }
        if (ahead === GAP || x + ahead >= columns) {
          x += ahead
          break
        }
      }
    }
    return true
  }

  /**
   * A frame as text: its rows, each without the spaces after it, down to the last that has
   * something on it, and a newline after each.
   */
  function plainFrame(next: Cells) {
    out.length = 0
    trimmed.length = next.rows
    let last = -1
    for (let y = 0; y < next.rows; y++) {
      const line = rowText(next, y).trimEnd()
      trimmed[y] = line
      if (line.length > 0) {
        last = y
      }
    }
    for (let y = 0; y <= last; y++) {
      writeText(out, trimmed[y] ?? "")
      writeAscii(out, "\n")
    }
    return out.bytes.subarray(0, out.length)
  }

  /**
   * The bytes that turn the terminal's screen into `next`, with the cursor at `cursor` (shown)
   * or hidden.
   */
  function render(next: Cells, cursor: Cursor | null = null) {
    if (plain) {
      return plainFrame(next)
    }
    out.length = 0
    writeAscii(out, "\x1b[?2026h\x1b[?25l")
    // Styles start over when their table fills: none of the ids the last frame drew is in the
    // table now, so the screen is drawn whole rather than compared with the last frame.
    const current = styles.generation()
    if (current !== generation) {
      generation = current
      previous = null
    }
    if (inline && printed.length) {
      printAbove()
    }
    frameColumns = next.columns
    frameRows = next.rows
    if (previous === null || previous.columns !== next.columns || previous.rows !== next.rows) {
      previous = null
      style = -1
      if (inline) {
        begin(next.rows)
      } else {
        cursorX = -1
        placed = false
        writeAscii(out, "\x1b[0m\x1b[2J")
      }
    }
    let changed = previous === null
    for (let y = 0; y < next.rows; y++) {
      if (row(next, y)) {
        changed = true
      }
    }
    endLink()
    if (cursor) {
      moveTo(cursor.x, cursor.y)
      writeAscii(out, "\x1b[?25h")
    }
    writeAscii(out, "\x1b[?2026l")
    if (changed) {
      if (previous === null) {
        previous = createCells(next.columns, next.rows)
      }
      previous.chars.set(next.chars)
      previous.styles.set(next.styles)
      previous.widths.set(next.widths)
      const clusters = next.clusters
      const kept = previous.clusters
      const count = clusters.length
      for (let index = 0; index < count; index++) {
        kept[index] = clusters[index]
      }
      kept.length = count
    }
    return out.bytes.subarray(0, out.length)
  }

  /**
   * Inline, draws what was printed where the frame starts, each block's rows under the last,
   * and leaves the cursor on the line under them, where the frame starts again, drawn whole.
   * Each row ends in a newline, which scrolls the screen when the row is at its bottom, so a
   * block taller than the screen goes into the scrollback whole: the cursor never moves up past
   * the frame's first row.
   */
  function printAbove() {
    moveTo(0, 0)
    writeAscii(out, "\x1b[0m\x1b[J")
    for (const cells of printed) {
      frameColumns = cells.columns
      frameRows = cells.rows
      previous = null
      style = -1
      for (let y = 0; y < cells.rows; y++) {
        // The cursor is on row `y`'s line: drawing it moves only along that line.
        cursorX = 0
        cursorY = y
        placed = true
        row(cells, y)
        endLink()
        writeAscii(out, "\x1b[0m\r\n")
        // The reset ends the row's style: the next row writes its own again.
        style = -1
      }
    }
    cursorX = 0
    cursorY = 0
    placed = true
    printed.length = 0
    previous = null
  }

  /**
   * The text of every row of `cells`, each without its trailing spaces and ending in a newline,
   * blank rows included: what a plain app writes for printed rows.
   */
  function plainRows(cells: Cells) {
    out.length = 0
    for (let y = 0; y < cells.rows; y++) {
      writeText(out, rowText(cells, y).trimEnd())
      writeAscii(out, "\n")
    }
    return out.bytes.subarray(0, out.length)
  }

  /**
   * Inline, puts `cells` above the frame, into the terminal's scrollback, when the next frame is
   * drawn: drawn once, they stay as a command's output does. Their styles are this renderer's.
   */
  function print(cells: Cells) {
    if (inline && !plain && cells.rows > 0) {
      printed.push(cells)
    }
  }

  /**
   * Inline, clears the frame's rows from its first down, and makes room for `rows` of them: the
   * terminal scrolls what's above when the frame starts too near the bottom.
   */
  function begin(rows: number) {
    moveTo(0, 0)
    writeAscii(out, "\x1b[0m\x1b[J")
    if (rows > 1) {
      for (let line = 1; line < rows; line++) {
        writeAscii(out, "\n")
      }
      writeAscii(out, "\x1b[")
      writeNumber(out, rows - 1)
      writeAscii(out, "A")
    }
    cursorX = 0
    cursorY = 0
    placed = true
  }

  /**
   * Inline, the bytes that leave the last frame on screen and put the cursor on the line under
   * it, as a command's output would: the blank rows at its bottom are cleared, so a frame drawn
   * shorter at its end, like a prompt's answer, takes only its own lines.
   */
  function leave() {
    if (plain) {
      return new Uint8Array(0)
    }
    out.length = 0
    endLink()
    resetShape()
    let rows = 0
    if (previous !== null) {
      for (let y = previous.rows - 1; y >= 0 && rows === 0; y--) {
        const at = y * previous.columns
        for (let x = 0; x < previous.columns; x++) {
          if (previous.chars[at + x] !== 0x20 || previous.styles[at + x] !== 0) {
            rows = y + 1
            break
          }
        }
      }
    }
    if (rows > 0) {
      moveTo(0, rows - 1)
      writeAscii(out, "\x1b[0m\r\n")
    } else {
      moveTo(0, 0)
    }
    writeAscii(out, "\x1b[0m\x1b[J\x1b[?25h")
    previous = null
    style = -1
    cursorX = -1
    cursorY = 0
    placed = false
    return out.bytes.subarray(0, out.length)
  }

  /** Draws everything next time: after the terminal was cleared, or the colors changed. */
  function invalidate() {
    previous = null
  }

  /**
   * The bytes that give back a cursor shape the app set, for a fullscreen screen that `leave`
   * doesn't end itself. Empty when no shape was set.
   */
  function shapeReset() {
    if (shape === 0) {
      return new Uint8Array(0)
    }
    out.length = 0
    resetShape()
    return out.bytes.subarray(0, out.length)
  }

  /**
   * After the terminal changed size: draws everything next time. Inline, it also works out
   * where the frame starts now, as a terminal that wraps its lines again at the new width has
   * moved them: each row longer than the new width takes more rows.
   */
  function resize(columns: number) {
    if (inline && previous !== null && columns > 0 && columns !== previous.columns) {
      let above = 0
      for (let y = 0; y < cursorY && y < previous.rows; y++) {
        above += Math.max(1, Math.ceil(lengthOf(previous, y) / columns))
      }
      if (cursorY < previous.rows) {
        above += Math.floor(Math.min(Math.max(0, cursorX), lengthOf(previous, cursorY)) / columns)
      }
      cursorY = above
      cursorX = -1
      placed = false
    }
    previous = null
  }

  return { invalidate, leave, plainRows, print, render, resize, shapeBytes, shapeReset }
}

/**
 * The color depth the environment asks for: `NO_COLOR`, `COLORTERM` and `TERM`.
 * @experimental
 */
function colorDepthOf(env: Record<string, string | undefined>): ColorDepth {
  if (env.NO_COLOR) {
    return "none"
  }
  const colorterm = env.COLORTERM ?? ""
  if (colorterm === "truecolor" || colorterm === "24bit") {
    return "truecolor"
  }
  if ((env.TERM ?? "").includes("256color")) {
    return "256"
  }
  return "16"
}

export { type ColorDepth, colorDepthOf, createRenderer, type RendererOptions }
