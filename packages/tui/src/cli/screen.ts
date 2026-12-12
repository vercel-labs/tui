import {
  type Cells,
  clusterAt,
  clusterEnd,
  clusterWidth,
  type Color,
  type Rect,
  setCell,
  type Styles,
  write,
} from "../index.ts"

const BOLD = 1
const DIM = 2
const ITALIC = 4
const UNDERLINE = 8
const INVERSE = 16
const STRIKETHROUGH = 32

// A color as a screen keeps it: -1 for the default, a palette index, or RGB with the color in it.
const DEFAULT = -1
const RGB = 0x1000000

const ESC = 0x1b
const SPACE = 0x20
// A cell's text is a code point, 0 for the right half of a wide one, or -1 for a cluster kept
// in `clusters`.
const CONTINUATION = 0
const CLUSTER = -1

function colorInput(color: number): Color {
  if (color < 0) {
    return "default"
  }
  if (color < RGB) {
    return color
  }
  return `#${(color & 0xffffff).toString(16).padStart(6, "0")}`
}

/**
 * A terminal's screen, from the bytes an app writes to one: text, colors, cursor moves and
 * erasing. It keeps what the launcher needs to show an example running in a pane, and leaves out
 * the rest: modes, the mouse, images, and anything the terminal would answer.
 * @internal
 */
function createScreen(columns: number, rows: number) {
  const width = Math.max(1, columns | 0)
  const height = Math.max(1, rows | 0)
  const size = width * height
  const chars = new Int32Array(size).fill(SPACE)
  const foregrounds = new Int32Array(size).fill(DEFAULT)
  const backgrounds = new Int32Array(size).fill(DEFAULT)
  const attributes = new Uint8Array(size)
  const clusters = new Map<number, string>()
  const decoder = new TextDecoder()
  // What's left of a sequence that a chunk ended in the middle of.
  let carry = ""
  let x = 0
  let y = 0
  // The cursor is past the last column: the next character starts the next row.
  let wrapping = false
  let fg = DEFAULT
  let bg = DEFAULT
  let attrs = 0
  let savedX = 0
  let savedY = 0
  // Whether anything has shown on the screen yet: a character other than a space, or a color.
  let painted = false
  // The style ids of the frame last drawn into, by attributes and then both colors.
  let styled: Styles | null = null
  let ids: Map<number, number>[] = []

  /** Blanks the other half of a wide character that writing over `at` breaks, as `cells` does. */
  function release(at: number) {
    const start = at - (at % width)
    const code = chars[at] ?? SPACE
    if (code === CONTINUATION && at > start) {
      chars[at - 1] = SPACE
      clusters.delete(at - 1)
    } else if (code !== CONTINUATION && at + 1 < start + width && chars[at + 1] === CONTINUATION) {
      chars[at + 1] = SPACE
      clusters.delete(at + 1)
    }
  }

  function blank(from: number, to: number) {
    if (to > from) {
      // A wide character keeps both its cells or neither: erasing one half erases the other, and
      // the styles of the half not named go with it.
      if (chars[from] === CONTINUATION && from % width !== 0) {
        from--
      }
      if (to < size && chars[to] === CONTINUATION && to % width !== 0) {
        to++
      }
      if (bg !== DEFAULT) {
        painted = true
      }
    }
    chars.fill(SPACE, from, to)
    foregrounds.fill(DEFAULT, from, to)
    backgrounds.fill(bg, from, to)
    attributes.fill(0, from, to)
    if (clusters.size) {
      for (const at of clusters.keys()) {
        if (at >= from && at < to) {
          clusters.delete(at)
        }
      }
    }
  }

  /** Moves the rows from `top` down up by `count`, and blanks what that leaves at the bottom. */
  function scroll(count: number) {
    const lines = Math.min(height, count)
    const moved = lines * width
    chars.copyWithin(0, moved)
    foregrounds.copyWithin(0, moved)
    backgrounds.copyWithin(0, moved)
    attributes.copyWithin(0, moved)
    if (clusters.size) {
      const kept = [...clusters].filter(([at]) => at >= moved)
      clusters.clear()
      for (const [at, value] of kept) {
        clusters.set(at - moved, value)
      }
    }
    blank(size - moved, size)
  }

  function lineFeed() {
    wrapping = false
    if (y === height - 1) {
      scroll(1)
    } else {
      y++
    }
  }

  function put(text: string, start: number, end: number, cellWidth: number) {
    if (cellWidth <= 0) {
      return
    }
    if (wrapping || x + cellWidth > width) {
      x = 0
      lineFeed()
    }
    const at = y * width + x
    const first = text.codePointAt(start) ?? SPACE
    const single = start + (first > 0xffff ? 2 : 1) === end
    // Each half of a wide character it writes over goes with the other.
    release(at)
    if (cellWidth === 2 && x + 1 < width) {
      release(at + 1)
    }
    if (clusters.size) {
      clusters.delete(at)
      if (cellWidth === 2 && x + 1 < width) {
        clusters.delete(at + 1)
      }
    }
    if (single) {
      chars[at] = first
    } else {
      chars[at] = CLUSTER
      clusters.set(at, text.slice(start, end))
    }
    foregrounds[at] = fg
    backgrounds[at] = bg
    attributes[at] = attrs
    if (first !== SPACE || bg !== DEFAULT || (attrs & INVERSE) !== 0) {
      painted = true
    }
    if (cellWidth === 2 && x + 1 < width) {
      chars[at + 1] = CONTINUATION
      foregrounds[at + 1] = fg
      backgrounds[at + 1] = bg
      attributes[at + 1] = attrs
    }
    x += cellWidth
    if (x >= width) {
      x = width - 1
      wrapping = true
    }
  }

  function moveTo(column: number, row: number) {
    x = Math.max(0, Math.min(width - 1, column))
    y = Math.max(0, Math.min(height - 1, row))
    wrapping = false
  }

  function erase(mode: number, line: boolean) {
    const at = y * width + x
    const rowStart = y * width
    if (line) {
      if (mode === 0) {
        blank(at, rowStart + width)
      } else if (mode === 1) {
        blank(rowStart, at + 1)
      } else {
        blank(rowStart, rowStart + width)
      }
      return
    }
    if (mode === 0) {
      blank(at, size)
    } else if (mode === 1) {
      blank(0, at + 1)
    } else {
      blank(0, size)
    }
  }

  /** A color after 38 or 48: `5;n` or `2;r;g;b`. Returns how many parameters it took. */
  function extended(params: readonly number[], index: number, background: boolean) {
    const kind = params[index + 1]
    let color = DEFAULT
    let taken = 1
    if (kind === 5) {
      color = Math.max(0, Math.min(255, params[index + 2] ?? 0))
      taken = 2
    } else if (kind === 2) {
      const red = (params[index + 2] ?? 0) & 0xff
      const green = (params[index + 3] ?? 0) & 0xff
      const blue = (params[index + 4] ?? 0) & 0xff
      color = RGB | (red << 16) | (green << 8) | blue
      taken = 4
    }
    if (background) {
      bg = color
    } else {
      fg = color
    }
    return taken
  }

  function sgr(params: readonly number[]) {
    if (params.length === 0) {
      fg = DEFAULT
      bg = DEFAULT
      attrs = 0
      return
    }
    for (let index = 0; index < params.length; index++) {
      const code = params[index] ?? 0
      if (code === 0) {
        fg = DEFAULT
        bg = DEFAULT
        attrs = 0
      } else if (code === 1) {
        attrs |= BOLD
      } else if (code === 2) {
        attrs |= DIM
      } else if (code === 3) {
        attrs |= ITALIC
      } else if (code === 4) {
        attrs |= UNDERLINE
      } else if (code === 7) {
        attrs |= INVERSE
      } else if (code === 9) {
        attrs |= STRIKETHROUGH
      } else if (code === 22) {
        attrs &= ~(BOLD | DIM)
      } else if (code === 23) {
        attrs &= ~ITALIC
      } else if (code === 24) {
        attrs &= ~UNDERLINE
      } else if (code === 27) {
        attrs &= ~INVERSE
      } else if (code === 29) {
        attrs &= ~STRIKETHROUGH
      } else if (code >= 30 && code <= 37) {
        fg = code - 30
      } else if (code === 38) {
        index += extended(params, index, false)
      } else if (code === 39) {
        fg = DEFAULT
      } else if (code >= 40 && code <= 47) {
        bg = code - 40
      } else if (code === 48) {
        index += extended(params, index, true)
      } else if (code === 49) {
        bg = DEFAULT
      } else if (code >= 90 && code <= 97) {
        fg = code - 90 + 8
      } else if (code >= 100 && code <= 107) {
        bg = code - 100 + 8
      }
    }
  }

  function csi(final: string, params: readonly number[], marked: boolean) {
    const first = params[0] ?? 0
    const count = Math.max(1, first)
    if (marked) {
      // The alternate screen starts empty.
      if ((final === "h" || final === "l") && params.includes(1049)) {
        blank(0, size)
        moveTo(0, 0)
      }
      return
    }
    if (final === "m") {
      sgr(params)
    } else if (final === "H" || final === "f") {
      moveTo(Math.max(1, params[1] ?? 1) - 1, count - 1)
    } else if (final === "A") {
      moveTo(x, y - count)
    } else if (final === "B" || final === "e") {
      moveTo(x, y + count)
    } else if (final === "C" || final === "a") {
      moveTo(x + count, y)
    } else if (final === "D") {
      moveTo(x - count, y)
    } else if (final === "E") {
      moveTo(0, y + count)
    } else if (final === "F") {
      moveTo(0, y - count)
    } else if (final === "G" || final === "`") {
      moveTo(count - 1, y)
    } else if (final === "d") {
      moveTo(x, count - 1)
    } else if (final === "J") {
      erase(first, false)
    } else if (final === "K") {
      erase(first, true)
    } else if (final === "X") {
      const at = y * width + x
      blank(at, Math.min(at + count, (y + 1) * width))
    } else if (final === "S") {
      scroll(count)
    } else if (final === "s") {
      savedX = x
      savedY = y
    } else if (final === "u") {
      moveTo(savedX, savedY)
    }
  }

  /**
   * Reads one escape sequence starting at `index`, an ESC. Returns the index after it, or -1 when
   * the text ends before the sequence does.
   */
  function escape(text: string, index: number) {
    if (index + 1 >= text.length) {
      return -1
    }
    const kind = text[index + 1]
    if (kind === "[") {
      let at = index + 2
      let marked = false
      const params: number[] = []
      let value = -1
      for (; at < text.length; at++) {
        const code = text.charCodeAt(at)
        if (code >= 0x30 && code <= 0x39) {
          value = Math.max(0, value) * 10 + (code - 0x30)
        } else if (code === 0x3b || code === 0x3a) {
          params.push(Math.max(0, value))
          value = -1
        } else if (code >= 0x3c && code <= 0x3f) {
          marked = true
        } else if (code >= 0x40 && code <= 0x7e) {
          if (value >= 0) {
            params.push(value)
          }
          csi(text[at] ?? "", params, marked)
          return at + 1
        } else if (code < 0x20 || code > 0x7e) {
          // Not a sequence a terminal knows: what follows is read as text.
          return at
        } else {
          // An intermediate byte, as in `CSI 2 SP q`: the sequence is one this screen leaves out.
          marked = true
        }
      }
      return -1
    }
    if (kind === "]" || kind === "P" || kind === "_" || kind === "^" || kind === "X") {
      // A string for the terminal: a title, a link, the clipboard, an image. It ends at BEL or ST.
      for (let at = index + 2; at < text.length; at++) {
        const code = text.charCodeAt(at)
        if (code === 0x07) {
          return at + 1
        }
        if (code === ESC) {
          if (at + 1 >= text.length) {
            return -1
          }
          if (text[at + 1] === "\\") {
            return at + 2
          }
        }
      }
      return -1
    }
    if (kind === "(" || kind === ")" || kind === "#" || kind === "%") {
      return index + 2 < text.length ? index + 3 : -1
    }
    if (kind === "7") {
      savedX = x
      savedY = y
    } else if (kind === "8") {
      moveTo(savedX, savedY)
    } else if (kind === "M") {
      moveTo(x, y - 1)
    } else if (kind === "c") {
      fg = DEFAULT
      bg = DEFAULT
      attrs = 0
      blank(0, size)
      moveTo(0, 0)
    }
    return index + 2
  }

  function feed(text: string) {
    let index = 0
    const length = text.length
    while (index < length) {
      const code = text.charCodeAt(index)
      if (code === ESC) {
        const next = escape(text, index)
        if (next < 0) {
          carry = text.slice(index)
          return
        }
        index = next
      } else if (code === 0x0a || code === 0x0b || code === 0x0c) {
        // A terminal's line discipline starts the next line at its first column.
        x = 0
        lineFeed()
        index++
      } else if (code === 0x0d) {
        x = 0
        wrapping = false
        index++
      } else if (code === 0x08) {
        moveTo(x - 1, y)
        index++
      } else if (code === 0x09) {
        moveTo((x | 7) + 1, y)
        index++
      } else if (code < 0x20 || code === 0x7f) {
        index++
      } else if (code < 0x7f && (index + 1 >= length || text.charCodeAt(index + 1) < 0x80)) {
        put(text, index, index + 1, 1)
        index++
      } else {
        const packed = clusterAt(text, index)
        const end = Math.max(index + 1, clusterEnd(packed))
        // A cluster that reaches the end of the chunk may go on in the next one.
        if (end >= length && length - index < 32 && !flushing) {
          carry = text.slice(index)
          return
        }
        put(text, index, end, clusterWidth(packed))
        index = end
      }
    }
  }

  // Whether what's fed now is all there is: a cluster at its end is then whole.
  let flushing = false

  function styleOf(styles: Styles, at: number) {
    const cellAttrs = attributes[at] ?? 0
    const cellFg = foregrounds[at] ?? DEFAULT
    const cellBg = backgrounds[at] ?? DEFAULT
    if (cellAttrs === 0 && cellFg === DEFAULT && cellBg === DEFAULT) {
      return 0
    }
    // Two true colors and nothing else are kept in the id itself: a shader's cells, which change
    // every frame, add no styles.
    if (cellAttrs === 0 && cellFg >= RGB && cellBg >= RGB) {
      return styles.rgb(cellFg & 0xffffff, cellBg & 0xffffff)
    }
    let table = ids[cellAttrs]
    if (!table) {
      table = new Map()
      ids[cellAttrs] = table
    }
    const key = (cellFg + 1) * 0x4000000 + (cellBg + 1)
    let id = table.get(key)
    if (id === undefined) {
      id = styles.style({
        fg: colorInput(cellFg),
        bg: colorInput(cellBg),
        bold: (cellAttrs & BOLD) !== 0,
        dim: (cellAttrs & DIM) !== 0,
        italic: (cellAttrs & ITALIC) !== 0,
        underline: (cellAttrs & UNDERLINE) !== 0,
        inverse: (cellAttrs & INVERSE) !== 0,
        strikethrough: (cellAttrs & STRIKETHROUGH) !== 0,
      })
      table.set(key, id)
    }
    return id
  }

  return {
    columns: width,
    rows: height,
    /** How many times `write` has changed the screen: 0 until the app draws. */
    writes: 0,
    /** Whether the app has put anything visible on the screen yet: until then it looks empty. */
    get painted() {
      return painted
    },
    /** Takes the bytes an app wrote to its terminal. */
    write(bytes: Uint8Array | string) {
      const text = typeof bytes === "string" ? bytes : decoder.decode(bytes, { stream: true })
      if (text.length === 0) {
        return
      }
      const all = carry + text
      carry = ""
      feed(all)
      this.writes++
    },
    /** Reads what a chunk left unfinished as it is: the app has stopped writing. */
    end() {
      if (carry) {
        const rest = carry
        carry = ""
        flushing = true
        feed(rest)
        flushing = false
        carry = ""
      }
    },
    /** A row as text, without the spaces after it. */
    row(index: number) {
      let out = ""
      for (let column = 0; column < width; column++) {
        const at = index * width + column
        const code = chars[at] ?? SPACE
        if (code === CLUSTER) {
          out += clusters.get(at) ?? " "
        } else if (code !== CONTINUATION) {
          out += String.fromCodePoint(code)
        }
      }
      return out.trimEnd()
    },
    /** Draws the screen from its row `top` into `cells` at `rect`'s top left, as far as both reach. */
    draw(cells: Cells, styles: Styles, rect: Rect, top: number = 0) {
      if (styled !== styles) {
        styled = styles
        ids = []
      }
      const across = Math.min(width, rect.columns)
      const down = Math.min(height - top, rect.rows)
      for (let row = 0; row < down; row++) {
        for (let column = 0; column < across; column++) {
          const at = (top + row) * width + column
          const code = chars[at] ?? SPACE
          if (code === CONTINUATION) {
            continue
          }
          const style = styleOf(styles, at)
          const wide = column + 1 < width && chars[at + 1] === CONTINUATION
          if (code !== CLUSTER && !wide) {
            setCell(cells, rect.x + column, rect.y + row, code, style)
            continue
          }
          // A wide character the pane cuts in half is left out.
          const value = code === CLUSTER ? (clusters.get(at) ?? " ") : String.fromCodePoint(code)
          setCell(cells, rect.x + column, rect.y + row, SPACE, style)
          write(cells, rect.x + column, rect.y + row, value, style, rect.x + across)
        }
      }
    },
  }
}

/** @internal */
type Screen = ReturnType<typeof createScreen>

export { createScreen, type Screen }
