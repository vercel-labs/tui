import { readdirSync, statSync } from "node:fs"
import { homedir } from "node:os"
import { join, resolve } from "node:path"
import {
  type Color,
  createKeymap,
  defaultTheme,
  drawHelp,
  drawMeter,
  type Frame,
  inset,
  type Key,
  type KeyHelpEntry,
  paint,
  type Rect,
  runApp,
  split,
  type StyleInput,
  text,
  type Theme,
  Tree,
  type TreeItem,
  truncate,
  widthOf,
} from "../packages/tui/src/index.ts"

// The most files a directory lists on their own. The rest are counted as one row.
const LISTED = 24
// How long one step of the scan may take, and how often the screen follows it, in milliseconds.
const STEP = 6
const FOLLOW = 90
// The size and the share of its directory, drawn after a row's name.
const FIGURES = 17

/** A directory, a file, or a directory's smaller files counted together. */
interface Entry {
  value: string
  label: string
  children: Entry[]
  // Its row in the tree, and its children's rows in their order.
  item: TreeItem
  items: TreeItem[]
  parent: Entry | null
  directory: boolean
  size: number
  files: number
  // The order its children are in: 0 when sizes changed since they were sorted.
  sorted: number
}

/** A tile of the map: an entry and the cells it covers. */
interface Tile {
  entry: Entry
  x: number
  y: number
  columns: number
  rows: number
  // How many tiles it's inside: 0 for the map's own.
  depth: number
  // Whether its entries are drawn inside it.
  open: boolean
}

const accent = "#58a6ff"
const theme: Theme = {
  ...defaultTheme,
  primary: { fg: accent, bold: true },
  selected: { bold: true },
  highlight: { bg: "#1f6feb", fg: "#ffffff" },
  heading: { bold: true },
}

const ground = "#0d1117"
const raised: StyleInput = { bg: "#161b22", fg: "#c9d1d9" }
const raisedMuted: StyleInput = { bg: "#161b22", fg: "#8b949e" }
const folders: readonly Color[] = ["#22344a", "#2a3f58", "#1d2c40", "#314a66"]
const documents: readonly Color[] = ["#262c34", "#2d343d", "#21262d", "#343c46"]
const chosen = "#1f6feb"

// Ctrl keys, so a name that starts with one of their letters doesn't take it as typeahead.
const keymap = createKeymap([
  { keys: "ctrl+s", action: "sort", description: "sort" },
  { keys: "ctrl+r", action: "scan", description: "scan again" },
  { keys: "ctrl+q", action: "quit", description: "quit" },
])

const hints: readonly KeyHelpEntry[] = [
  { action: "", keys: ["↑↓"], description: "move" },
  { action: "", keys: ["→"], description: "open" },
  { action: "", keys: ["←"], description: "close" },
]

const start = resolve(process.argv[2] ?? ".")
let root = createEntry(start, start, null, true)
const entries = new Map<string, Entry>()
let waiting: Entry[] = []
let expanded: string[] = []
let highlighted = ""
let bySize = true
// Counts up when the order changes, so every directory sorts again.
let order = 1
let current: Frame | null = null
let timer: ReturnType<typeof setTimeout> | null = null
let followed = 0
let tiles: Tile[] = []
// Whether the highlight was moved by hand: until then it stays on the first row.
let moved = false

function createEntry(value: string, label: string, parent: Entry | null, directory: boolean) {
  const items: TreeItem[] = []
  const entry: Entry = {
    value,
    label,
    children: [],
    item: { value, label, children: items },
    items,
    parent,
    directory,
    size: 0,
    files: 0,
    sorted: 0,
  }
  return entry
}

/** Adds bytes and files to an entry and every directory around it. */
function grow(entry: Entry, size: number, files: number) {
  let at: Entry | null = entry
  while (at) {
    at.size += size
    at.files += files
    at.sorted = 0
    at = at.parent
  }
}

/** Reads one directory: its directories wait their turn, and its files are sized now. */
function read(directory: Entry) {
  let names
  try {
    names = readdirSync(directory.value, { withFileTypes: true })
  } catch {
    return
  }
  const files: Entry[] = []
  let size = 0
  for (const item of names) {
    const path = join(directory.value, item.name)
    if (item.isDirectory()) {
      const child = createEntry(path, item.name, directory, true)
      directory.children.push(child)
      entries.set(path, child)
      waiting.push(child)
    } else if (item.isFile()) {
      const file = createEntry(path, item.name, directory, false)
      try {
        file.size = statSync(path).size
      } catch {
        file.size = 0
      }
      file.files = 1
      size += file.size
      files.push(file)
    }
  }
  files.sort((left, right) => right.size - left.size || compare(left.label, right.label))
  const listed = files.length > LISTED + 1 ? LISTED : files.length
  for (let index = 0; index < listed; index++) {
    const file = files[index]
    if (file) {
      directory.children.push(file)
      entries.set(file.value, file)
    }
  }
  if (listed < files.length) {
    const count = files.length - listed
    const rest = createEntry(
      join(directory.value, "…"),
      `${count.toLocaleString("en-US")} smaller files`,
      directory,
      false,
    )
    for (let index = listed; index < files.length; index++) {
      rest.size += files[index]?.size ?? 0
    }
    rest.files = count
    directory.children.push(rest)
    entries.set(rest.value, rest)
  }
  grow(directory, size, files.length)
}

function compare(left: string, right: string) {
  return left < right ? -1 : left > right ? 1 : 0
}

/** Puts a directory's children in the order asked for, when they aren't. */
function arrange(entry: Entry) {
  if (entry.sorted === order) {
    return
  }
  entry.sorted = order
  if (bySize) {
    entry.children.sort((left, right) => right.size - left.size || compare(left.label, right.label))
  } else {
    entry.children.sort(
      (left, right) =>
        Number(right.directory) - Number(left.directory) || compare(left.label, right.label),
    )
  }
  entry.items.length = 0
  for (const child of entry.children) {
    entry.items.push(child.item)
  }
}

/** Arranges the directories on the screen. */
function arrangeOpen(entry: Entry) {
  arrange(entry)
  for (const child of entry.children) {
    if (!child.directory) {
      continue
    }
    // A closed directory's rows are made too: the tree marks it as one that opens.
    if (expanded.indexOf(child.value) >= 0) {
      arrangeOpen(child)
    } else {
      arrange(child)
    }
  }
}

/** Reads directories for a step's budget, nearest the top first. */
function pump() {
  timer = null
  const started = performance.now()
  let at = 0
  while (at < waiting.length) {
    const next = waiting[at]
    at++
    if (next) {
      read(next)
    }
    if (performance.now() - started >= STEP) {
      break
    }
  }
  waiting = waiting.slice(at)
  const now = performance.now()
  if (waiting.length === 0 || now - followed >= FOLLOW) {
    followed = now
    if (!moved) {
      arrange(root)
      highlighted = root.children[0]?.value ?? ""
    }
    current?.redraw()
  }
  if (waiting.length > 0) {
    timer = setTimeout(pump, 0)
  }
}

function scan() {
  if (timer !== null) {
    clearTimeout(timer)
    timer = null
  }
  root = createEntry(start, start, null, true)
  entries.clear()
  entries.set(root.value, root)
  expanded = []
  waiting = []
  moved = false
  read(root)
  arrange(root)
  highlighted = root.children[0]?.value ?? ""
  if (waiting.length > 0) {
    timer = setTimeout(pump, 0)
  }
}

function sizeOf(bytes: number) {
  const units = ["B", "KB", "MB", "GB", "TB"]
  let value = bytes
  let unit = 0
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  const digits = unit > 0 && value < 10 ? 1 : 0
  return `${value.toFixed(digits)} ${units[unit] ?? "B"}`
}

/** A path with the home directory written as `~`. */
function shortPath(path: string) {
  const home = homedir()
  return home && path.startsWith(home) ? `~${path.slice(home.length)}` : path
}

/**
 * Lays entries out as rectangles whose areas follow their sizes, kept as square as they can be.
 * A cell is twice as tall as it is wide, so a row counts as two.
 */
function squarify(list: readonly Entry[], total: number, area: Rect, depth: number, out: Tile[]) {
  let x = area.x
  let y = area.y * 2
  let width = area.columns
  let height = area.rows * 2
  if (total <= 0 || width <= 0 || height <= 0) {
    return
  }
  const scale = (width * height) / total
  let from = 0
  while (from < list.length && width > 0 && height > 0) {
    const head = list[from]
    // An entry with no bytes draws nothing, and must not stop the ones after it.
    if (!head || head.size <= 0) {
      from++
      continue
    }
    const short = Math.min(width, height)
    let sum = 0
    let worst = Number.POSITIVE_INFINITY
    let to = from
    // Add entries to the strip while its tiles get no further from square.
    while (to < list.length) {
      const next = (list[to]?.size ?? 0) * scale
      if (next <= 0) {
        break
      }
      const strip = sum + next
      const thick = strip / short
      const largest = (list[from]?.size ?? 0) * scale
      const ratio = Math.max(thick / (next / thick), largest / thick / thick)
      if (to > from && ratio > worst) {
        break
      }
      worst = Math.max(ratio, 1 / ratio)
      sum = strip
      to++
    }
    if (to === from) {
      break
    }
    const thick = sum / short
    let along = 0
    for (let index = from; index < to; index++) {
      const entry = list[index]
      if (!entry) {
        continue
      }
      const length = (entry.size * scale) / thick
      const wide = width >= height
      const left = wide ? x : x + along
      const top = wide ? y + along : y
      const right = wide ? x + thick : x + along + length
      const bottom = wide ? y + along + length : y + thick
      const column = Math.round(left)
      const row = Math.round(top / 2)
      const columns = Math.round(right) - column
      const rows = Math.round(bottom / 2) - row
      if (columns > 0 && rows > 0) {
        out.push({ entry, x: column, y: row, columns, rows, depth, open: false })
      }
      along += length
    }
    if (width >= height) {
      x += thick
      width -= thick
    } else {
      y += thick
      height -= thick
    }
    from = to
  }
}

/** Lays a directory's entries out inside its tile, and theirs inside them, while there's room. */
function nest(tile: Tile, out: Tile[]) {
  const head = tile.depth === 0 ? 2 : 1
  if (!tile.entry.directory || tile.depth >= 3 || tile.columns < 10 || tile.rows < head + 2) {
    return
  }
  arrange(tile.entry)
  const inner = {
    x: tile.x + 1,
    y: tile.y + head,
    columns: tile.columns - 1,
    rows: tile.rows - head,
  }
  const from = out.length
  squarify(tile.entry.children, tile.entry.size, inner, tile.depth + 1, out)
  tile.open = out.length > from
  const to = out.length
  for (let index = from; index < to; index++) {
    const child = out[index]
    if (child) {
      nest(child, out)
    }
  }
}

function drawTile(frame: Frame, tile: Tile, shade: number, pointed: boolean) {
  const entry = tile.entry
  const picked = entry.value === highlighted
  const tones = entry.directory ? folders : documents
  const bg: Color = picked ? chosen : (tones[(shade + tile.depth) % tones.length] ?? ground)
  const fill: StyleInput = { bg, fg: ground }
  const rect = { x: tile.x, y: tile.y, columns: tile.columns, rows: tile.rows }
  paint(frame, rect, fill)
  // A thin line on its left and top edges sets it apart from its neighbors.
  for (let row = 0; row < tile.rows; row++) {
    text(frame, tile.x, tile.y + row, "▏", fill, rect)
  }
  const lined = tile.depth === 0 && tile.rows >= 3
  if (lined) {
    text(frame, tile.x, tile.y, "▔".repeat(tile.columns), fill, rect)
  }
  const room = tile.columns - 2
  if (room < 3) {
    return
  }
  const y = tile.y + (lined ? 1 : 0)
  const fg: Color = picked ? "#ffffff" : tile.depth > 0 ? "#8b949e" : "#c9d1d9"
  const name = truncate(entry.label, room)
  text(
    frame,
    tile.x + 1,
    y,
    name,
    { bg, fg, bold: picked || pointed, underline: pointed && !picked },
    rect,
  )
  if (tile.depth > 0) {
    return
  }
  const size = sizeOf(entry.size)
  const after = tile.x + 1 + widthOf(name)
  const end = tile.x + tile.columns - 1
  if (!tile.open && tile.y + tile.rows - y >= 2) {
    text(frame, tile.x + 1, y + 1, truncate(size, room), { bg, fg, dim: !picked }, rect)
  } else if (end - widthOf(size) > after) {
    text(frame, end - widthOf(size), y, size, { bg, fg, dim: !picked }, rect)
  }
}

/** The map: the directory the highlight is in, each of its entries a tile as large as its share. */
function drawMap(frame: Frame, rect: Rect) {
  tiles = []
  paint(frame, rect, raised)
  const body = inset(rect, [1, 2])
  const [title, area] = split(body, "rows", [1, -1], 1)
  const at = entries.get(highlighted)
  const scope = at?.parent ?? root
  arrange(scope)
  squarify(scope.children, scope.size, area, 0, tiles)
  const outer = tiles.length
  for (let index = 0; index < outer; index++) {
    const tile = tiles[index]
    if (tile) {
      nest(tile, tiles)
    }
  }
  const pointer = frame.pointer
  let pointed: Tile | null = null
  for (const tile of tiles) {
    const inside =
      pointer.x >= tile.x &&
      pointer.x < tile.x + tile.columns &&
      pointer.y >= tile.y &&
      pointer.y < tile.y + tile.rows
    if (inside) {
      pointed = tile
    }
  }
  let shade = 0
  for (const tile of tiles) {
    drawTile(frame, tile, shade, tile === pointed)
    shade++
  }
  if (tiles.length === 0) {
    text(frame, area.x, area.y, "Nothing here takes any space.", raisedMuted, area)
  }
  // The title names what the pointer is over, or the directory the map shows.
  const named = pointed?.entry ?? scope
  const figures = `${sizeOf(named.size)} · ${named.files.toLocaleString("en-US")} files`
  const room = title.columns - widthOf(figures) - 2
  if (room > 0) {
    const path = shortPath(named.value)
    const shown = widthOf(path) > room ? `…${path.slice(-(room - 1))}` : path
    text(frame, title.x, title.y, shown, { ...raised, bold: true }, title)
  }
  text(
    frame,
    title.x + title.columns - widthOf(figures),
    title.y,
    truncate(figures, title.columns),
    raisedMuted,
    title,
  )
}

/** The tree, with each row's size and its share of the directory it's in. */
function drawTree(frame: Frame, rect: Rect) {
  arrangeOpen(root)
  const figures = rect.columns >= FIGURES + 16 ? FIGURES : 0
  const [names, sizes] = split(rect, "columns", [-1, figures])
  Tree.Root(
    frame,
    {
      id: "files",
      label: "Files",
      items: root.items,
      expanded,
      highlighted,
      autoFocus: true,
      onExpandedChange: (next) => {
        expanded = [...next]
      },
      onHighlight: (value) => {
        highlighted = value
        moved = true
      },
      onValueChange: (value, details) => {
        // Enter opens and closes a directory. Nothing stays chosen.
        details.cancel()
        const entry = entries.get(value)
        if (entry?.directory) {
          const open = expanded.indexOf(value)
          expanded = open < 0 ? [...expanded, value] : expanded.filter((item) => item !== value)
        }
      },
    },
    (tree) => {
      Tree.Content(tree, names)
      if (!figures) {
        return
      }
      const rows = tree.api.rows()
      const offset = tree.state.offset
      for (let row = 0; row < sizes.rows && offset + row < rows.length; row++) {
        const entry = entries.get(rows[offset + row]?.value ?? "")
        if (!entry) {
          continue
        }
        const y = sizes.y + row
        const on = entry.value === highlighted
        const style = on ? frame.theme.highlight : frame.theme.muted
        const size = sizeOf(entry.size)
        text(frame, sizes.x, y, " ".repeat(sizes.columns), on ? style : {}, sizes)
        text(frame, sizes.x + 9 - widthOf(size), y, size, style, sizes)
        const share = entry.parent && entry.parent.size > 0 ? entry.size / entry.parent.size : 0
        drawMeter(frame, { x: sizes.x + 10, y, columns: 6, rows: 1 }, share, {
          style: on ? frame.theme.highlight : { fg: accent },
          track: on ? frame.theme.highlight : frame.theme.muted,
        })
      }
    },
  )
}

function view(frame: Frame) {
  current = frame
  const wide = frame.rect.columns > 90
  const page = inset(frame.rect, wide ? [1, 2] : [0, 1])
  const [header, body, footer] = split(page, "rows", [1, -1, 1], wide ? 1 : 0)
  const mapped = body.columns >= 72
  const [tree, map] = mapped
    ? split(body, "columns", [{ percent: 42, min: 36, max: 64 }, { grow: 1 }], 2)
    : [body, { x: 0, y: 0, columns: 0, rows: 0 }]

  drawTree(frame, tree)
  if (mapped) {
    drawMap(frame, map)
  } else {
    tiles = []
  }

  const title = text(frame, header.x, header.y, "Disk", frame.theme.heading, header)
  const scanning = waiting.length > 0
  const total = `${sizeOf(root.size)} · ${root.files.toLocaleString("en-US")} files`
  const state = scanning ? `${total} · scanning` : total
  const room = header.columns - widthOf(state) - (title - header.x) - 4
  if (room > 4) {
    text(frame, title + 2, header.y, truncate(shortPath(root.value), room), frame.theme.muted)
  }
  text(
    frame,
    header.x + header.columns - widthOf(state),
    header.y,
    state,
    scanning ? frame.theme.primary : frame.theme.muted,
    header,
  )
  const sorting: KeyHelpEntry = {
    action: "",
    keys: [bySize ? "largest first" : "by name"],
    description: "",
  }
  drawHelp(frame, footer, mapped ? [...hints, ...keymap.help(), sorting] : keymap.help())
}

/** Moves the highlight to an entry, opening the directories around it. */
function reveal(entry: Entry) {
  const open = [...expanded]
  let at = entry.parent
  while (at && at !== root) {
    if (open.indexOf(at.value) < 0) {
      open.push(at.value)
    }
    at = at.parent
  }
  expanded = open
  highlighted = entry.value
  moved = true
}

function keys(key: Key) {
  const mouse = key.mouse
  if (mouse) {
    if (mouse.action === "move") {
      // The map names the tile under the pointer.
      current?.redraw()
      return false
    }
    if (mouse.action !== "press" || mouse.button !== "left") {
      return false
    }
    let hit: Tile | null = null
    for (const tile of tiles) {
      const inside =
        mouse.x >= tile.x &&
        mouse.x < tile.x + tile.columns &&
        mouse.y >= tile.y &&
        mouse.y < tile.y + tile.rows
      if (inside) {
        hit = tile
      }
    }
    if (!hit) {
      return false
    }
    reveal(hit.entry)
    return true
  }
  const action = keymap.handle(key)
  if (action === "sort") {
    bySize = !bySize
    order++
  } else if (action === "scan") {
    scan()
  } else if (action === "quit") {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
    app.stop()
  } else {
    return false
  }
  return true
}

scan()
const app = runApp({ view, keys: (key) => keys(key), theme, mouse: true })
