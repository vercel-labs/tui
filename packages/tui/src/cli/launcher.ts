import { readFileSync } from "node:fs"
import {
  type ColorDepth,
  colorDepthOf,
  drawBox,
  easeInOut,
  type Frame,
  type Key,
  matchesShortcut,
  mergeStyles,
  paint,
  type Rect,
  runApp,
  scrollIntoView,
  type StyleInput,
  text,
  truncate,
  widthOf,
  wrap,
} from "../index.ts"
import { type ExampleInfo, titleOf } from "./examples.ts"
import { packageVersion } from "./files.ts"
import { type FuzzyMatch, fuzzyMatch } from "./fuzzy.ts"
import { backgroundOf, geistPalette, type Palette, terminalPalette } from "./palette.ts"
import { createPreviews, type Previews } from "./preview.ts"
import { removeExamples, runExample } from "./run.ts"

/** A launcher's state after a frame: undefined while it runs, null when it quits, or a name. @internal */
interface Launcher {
  view: (frame: Frame) => void
  keys: (key: Key, frame: Frame) => boolean
  result: () => string | null | undefined
  /** Stops the example in the preview pane. */
  close: () => void
}

/** What the launcher keeps from one showing to the next, around an example's run. @internal */
interface LauncherSession {
  /** The example the keys were on. */
  selected: string
  /** What was typed into the filter. */
  query: string
  /** How many times the launcher has been shown. */
  shown: number
}

/** @internal */
interface LauncherOptions {
  /** Runs the example the keys are on in the preview pane. Off unless asked for. */
  preview?: boolean
  /** Where it was left, when it's shown again after an example's run. */
  session?: LauncherSession
  /** The colors the terminal shows; read from the environment by default. */
  colors?: ColorDepth
  /** The time in milliseconds, for telling a double click; `performance.now` by default. */
  clock?: () => number
}

// "tui" as Geist Pixel Square draws it, one character a pixel, two pixels to a cell, one above
// the other.
const WORDMARK = [
  "...........................##...",
  "...........................##...",
  "..##.......................##...",
  "..##............................",
  "..##............................",
  "########...##......##...#####...",
  "########...##......##...#####...",
  "..##.......##......##......##...",
  "..##.......##......##......##...",
  "..##.......##......##......##...",
  "..##.......##......##......##...",
  "..##.......##......##......##...",
  "..##.......##......##......##...",
  "..##.......##......##......##...",
  "..##.......##......##......##...",
  "..##.......##......##......##...",
  "..##.......###....###......##...",
  "...#####....######.##...########",
  "....####.....####..##...########",
  "................................",
]
// The same letters at half the size, for a terminal with fewer rows: each stroke is one pixel.
const SMALL_WORDMARK = [
  ".#...........#..",
  ".#..............",
  "####..#...#..##.",
  ".#....#...#...#.",
  ".#....#...#...#.",
  ".#....#...#...#.",
  ".#....#...#...#.",
  ".#....#...#...#.",
  "..##...####..###",
  "................",
]
const TAGLINE = "Fast terminal apps in TypeScript, compiled to native with scriptc"
// How long the light takes to cross the wordmark when the launcher opens, in milliseconds.
const SHEEN = 1100

// Two panes from this many columns.
const WIDE = 96
// Two clicks on a row within this many milliseconds run it.
const DOUBLE_CLICK = 400

// An import of names from the library, as the examples write it.
const LIBRARY_IMPORT = /import\s*\{([^}]*)\}\s*from\s*"[^"]*packages\/tui\/src\/[^"]*"/g
const EVERYWHERE = new Set([
  "runApp",
  "text",
  "matchesShortcut",
  "split",
  "inset",
  "center",
  "paint",
])

/** A row of the list: a group's name, a gap between groups, or an example. */
type Row =
  | { kind: "group"; label: string }
  | { kind: "gap" }
  | { kind: "item"; index: number; example: ExampleInfo; match: FuzzyMatch | null }

/** What a file's source says about an example: its length, and what it imports from tui. */
interface SourceFacts {
  lines: number
  uses: string[]
}

function inside(rect: Rect, x: number, y: number) {
  return x >= rect.x && y >= rect.y && x < rect.x + rect.columns && y < rect.y + rect.rows
}

/** How the top of the left column is laid out: its wordmark, and its lines of text. */
interface Header {
  /** The wordmark's pixels, or null for the name as text. */
  pixels: readonly string[] | null
  /** The tagline, wrapped to the column. */
  tagline: string[]
  /** The rows the header takes, with the blank row after it. */
  rows: number
}

/** The tagline in `columns`: on one line, or else broken at its comma where both halves fit. */
function taglineFor(columns: number) {
  const comma = TAGLINE.indexOf(", ")
  const halves = [TAGLINE.slice(0, comma + 1), TAGLINE.slice(comma + 2)]
  if (widthOf(TAGLINE) > columns && halves.every((half) => widthOf(half) <= columns)) {
    return halves
  }
  return wrap(TAGLINE, columns).slice(0, 2)
}

/**
 * The header for a column of `columns` in a screen of `rows`: the font's own pixels where that
 * leaves the list a dozen rows, the small wordmark where it leaves five, and otherwise the
 * name as text on one line.
 * @internal
 */
function headerFor(columns: number, rows: number): Header {
  const tagline = taglineFor(Math.max(1, columns - 4))
  // Under the header: the filter and its blank row, and the footer and its blank row.
  const rest = 4
  for (const [pixels, least] of [
    [WORDMARK, 12],
    [SMALL_WORDMARK, 5],
  ] as const) {
    // A blank row, the wordmark, a blank row, the tagline, the version, a blank row.
    const taken = 1 + pixels.length / 2 + 1 + tagline.length + 1 + 1
    if (columns >= (pixels[0]?.length ?? 0) + 4 && rows - taken - rest >= least) {
      return { pixels, tagline, rows: taken }
    }
  }
  return { pixels: null, tagline, rows: rows >= 10 ? 2 : 1 }
}

/** The line after an example's title: its few words, or its whole line where most of one fits. */
function aboutOf(example: ExampleInfo, room: number) {
  return example.brief && room < 64 ? example.brief : example.description
}

/** The selected example, running, in a box with its name. */
function drawPreview(
  frame: Frame,
  example: ExampleInfo,
  rect: Rect,
  shown: Previews,
  palette: Palette,
) {
  const border = frame.styles.style(palette.border)
  const box = drawBox(frame.cells, rect, { style: border })
  if (box.columns < 8 || box.rows < 3) {
    text(frame, rect.x + 2, rect.y, ` ${example.title} `, palette.strong, rect)
    shown.stop()
    return
  }
  shown.show(example.name, box.columns, box.rows, example.header)
  const current = shown.current()
  const mine = current !== null && current.name === example.name
  // An example that quit without showing anything says so, rather than leaving the one before.
  const nothing = mine && current.state === "ended" && !current.screen.painted
  // Until the example shows something, the pane keeps what the one before it drew last.
  const drawn = mine && current.screen.painted ? current : nothing ? null : shown.last()
  const fits =
    drawn !== null &&
    drawn.screen.columns === box.columns &&
    drawn.screen.rows === box.rows + drawn.header
  // The name over the pane is the one whose picture it shows, so the two change together.
  const title = fits && drawn.name !== example.name ? titleOf(drawn.name) : example.title
  text(frame, rect.x + 2, rect.y, ` ${title} `, palette.strong, rect)
  if (fits) {
    drawn.screen.draw(frame.cells, frame.styles, box, drawn.header)
  } else if (nothing) {
    const none = "It drew nothing here."
    const x = box.x + ((box.columns - none.length) >> 1)
    text(frame, x, box.y + (box.rows >> 1), none, palette.faint, box)
  }
}

/**
 * The example launcher, drawn with tui itself: the examples in groups, a filter that matches as
 * it's typed, and a pane with the selected example running in it. Enter or a double click picks
 * one, a click selects, and the wheel scrolls the list. Escape clears the filter, then quits;
 * Ctrl+C quits.
 * @internal
 */
function createLauncher(
  examples: readonly ExampleInfo[],
  onDone?: (name: string | null) => void,
  options: LauncherOptions = {},
): Launcher {
  const version = packageVersion()
  const depth = options.colors ?? colorDepthOf(process.env)
  const clock = options.clock ?? (() => performance.now())
  const session = options.session
  const intro = !session || session.shown === 0
  const titleColumns = Math.max(0, ...examples.map((example) => widthOf(example.title)))
  // The list's width beside the preview: room for every title and its few words.
  const listWidth =
    3 + titleColumns + 2 + Math.max(0, ...examples.map((example) => widthOf(example.brief))) + 3
  const facts = new Map<string, SourceFacts>()
  let host: Frame | null = null
  const previews: Previews | null = options.preview ? createPreviews(() => host?.redraw()) : null
  // The terminal's own colors until it says whether its background is dark or light.
  let palette = terminalPalette
  let query = session?.query ?? ""
  let rows: Row[] = []
  let count = 0
  let selected = 0
  let offset = 0
  // Whether the list scrolls to keep the selection on the screen: until the wheel moves it.
  let following = true
  // Where the list was last drawn, for the mouse.
  let listRect: Rect = { x: 0, y: 0, columns: 0, rows: 0 }
  // The example last clicked and when, for a double click.
  let clicked = -1
  let clickedAt = 0
  let result: string | null | undefined
  let closed = false

  function arrange() {
    rows = []
    const needle = query.trim()
    if (needle === "") {
      let group = ""
      examples.forEach((example, index) => {
        if (example.group !== group) {
          if (rows.length) {
            rows.push({ kind: "gap" })
          }
          group = example.group
          rows.push({ kind: "group", label: group })
        }
        rows.push({ kind: "item", index, example, match: null })
      })
      count = examples.length
      return
    }
    const found: { example: ExampleInfo; match: FuzzyMatch | null; score: number }[] = []
    for (const example of examples) {
      const title = fuzzyMatch(example.title, needle) ?? fuzzyMatch(example.name, needle)
      if (title) {
        found.push({ example, match: fuzzyMatch(example.title, needle), score: title.score + 100 })
        continue
      }
      const about = fuzzyMatch(`${example.group} ${example.description}`, needle)
      // Loose letters scattered over a sentence match nearly anything: only close ones count.
      if (about && about.score > needle.length * 3) {
        found.push({ example, match: null, score: about.score })
      }
    }
    found.sort((a, b) => b.score - a.score)
    found.forEach((entry, index) => {
      rows.push({ kind: "item", index, example: entry.example, match: entry.match })
    })
    count = found.length
  }

  function itemAt(index: number) {
    for (const row of rows) {
      if (row.kind === "item" && row.index === index) {
        return row
      }
    }
    return null
  }

  function rowOf(index: number) {
    return rows.findIndex((row) => row.kind === "item" && row.index === index)
  }

  function select(index: number) {
    selected = Math.max(0, Math.min(count - 1, index))
    following = true
  }

  function retarget(next: string) {
    query = next
    arrange()
    selected = 0
    offset = 0
    following = true
    clicked = -1
  }

  arrange()
  if (session?.selected) {
    const at = rows.findIndex((row) => row.kind === "item" && row.example.name === session.selected)
    const row = rows[at]
    if (row?.kind === "item") {
      selected = row.index
    }
  }

  function finish(name: string | null) {
    if (result !== undefined) {
      return
    }
    result = name
    if (session) {
      session.selected = itemAt(selected)?.example.name ?? session.selected
      session.query = query
      session.shown++
    }
    close()
    onDone?.(name)
  }

  /** Stops the example in the pane, for good: a frame drawn after this starts none. */
  function close() {
    closed = true
    previews?.stop()
  }

  function factsOf(example: ExampleInfo) {
    const known = facts.get(example.name)
    if (known) {
      return known
    }
    const read: SourceFacts = { lines: 0, uses: [] }
    try {
      const source = readFileSync(example.file, "utf8")
      read.lines = source.split("\n").length - (source.endsWith("\n") ? 1 : 0)
      const names = new Set<string>()
      for (const found of source.matchAll(LIBRARY_IMPORT)) {
        for (const part of (found[1] ?? "").split(",")) {
          const name = part.trim()
          if (name && !name.startsWith("type ")) {
            names.add(name.split(/\s+/)[0] ?? name)
          }
        }
      }
      // What nearly every example imports goes last: the rest says what this one is about.
      read.uses = [
        ...[...names].filter((name) => !EVERYWHERE.has(name)),
        ...[...names].filter((name) => EVERYWHERE.has(name)),
      ]
    } catch {
      // The detail goes without them.
    }
    facts.set(example.name, read)
    return read
  }

  function move(key: Key, page: number) {
    let next = selected
    if (key.name === "up" || matchesShortcut(key, "ctrl+p")) {
      next -= 1
    } else if (key.name === "down" || matchesShortcut(key, "ctrl+n")) {
      next += 1
    } else if (key.name === "home") {
      next = 0
    } else if (key.name === "end") {
      next = count - 1
    } else if (key.name === "pageup") {
      next -= page
    } else if (key.name === "pagedown") {
      next += page
    } else {
      return false
    }
    select(next)
    return true
  }

  /** The example drawn on a row of the screen, or -1. */
  function exampleAt(x: number, y: number) {
    if (!inside(listRect, x, y)) {
      return -1
    }
    const row = rows[offset + y - listRect.y]
    return row?.kind === "item" ? row.index : -1
  }

  /** The wheel scrolls the list, a click selects a row, and a second click on it runs it. */
  function mouse(key: Key) {
    const event = key.mouse
    if (!event) {
      return false
    }
    if (event.action === "scroll-up" || event.action === "scroll-down") {
      // Over the list only: the preview and the rest take no wheel.
      if (inside(listRect, event.x, event.y) && rows.length > listRect.rows) {
        const most = rows.length - listRect.rows
        offset = Math.max(0, Math.min(most, offset + (event.action === "scroll-up" ? -1 : 1)))
        following = false
      }
      return true
    }
    if (event.action === "press" && event.button === "left") {
      const index = exampleAt(event.x, event.y)
      if (index < 0) {
        clicked = -1
        return true
      }
      const now = clock()
      if (index === clicked && now - clickedAt <= DOUBLE_CLICK) {
        selected = index
        finish(itemAt(index)?.example.name ?? null)
        return true
      }
      // The row is on the screen: the list stays where the wheel left it.
      selected = index
      clicked = index
      clickedAt = now
    }
    return true
  }

  /** The wordmark, with a light that crosses it once as the launcher first opens. */
  function drawWordmark(frame: Frame, pixels: readonly string[], x: number, y: number) {
    const columns = pixels[0]?.length ?? 0
    const lit = intro && frame.time < SHEEN
    // The light's middle, in columns, from before the first to past the last.
    const at = lit ? easeInOut(frame.time / SHEEN) * (columns + 12) - 6 : 0
    const plain = frame.styles.style(palette.strong)
    const bright = frame.styles.style(palette.sheen)
    for (let row = 0; row < pixels.length / 2; row++) {
      const upper = pixels[row * 2] ?? ""
      const lower = pixels[row * 2 + 1] ?? ""
      for (let column = 0; column < columns; column++) {
        const top = upper[column] === "#"
        const bottom = lower[column] === "#"
        if (!top && !bottom) {
          continue
        }
        const near = lit && Math.abs(column - at) < 3
        const block = top && bottom ? "█" : top ? "▀" : "▄"
        text(frame, x + column, y + row, block, near ? bright : plain)
      }
    }
    if (lit) {
      frame.animate()
    }
  }

  /** Draws the left column's header, which stays while the list scrolls. */
  function drawHeader(frame: Frame, header: Header, columns: number) {
    const about = `${version ? `v${version} · ` : ""}${examples.length} examples`
    if (!header.pixels) {
      const end = text(frame, 2, 0, "tui", palette.strong)
      if (columns - end - 4 >= widthOf(about)) {
        text(frame, columns - 2 - widthOf(about), 0, about, palette.faint)
      }
      return
    }
    drawWordmark(frame, header.pixels, 2, 1)
    const clip = { x: 2, y: 0, columns: Math.max(0, columns - 4), rows: frame.rect.rows }
    let y = 1 + header.pixels.length / 2 + 1
    for (const line of header.tagline) {
      text(frame, 2, y, line, palette.text, clip)
      y++
    }
    text(frame, 2, y, truncate(about, clip.columns), palette.faint, clip)
  }

  function drawFilter(frame: Frame, rect: Rect) {
    text(frame, rect.x + 1, rect.y, "/", query ? palette.marker : palette.faint)
    const x = rect.x + 3
    const room = Math.max(0, rect.columns - 4)
    if (query === "") {
      // The caret has its own cell, so it covers none of the placeholder's letters.
      text(frame, x + 2, rect.y, truncate("Type to filter", room - 2), palette.faint)
      frame.cursor = { x, y: rect.y }
      return
    }
    const shown = widthOf(query) > room - 1 ? query.slice(-Math.max(0, room - 1)) : query
    const end = text(frame, x, rect.y, shown, palette.strong, rect)
    frame.cursor = { x: Math.min(end, rect.x + rect.columns - 1), y: rect.y }
    const found = count === 1 ? "1 match" : `${count} matches`
    if (end + 2 + found.length < rect.x + rect.columns) {
      text(frame, rect.x + rect.columns - 1 - found.length, rect.y, found, palette.faint)
    }
  }

  function drawItem(frame: Frame, row: Row & { kind: "item" }, y: number, rect: Rect) {
    const chosen = row.index === selected
    const hovered = !chosen && exampleAt(frame.pointer.x, frame.pointer.y) === row.index
    const background = chosen ? palette.fill : hovered ? palette.hover : null
    const under: StyleInput = background === null ? {} : { bg: background }
    if (background !== null) {
      paint(frame, { x: rect.x + 1, y, columns: rect.columns - 2, rows: 1 }, under)
    }
    if (chosen) {
      // The mark sits on the row itself and moves with it, at once.
      text(frame, rect.x + 1, y, "▌", mergeStyles(palette.marker, under), rect)
    }
    const x = rect.x + 3
    const clip = { x: rect.x, y: rect.y, columns: rect.columns - 2, rows: rect.rows }
    const title = row.example.title
    text(frame, x, y, title, mergeStyles(chosen ? palette.strong : palette.text, under), clip)
    if (row.match) {
      const matched = frame.styles.style(mergeStyles(palette.match, under))
      for (const position of row.match.positions) {
        text(frame, x + position, y, title[position] ?? "", matched, clip)
      }
    }
    const at = x + titleColumns + 2
    const room = rect.x + rect.columns - 2 - at
    if (room > 8) {
      const about = truncate(aboutOf(row.example, room), room)
      text(frame, at, y, about, mergeStyles(chosen ? palette.text : palette.secondary, under), clip)
    }
  }

  function drawList(frame: Frame, rect: Rect) {
    listRect = rect
    if (rect.rows <= 0) {
      return
    }
    if (count === 0) {
      const room = rect.columns - 4
      text(frame, rect.x + 3, rect.y, truncate("No examples match.", room), palette.secondary)
      text(frame, rect.x + 3, rect.y + 1, truncate("Escape clears.", room), palette.faint)
      return
    }
    const at = rowOf(selected)
    if (following) {
      offset = scrollIntoView(offset, at, rect.rows, rows.length)
      // A group's first example brings the group's name with it.
      if (at > 0 && rows[at - 1]?.kind === "group" && offset === at) {
        offset = at - 1
      }
    } else {
      offset = Math.max(0, Math.min(Math.max(0, rows.length - rect.rows), offset))
    }
    for (let line = 0; line < rect.rows; line++) {
      const row = rows[offset + line]
      if (!row) {
        break
      }
      const y = rect.y + line
      if (row.kind === "group") {
        text(frame, rect.x + 3, y, row.label.toUpperCase(), palette.label, rect)
      } else if (row.kind === "item") {
        drawItem(frame, row, y, rect)
      }
    }
    if (rows.length > rect.rows) {
      const thumb = Math.max(1, Math.round((rect.rows * rect.rows) / rows.length))
      const travel = rect.rows - thumb
      const start = Math.round((offset / Math.max(1, rows.length - rect.rows)) * travel)
      for (let line = 0; line < thumb; line++) {
        text(frame, rect.x + rect.columns - 1, rect.y + start + line, "┃", palette.border)
      }
    }
  }

  /**
   * What's known about the selected example, in the rows `rect` has: under the preview, or with
   * its title as the whole pane when there's no preview.
   */
  function drawDetail(frame: Frame, example: ExampleInfo, rect: Rect, titled: boolean) {
    const columns = Math.max(1, rect.columns)
    const bottom = rect.y + rect.rows
    const known = factsOf(example)
    const lines: [string, StyleInput][] = []
    if (titled) {
      lines.push([truncate(example.title, columns), palette.strong], ["", {}])
    }
    for (const line of wrap(example.description, columns).slice(0, 2)) {
      lines.push([line, palette.text])
    }
    const source = `examples/${example.name}.ts${known.lines ? ` · ${known.lines} lines` : ""}`
    lines.push([truncate(`${example.group} · ${source}`, columns), palette.secondary])
    if (known.uses.length) {
      const uses = `Uses ${known.uses.join(", ")}`
      if (titled) {
        lines.push(["", {}])
        for (const line of wrap(uses, columns).slice(0, 3)) {
          lines.push([line, palette.faint])
        }
      } else {
        lines.push([truncate(uses, columns), palette.faint])
      }
    }
    let y = rect.y
    for (const [line, style] of lines) {
      if (y < bottom - 2) {
        text(frame, rect.x, y, line, style, rect)
        y++
      }
    }
    // The commands close the pane under a preview, and follow the rest without one.
    y = titled ? y + 1 : Math.max(y, bottom - 2)
    for (const [label, command] of [
      ["run", `npx tui ${example.name}`],
      ["new", `npx tui init my-app --example ${example.name}`],
    ]) {
      if (y < bottom) {
        text(frame, rect.x, y, label ?? "", palette.faint, rect)
        text(frame, rect.x + 5, y, truncate(command ?? "", columns - 5), palette.command, rect)
        y++
      }
    }
  }

  function drawFooter(frame: Frame, y: number, columns: number) {
    const position = `${count ? selected + 1 : 0}/${count}`
    const hints: [string, string][] = [
      ["↑↓", "browse"],
      ["enter", "run"],
      ["esc", query ? "clear" : "quit"],
    ]
    const room = columns - 4 - position.length - 2
    let x = 2
    for (const [key, label] of hints) {
      if (x + key.length + 1 + label.length > 2 + room) {
        break
      }
      x = text(frame, x, y, key, palette.text)
      x = text(frame, x + 1, y, label, palette.faint) + 3
    }
    if (columns - 2 - position.length > 2) {
      text(frame, columns - 2 - position.length, y, position, palette.faint)
    }
  }

  return {
    view(frame) {
      host = frame
      const { columns, rows: height } = frame.rect
      if (columns < 12 || height < 3) {
        listRect = { x: 0, y: 0, columns: 0, rows: 0 }
        text(frame, 0, 0, truncate(itemAt(selected)?.example.title ?? "tui", columns))
        return
      }
      // The left column has the wordmark, the filter and the list; from 96 columns the right
      // one has the preview and the detail, from the top of the screen to its bottom.
      const footer = height >= 8 ? 2 : 0
      const wide = columns >= WIDE && height >= 16
      const listColumns = wide ? listWidth : columns
      const header = headerFor(listColumns, height)
      const body = {
        x: 0,
        y: header.rows,
        columns,
        rows: Math.max(1, height - header.rows - footer),
      }
      const filter = body.rows >= 6 ? 2 : 0

      drawHeader(frame, header, listColumns)
      if (filter) {
        drawFilter(frame, { x: 0, y: body.y, columns: listColumns, rows: 1 })
      }
      drawList(frame, {
        x: 0,
        y: body.y + filter,
        columns: listColumns,
        rows: body.rows - filter,
      })
      const example = itemAt(selected)?.example
      if (wide && example) {
        const pane = {
          x: listColumns + 1,
          y: 1,
          columns: columns - listColumns - 3,
          rows: height - 1,
        }
        if (previews && !closed) {
          const detail = 6
          drawPreview(frame, example, { ...pane, rows: pane.rows - detail }, previews, palette)
          drawDetail(
            frame,
            example,
            {
              x: pane.x + 1,
              y: pane.y + pane.rows - detail,
              columns: pane.columns - 2,
              rows: detail,
            },
            false,
          )
        } else {
          drawDetail(frame, example, { ...pane, x: pane.x + 1, columns: pane.columns - 2 }, true)
        }
      } else {
        previews?.stop()
      }
      if (footer) {
        drawFooter(frame, height - 1, listColumns)
      }
    },
    keys(key) {
      if (result !== undefined) {
        return true
      }
      if (key.name === "reply") {
        // Geist's colors need a terminal that shows them, and a background known to be dark or
        // light.
        const background = depth === "truecolor" || depth === "256" ? backgroundOf(key.text) : null
        if (background) {
          palette = geistPalette(background)
        }
        return true
      }
      if (key.mouse) {
        return mouse(key)
      }
      if (matchesShortcut(key, "ctrl+c")) {
        finish(null)
        return true
      }
      if (key.name === "escape") {
        if (query) {
          retarget("")
        } else {
          finish(null)
        }
        return true
      }
      if (key.name === "enter") {
        const example = itemAt(selected)?.example
        if (example) {
          finish(example.name)
        }
        return true
      }
      if (move(key, Math.max(1, listRect.rows - 2))) {
        return true
      }
      if (key.name === "backspace") {
        if (query) {
          retarget(key.ctrl || key.alt ? "" : [...query].slice(0, -1).join(""))
        }
        return true
      }
      if (matchesShortcut(key, "ctrl+u") || matchesShortcut(key, "ctrl+w")) {
        retarget("")
        return true
      }
      if (key.name === "paste") {
        retarget(query + (key.text.split("\n")[0] ?? "").trim())
        return true
      }
      if (key.name === "char" && !key.ctrl && !key.alt) {
        if (query === "") {
          if (key.text === "q") {
            finish(null)
            return true
          }
          if (key.text === "/" || key.text === " ") {
            return true
          }
        }
        retarget(query + key.text)
        return true
      }
      return false
    },
    result: () => result,
    close,
  }
}

/** Runs the launcher until an example is picked or it quits. @internal */
function startLauncher(examples: readonly ExampleInfo[], session?: LauncherSession) {
  return new Promise<string | null>((resolve) => {
    let app: ReturnType<typeof runApp> | null = null
    const launcher = createLauncher(
      examples,
      (name) => {
        resolve(name)
        app?.stop()
      },
      { preview: true, session },
    )
    app = runApp({ view: launcher.view, keys: launcher.keys, mouse: true, surfaces: false })
    // The terminal's background, to pick the dark or the light colors: the answer comes as a
    // key. The Linux console shows the question instead of answering it.
    if (process.env.TERM !== "linux") {
      process.stdout.write("\x1b]11;?\x1b\\")
    }
  })
}

/**
 * Shows the launcher, runs what it picked, and shows it again when the example quits. Returns
 * when the launcher quits.
 * @internal
 */
async function runLauncher(
  examples: readonly ExampleInfo[],
  mount: (
    examples: readonly ExampleInfo[],
    session: LauncherSession,
  ) => Promise<string | null> = startLauncher,
  run: (name: string) => Promise<unknown> = runExample,
) {
  const session: LauncherSession = { selected: "", query: "", shown: 0 }
  try {
    for (;;) {
      // One example at a time: the next launcher waits for the one before it to quit.
      // oxlint-disable-next-line no-await-in-loop
      const name = await mount(examples, session)
      if (name === null) {
        return
      }
      // oxlint-disable-next-line no-await-in-loop
      await run(name)
    }
  } finally {
    await removeExamples()
  }
}

export {
  createLauncher,
  type Launcher,
  type LauncherOptions,
  type LauncherSession,
  headerFor,
  runLauncher,
  startLauncher,
}
