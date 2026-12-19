import {
  align,
  type Frame,
  type Key,
  matchesShortcut,
  paint,
  type Rect,
  runApp,
  type StyleInput,
  text,
} from "../packages/tui/src/index.ts"

// 2048. The arrow keys, WASD or HJKL slide every tile toward one edge, and two equal tiles
// that touch merge into their sum. A new tile appears after each move that changes the board:
// a 2 nine times out of ten, a 4 the rest. Make a 2048 tile to win. R starts over, Q quits.
const SIZE = 4
const SLIDE_MS = 100
const DELAY_MS = 100
const APPEAR_MS = 200
const POP_MS = 200
const GAIN_MS = 600
const OVERLAY_DELAY_MS = 1200
const OVERLAY_FADE_MS = 800

const PAGE = "#faf8ef" as const
const BOARD = "#bbada0" as const
const EMPTY = "#cdc0b4" as const
const INK = "#776e65" as const
const CREAM = "#f9f6f2" as const
const TILE = "#eee4da"
const GOLD = "#edc22e"
const OVERLAY = "#d4c8bd" as const
const OVERLAY_WON = "#d4b867" as const
// Special colors for 8, 16, 32 and 64, by exponent.
const SPECIALS = ["", "", "#f78e48", "#fc5e2e", "#ff3333", "#ff0000"] as const
// The digit font, 3 wide and 5 tall, used for the tile numbers.
const DIGITS: Record<string, string[]> = {
  "0": ["111", "101", "101", "101", "111"],
  "1": ["010", "110", "010", "010", "111"],
  "2": ["111", "001", "111", "100", "111"],
  "3": ["111", "001", "111", "001", "111"],
  "4": ["101", "101", "111", "001", "001"],
  "5": ["111", "100", "111", "001", "111"],
  "6": ["111", "100", "111", "101", "111"],
  "7": ["111", "001", "010", "010", "010"],
  "8": ["111", "101", "111", "101", "111"],
  "9": ["111", "101", "111", "001", "111"],
}

interface Tile {
  value: number
  x: number
  y: number
  fromX: number
  fromY: number
  born: number
  mergedAt: number
  mergePending: boolean
  gone: boolean
}

interface Dying {
  value: number
  x: number
  y: number
  until: number
}

interface Tone {
  back: `#${string}`
  fore: `#${string}`
}

let tiles: Tile[] = []
let dying: Dying[] = []
let score = 0
let best = 0
let gained = 0
let gainedAt = -10000
let over = false
let won = false
let keepGoing = false
let settling = false
let settleAt = 0
let slideStartedAt = 0
let messageAt = -1
let scoreText = ""
let scoreShown = -1
let bestText = ""
let bestShown = -1

/** Mixes two hex colors. `share` is the weight of the first color. */
function mix(first: string, second: string, share: number) {
  let out = "#"
  for (let at = 1; at < 7; at += 2) {
    const a = parseInt(first.slice(at, at + 2), 16)
    const b = parseInt(second.slice(at, at + 2), 16)
    out += Math.round(a * share + b * (1 - share))
      .toString(16)
      .padStart(2, "0")
  }
  return out as `#${string}`
}

/** Tile colors for an exponent, mixed the way the original game mixes them. */
function toneOf(power: number): Tone {
  if (power > 11) {
    return { back: mix("#333333", GOLD, 0.95), fore: CREAM }
  }
  let back = mix(GOLD, TILE, (power - 1) / 10)
  const special = SPECIALS[power] ?? ""
  if (special) {
    back = mix(special, back, 0.55)
  }
  return { back, fore: power >= 3 ? CREAM : INK }
}

// All exponents, mixed once.
const TONES: Tone[] = []
for (let power = 1; power <= 17; power++) {
  TONES.push(toneOf(power))
}

// Tile values as strings, by exponent.
const LABELS: string[] = []
for (let power = 1; power <= 17; power++) {
  LABELS.push(`${1 << power}`)
}

// Tile numbers in block digits, by pixel width then exponent, rendered once at startup.
const NUMBER_LINES: string[][][] = []
for (const pixel of ["█", "██", "███"]) {
  const byExponent: string[][] = []
  for (let power = 1; power <= 17; power++) {
    const lines: string[] = []
    for (let row = 0; row < 5; row++) {
      let line = ""
      for (const digit of `${1 << power}`) {
        if (line) {
          line += " ".repeat(pixel.length)
        }
        for (const p of (DIGITS[digit] ?? [])[row] ?? "") {
          line += p === "1" ? pixel : " ".repeat(pixel.length)
        }
      }
      lines.push(line)
    }
    byExponent.push(lines)
  }
  NUMBER_LINES.push(byExponent)
}

function exponent(value: number) {
  let power = 0
  let rest = value
  while (rest > 1) {
    rest >>= 1
    power++
  }
  return power
}

function easeInOut(share: number) {
  return share < 0.5 ? 4 * share * share * share : 1 - Math.pow(-2 * share + 2, 3) / 2
}

function easeOut(share: number) {
  const rest = 1 - share
  return 1 - rest * rest * rest
}

function clamp01(value: number) {
  return Math.max(0, Math.min(1, value))
}

function empties() {
  const taken = new Set(tiles.map((tile) => tile.y * SIZE + tile.x))
  const free: number[] = []
  for (let cell = 0; cell < SIZE * SIZE; cell++) {
    if (!taken.has(cell)) {
      free.push(cell)
    }
  }
  return free
}

function spawn(now: number) {
  const free = empties()
  if (free.length === 0) {
    return
  }
  const cell = free[Math.floor(Math.random() * free.length)] ?? 0
  const x = cell % SIZE
  const y = Math.floor(cell / SIZE)
  tiles.push({
    value: Math.random() < 0.9 ? 2 : 4,
    x,
    y,
    fromX: x,
    fromY: y,
    born: now,
    mergedAt: -10000,
    mergePending: false,
    gone: false,
  })
}

function newGame(now: number) {
  tiles = []
  dying = []
  score = 0
  gained = 0
  over = false
  won = false
  keepGoing = false
  settling = false
  messageAt = -1
  spawn(now)
  spawn(now)
}

function anyMoves() {
  if (tiles.length < SIZE * SIZE) {
    return true
  }
  const grid = new Map(tiles.map((tile) => [tile.y * SIZE + tile.x, tile.value]))
  for (const tile of tiles) {
    if (tile.x + 1 < SIZE && grid.get(tile.y * SIZE + tile.x + 1) === tile.value) {
      return true
    }
    if (tile.y + 1 < SIZE && grid.get((tile.y + 1) * SIZE + tile.x) === tile.value) {
      return true
    }
  }
  return false
}

/** Slides all tiles one way, merging equal neighbors. Returns true if the board changed. */
function slide(dx: number, dy: number, now: number) {
  let changed = false
  let gainedNow = 0
  const across = dx !== 0
  for (let line = 0; line < SIZE; line++) {
    const ordered: Tile[] = []
    for (let step = 0; step < SIZE; step++) {
      const along = across ? (dx > 0 ? SIZE - 1 - step : step) : dy > 0 ? SIZE - 1 - step : step
      const x = across ? along : line
      const y = across ? line : along
      const tile = tiles.find((candidate) => candidate.x === x && candidate.y === y)
      if (tile) {
        ordered.push(tile)
      }
    }
    let slot = 0
    for (let at = 0; at < ordered.length; at++) {
      const tile = ordered[at]
      if (!tile) {
        continue
      }
      const next = ordered[at + 1]
      const merges = next !== undefined && next.value === tile.value
      const destX = across ? (dx > 0 ? SIZE - 1 - slot : slot) : tile.x
      const destY = across ? tile.y : dy > 0 ? SIZE - 1 - slot : slot
      tile.fromX = tile.x
      tile.fromY = tile.y
      if (merges && next) {
        next.fromX = next.x
        next.fromY = next.y
        next.x = destX
        next.y = destY
        next.gone = true
        tile.mergePending = true
        gainedNow += tile.value * 2
        at++
      }
      if (tile.x !== destX || tile.y !== destY || merges) {
        changed = true
      }
      tile.x = destX
      tile.y = destY
      slot++
    }
  }
  if (!changed) {
    return false
  }
  score += gainedNow
  if (score > best) {
    best = score
  }
  if (gainedNow > 0) {
    gained = gainedNow
    gainedAt = now
  }
  settling = true
  slideStartedAt = now
  settleAt = now + SLIDE_MS
  return true
}

function settle(now: number) {
  if (!settling || now < settleAt) {
    return
  }
  settling = false
  for (const tile of tiles) {
    if (tile.mergePending) {
      tile.value *= 2
      tile.mergedAt = now
      tile.mergePending = false
      if (tile.value === 2048) {
        won = true
      }
    }
  }
  for (const tile of tiles) {
    if (tile.gone) {
      dying.push({ value: tile.value, x: tile.x, y: tile.y, until: now + DELAY_MS })
    }
  }
  tiles = tiles.filter((tile) => !tile.gone)
  spawn(now)
  over = !anyMoves()
  if (over || (won && !keepGoing)) {
    messageAt = now
  }
}

interface StyleIds {
  page: number
  text: number
  bold: number
  board: number
  empty: number
  tones: number[]
}

// Style ids are resolved on the first frame and reused after that.
let ids: StyleIds | null = null

function stylesOf(frame: Frame) {
  if (!ids) {
    const styles = frame.styles
    ids = {
      page: styles.style({ bg: PAGE }),
      text: styles.style({ fg: INK, bg: PAGE }),
      bold: styles.style({ fg: INK, bg: PAGE, bold: true }),
      board: styles.style({ bg: BOARD }),
      empty: styles.style({ bg: EMPTY }),
      tones: TONES.map((tone) => styles.style({ fg: tone.fore, bg: tone.back, bold: true })),
    }
  }
  return ids
}

function centered(
  frame: Frame,
  x: number,
  y: number,
  value: string,
  width: number,
  style: number | StyleInput,
) {
  const start = x + Math.max(0, Math.round((width - value.length) / 2))
  text(frame, start, y, value, style)
}

function drawTile(
  frame: Frame,
  board: Rect,
  tileW: number,
  tileH: number,
  value: number,
  gx: number,
  gy: number,
  scale: number,
) {
  if (scale <= 0) {
    return
  }
  const power = exponent(value)
  const index = Math.min(power - 1, TONES.length - 1)
  const label = LABELS[index]
  if (label === undefined) {
    return
  }
  const w = Math.max(1, Math.round(tileW * scale))
  const h = Math.max(1, Math.round(tileH * scale))
  const rect: Rect = {
    x: board.x + 1 + Math.round(gx * (tileW + 1)) + Math.floor((tileW - w) / 2),
    y: board.y + 1 + Math.round(gy * (tileH + 1)) + Math.floor((tileH - h) / 2),
    columns: w,
    rows: h,
  }
  const style = stylesOf(frame).tones[index] ?? 0
  paint(frame, rect, style)
  if (scale < 0.99 || tileH < 5) {
    centered(frame, rect.x, rect.y + Math.floor(h / 2), label, w, style)
    return
  }
  // Big digits at full size on tall tiles. Plain text while a tile grows or the tile is short.
  const room = Math.max(1, Math.floor((tileW - 2) / (4 * label.length - 1)))
  const lines = NUMBER_LINES[Math.min(room, 3) - 1]?.[index]
  if (!lines) {
    centered(frame, rect.x, rect.y + Math.floor(h / 2), label, w, style)
    return
  }
  const width = (4 * label.length - 1) * Math.min(room, 3)
  const startX = rect.x + Math.max(0, Math.round((rect.columns - width) / 2))
  const startY = rect.y + Math.max(0, Math.round((rect.rows - lines.length) / 2))
  for (let row = 0; row < lines.length; row++) {
    text(frame, startX, startY + row, lines[row] ?? "", style, rect)
  }
}

function view(frame: Frame) {
  const now = frame.time
  settle(now)
  if (dying.length > 0) {
    dying = dying.filter((tile) => now < tile.until)
  }
  const styles = stylesOf(frame)
  paint(frame, frame.rect, styles.page)
  const overhead = 4
  const tileH = Math.max(3, Math.min(8, Math.floor((frame.rect.rows - overhead - 5) / SIZE)))
  const tileW = Math.max(5, Math.min(tileH * 2 + 1, Math.floor((frame.rect.columns - 5) / SIZE)))
  const boardW = SIZE * tileW + (SIZE - 1) + 2
  const boardH = SIZE * tileH + (SIZE - 1) + 2
  const block = align(frame.rect, {
    width: boardW,
    height: overhead + boardH,
    horizontal: "center",
    vertical: "center",
  })
  if (score !== scoreShown) {
    scoreShown = score
    scoreText = `${score}`
  }
  if (best !== bestShown) {
    bestShown = best
    bestText = `${best}`
  }
  text(frame, block.x, block.y, "2048", styles.bold)
  const fresh = gained > 0 && now - gainedAt < GAIN_MS
  const right = fresh
    ? `Score ${scoreText} +${gained} · Best ${bestText}`
    : `Score ${scoreText} · Best ${bestText}`
  text(frame, block.x + boardW - right.length, block.y, right, styles.text)
  const board = { x: block.x, y: block.y + 2, columns: boardW, rows: boardH }
  paint(frame, board, styles.board)
  for (let gy = 0; gy < SIZE; gy++) {
    for (let gx = 0; gx < SIZE; gx++) {
      paint(
        frame,
        {
          x: board.x + 1 + gx * (tileW + 1),
          y: board.y + 1 + gy * (tileH + 1),
          columns: tileW,
          rows: tileH,
        },
        styles.empty,
      )
    }
  }
  const slideShare = settling ? easeInOut(clamp01((now - slideStartedAt) / SLIDE_MS)) : 1
  for (const tile of dying) {
    drawTile(frame, board, tileW, tileH, tile.value, tile.x, tile.y, 1)
  }
  for (const tile of tiles) {
    const gx = tile.fromX + (tile.x - tile.fromX) * slideShare
    const gy = tile.fromY + (tile.y - tile.fromY) * slideShare
    let scale = 1
    const bornAge = now - tile.born
    if (bornAge < DELAY_MS) {
      continue
    }
    if (bornAge < DELAY_MS + APPEAR_MS) {
      scale = easeOut((bornAge - DELAY_MS) / APPEAR_MS)
    }
    const popAge = now - tile.mergedAt
    if (popAge < DELAY_MS) {
      if (tile.mergedAt > 0) {
        continue
      }
    } else if (popAge < DELAY_MS + POP_MS) {
      const share = (popAge - DELAY_MS) / POP_MS
      scale = share < 0.5 ? share * 2.4 : 1.2 - (share - 0.5) * 0.4
    }
    drawTile(frame, board, tileW, tileH, tile.value, gx, gy, scale)
  }
  centered(
    frame,
    block.x,
    board.y + boardH + 1,
    "arrows/WASD/HJKL · R restart · Q quit",
    boardW,
    styles.text,
  )
  if ((won && !keepGoing) || over) {
    const target = won && !keepGoing ? OVERLAY_WON : OVERLAY
    const share = clamp01((now - messageAt - OVERLAY_DELAY_MS) / OVERLAY_FADE_MS)
    const back = mix(target, BOARD, share)
    if (share > 0) {
      paint(frame, board, { bg: back })
      const isWon = won && !keepGoing
      const mid = board.y + Math.floor(boardH * 0.44)
      centered(frame, board.x, mid, isWon ? "You win!" : "Game over!", boardW, {
        fg: isWon ? CREAM : INK,
        bg: back,
        bold: true,
      })
      centered(
        frame,
        board.x,
        mid + 2,
        isWon ? "Enter keep going · R restart" : "R try again",
        boardW,
        { fg: isWon ? CREAM : INK, bg: back },
      )
    }
  }
}

function directionOf(key: Key) {
  if (key.ctrl || key.alt) {
    return null
  }
  const textKey = key.text.toLowerCase()
  if (key.name === "up" || textKey === "w" || textKey === "k") {
    return [0, -1] as const
  }
  if (key.name === "down" || textKey === "s" || textKey === "j") {
    return [0, 1] as const
  }
  if (key.name === "left" || textKey === "a" || textKey === "h") {
    return [-1, 0] as const
  }
  if (key.name === "right" || textKey === "d" || textKey === "l") {
    return [1, 0] as const
  }
  return null
}

newGame(0)

runApp({
  fps: 60,
  view,
  keys: (key, frame) => {
    const now = frame.time
    settle(now)
    if (matchesShortcut(key, "q") || matchesShortcut(key, "ctrl+c")) {
      process.exit(0)
    }
    if (!key.ctrl && !key.alt && matchesShortcut(key, "r")) {
      newGame(now)
      return true
    }
    if (won && !keepGoing) {
      if (key.name === "enter") {
        keepGoing = true
        messageAt = -1
      }
      return true
    }
    if (over || settling) {
      return true
    }
    const direction = directionOf(key)
    if (direction) {
      slide(direction[0], direction[1], now)
      return true
    }
    return false
  },
})
