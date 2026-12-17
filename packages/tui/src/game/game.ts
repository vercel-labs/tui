import { type Rect, setCell } from "../cells/cells.ts"
import type { StyleInput, Styles } from "../cells/style.ts"
import type { Frame } from "../app/frame.ts"
import { codePointWidth } from "../text/width.ts"

// A tiny amount under a cell: a box whose edge is exactly on a cell's edge isn't in that cell.
const EDGE = 1e-6
// The longest move a body makes at once, in cells, so a fast one can't pass through a wall.
const REACH = 0.5
const MAX_TICKS = 1000

/**
 * How a sprite or tilemap draws one of its characters: the character it draws, when that isn't
 * the character itself, and its style.
 * @experimental
 */
interface Paint extends StyleInput {
  /** What it draws instead of the key: `"r": { char: "█", fg: "#ff5f5f" }`. */
  char?: string
}

/**
 * One kind of tile of a tilemap: how it draws, and whether bodies stop at it.
 * @experimental
 */
interface Tile extends Paint {
  /** Whether `moveBody` stops a body at it. */
  solid?: boolean
}

/** The code point a paint draws for `key`, or 0 for one that isn't a cell wide. */
function drawnOf(key: string, paint: Paint | undefined) {
  const drawn = paint?.char ?? key
  const codePoint = drawn.codePointAt(0) ?? 0
  return codePointWidth(codePoint) === 1 ? codePoint : 0
}

/** Each paint's style id in `styles`, kept until the styles change or their tables start over. */
function createPalette<T extends Paint>(paints: (T | undefined)[]) {
  const ids: number[] = paints.map(() => 0)
  let resolved: Styles | null = null
  let resolvedGeneration = -1
  return function idsFor(styles: Styles) {
    const generation = styles.generation()
    if (resolved !== styles || resolvedGeneration !== generation) {
      resolved = styles
      resolvedGeneration = generation
      paints.forEach((paint, index) => {
        ids[index] = paint ? styles.style(paint) : 0
      })
    }
    return ids
  }
}

/**
 * A picture of characters, a string a row, that a game draws where its thing is. Each character
 * draws as itself, or as its `palette` says: `{ r: { char: "█", fg: "#ff5f5f" } }`. A space, and a
 * character that isn't one cell wide, is transparent: what's under it shows through.
 * @experimental
 */
function createSprite(art: readonly string[], palette: Record<string, Paint> = {}) {
  let columns = 0
  for (const line of art) {
    columns = Math.max(columns, Array.from(line).length)
  }
  const rows = art.length
  // Each cell's code point, 0 where it's transparent, and the index of its paint.
  const chars = new Int32Array(columns * rows)
  const paints = new Uint16Array(columns * rows)
  const keys: string[] = []
  const used: (Paint | undefined)[] = []
  art.forEach((line, row) => {
    let column = 0
    for (const key of line) {
      if (key !== " ") {
        let index = keys.indexOf(key)
        if (index < 0) {
          index = keys.length
          keys.push(key)
          used.push(palette[key])
        }
        chars[row * columns + column] = drawnOf(key, palette[key])
        paints[row * columns + column] = index
      }
      column++
    }
  })
  return { columns, rows, chars, paints, idsFor: createPalette(used) }
}

/** @experimental */
type Sprite = ReturnType<typeof createSprite>

/**
 * Draws a sprite with its top left at a cell, rounded, and only inside `clip`: the frame by
 * default, or the part of the screen the game is in.
 * @experimental
 */
function drawSprite(frame: Frame, sprite: Sprite, x: number, y: number, clip: Rect = frame.rect) {
  const ids = sprite.idsFor(frame.styles)
  const left = Math.round(x)
  const top = Math.round(y)
  const right = clip.x + clip.columns
  const bottom = clip.y + clip.rows
  for (let row = 0; row < sprite.rows; row++) {
    const screenY = top + row
    if (screenY < clip.y || screenY >= bottom) {
      continue
    }
    for (let column = 0; column < sprite.columns; column++) {
      const screenX = left + column
      const at = row * sprite.columns + column
      const codePoint = sprite.chars[at] ?? 0
      if (codePoint && screenX >= clip.x && screenX < right) {
        setCell(frame.cells, screenX, screenY, codePoint, ids[sprite.paints[at] ?? 0] ?? 0)
      }
    }
  }
}

/**
 * A grid of tiles, a string a row, a character a tile: `#` for a wall, `.` for the floor, as
 * `tiles` says. A character `tiles` doesn't name draws as itself, and isn't solid. Outside the
 * map is solid, so nothing walks off it.
 * @experimental
 */
function createTilemap(rows: readonly string[], tiles: Record<string, Tile>) {
  let columns = 0
  for (const line of rows) {
    columns = Math.max(columns, Array.from(line).length)
  }
  const keys: string[] = [" "]
  const kinds: (Tile | undefined)[] = [tiles[" "]]
  const drawn: number[] = [drawnOf(" ", tiles[" "])]
  const solids: number[] = [tiles[" "]?.solid ? 1 : 0]
  const indexOf = (key: string) => {
    let index = keys.indexOf(key)
    if (index < 0) {
      index = keys.length
      keys.push(key)
      kinds.push(tiles[key])
      drawn.push(drawnOf(key, tiles[key]))
      solids.push(tiles[key]?.solid ? 1 : 0)
    }
    return index
  }
  for (const key of Object.keys(tiles)) {
    indexOf(key)
  }
  const cells = new Uint16Array(columns * rows.length)
  rows.forEach((line, row) => {
    let column = 0
    for (const key of line) {
      cells[row * columns + column] = indexOf(key)
      column++
    }
  })
  const map = {
    columns,
    rows: rows.length,
    /** @internal Each cell's tile, by its index in `keys`. */
    cells,
    /** @internal */
    keys,
    /** @internal */
    drawn,
    /** @internal */
    solids,
    /** @internal */
    idsFor: createPalette(kinds),
    /** The tile's character at a cell, or "" outside the map. */
    get(x: number, y: number) {
      const column = Math.floor(x)
      const row = Math.floor(y)
      if (!(column >= 0 && row >= 0 && column < columns && row < map.rows)) {
        return ""
      }
      return keys[cells[row * columns + column] ?? 0] ?? " "
    },
    /** Puts a tile at a cell: a gem picked up becomes floor. Outside the map it does nothing. */
    set(x: number, y: number, key: string) {
      const column = Math.floor(x)
      const row = Math.floor(y)
      if (column >= 0 && row >= 0 && column < columns && row < map.rows) {
        cells[row * columns + column] = indexOf(key)
      }
    },
    /** Whether the cell is a solid tile, or outside the map. */
    solid(x: number, y: number) {
      const column = Math.floor(x)
      const row = Math.floor(y)
      if (!(column >= 0 && row >= 0 && column < columns && row < map.rows)) {
        return true
      }
      return solids[cells[row * columns + column] ?? 0] === 1
    },
    /** Where each tile of a character is, top to bottom: where the player and gems start. */
    find(key: string) {
      const index = keys.indexOf(key)
      const out: { x: number; y: number }[] = []
      if (index < 0) {
        return out
      }
      for (let at = 0; at < cells.length; at++) {
        if (cells[at] === index) {
          out.push({ x: at % columns, y: Math.floor(at / columns) })
        }
      }
      return out
    },
  }
  return map
}

/** @experimental */
type Tilemap = ReturnType<typeof createTilemap>

/**
 * Where a game's view of a map is: the map cell at the view's top left. `follow` keeps a point,
 * the player, in the middle of the view, and the view inside the map.
 * @experimental
 */
function createCamera() {
  const camera = {
    x: 0,
    y: 0,
    /** Centers `x`, `y` in a view of `columns` by `rows`, kept inside `map` when it's bigger. */
    follow(x: number, y: number, columns: number, rows: number, map: Tilemap) {
      if (
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        !Number.isFinite(columns) ||
        !Number.isFinite(rows)
      ) {
        return
      }
      camera.x = Math.round(clamp(x - columns / 2, 0, map.columns - columns))
      camera.y = Math.round(clamp(y - rows / 2, 0, map.rows - rows))
    },
  }
  return camera
}

/** @experimental */
type Camera = ReturnType<typeof createCamera>

function clamp(value: number, low: number, high: number) {
  return high < low ? 0 : Math.max(low, Math.min(high, value))
}

/**
 * Draws the part of a map that `camera` sees into `rect`. Draw the map first, then the sprites
 * at `rect.x + x - camera.x`, `rect.y + y - camera.y`.
 * @experimental
 */
function drawTilemap(frame: Frame, map: Tilemap, rect: Rect, camera: Camera) {
  if (
    !Number.isFinite(rect.x) ||
    !Number.isFinite(rect.y) ||
    !Number.isFinite(rect.columns) ||
    !Number.isFinite(rect.rows)
  ) {
    return
  }
  const ids = map.idsFor(frame.styles)
  const left = Math.max(0, Math.floor(-rect.x), Math.ceil(-camera.x))
  const top = Math.max(0, Math.floor(-rect.y), Math.ceil(-camera.y))
  const mapLeft = left + camera.x
  const mapTop = top + camera.y
  const screenLeft = rect.x + left
  const screenTop = rect.y + top
  const width = Math.min(
    rect.columns - left,
    Math.ceil(frame.cells.columns - screenLeft),
    Math.ceil(map.columns - mapLeft),
  )
  const height = Math.min(
    rect.rows - top,
    Math.ceil(frame.cells.rows - screenTop),
    Math.ceil(map.rows - mapTop),
  )
  for (let y = 0; y < height; y++) {
    const mapY = mapTop + y
    for (let x = 0; x < width; x++) {
      const index = map.cells[mapY * map.columns + mapLeft + x] ?? 0
      const codePoint = map.drawn[index] ?? 0
      if (codePoint) {
        setCell(frame.cells, screenLeft + x, screenTop + y, codePoint, ids[index] ?? 0)
      }
    }
  }
}

/**
 * Whether two boxes overlap: a box is a rect in cells, which can be fractions of one. Boxes that
 * only touch don't.
 * @experimental
 */
function overlaps(a: Rect, b: Rect) {
  return a.x < b.x + b.columns && b.x < a.x + a.columns && a.y < b.y + b.rows && b.y < a.y + a.rows
}

/**
 * Whether any cell under the box is solid. A box that reaches outside the map is solid too, since
 * the map is solid there.
 */
function blocked(map: Tilemap, box: Rect) {
  const left = Math.floor(box.x + EDGE)
  const right = Math.floor(box.x + box.columns - EDGE)
  const top = Math.floor(box.y + EDGE)
  const bottom = Math.floor(box.y + box.rows - EDGE)
  if (left > right || top > bottom) {
    return false
  }
  if (!(left >= 0 && top >= 0 && right < map.columns && bottom < map.rows)) {
    return true
  }
  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      if (map.solid(x, y)) {
        return true
      }
    }
  }
  return false
}

/**
 * Which sides of a body `moveBody` stopped it on: `hit & Hit.bottom` is standing on the ground.
 * @experimental
 */
const Hit = { left: 1, right: 2, top: 4, bottom: 8 } as const

/**
 * Moves a body, a box in cells, by `dx` across then `dy` down, and stops it against the map's
 * solid tiles: it ends flush with what it hit. Returns the sides it hit, as `Hit`'s bits, 0 when
 * it hit nothing. The map's edge stops it like a wall, so it never walks past it; a body or a move
 * that isn't a number stays where it is; and a box with no cell under it passes through the map.
 * @experimental
 */
function moveBody(map: Tilemap, body: Rect, dx: number, dy: number) {
  if (
    !Number.isFinite(body.x) ||
    !Number.isFinite(body.y) ||
    !Number.isFinite(body.columns) ||
    !Number.isFinite(body.rows)
  ) {
    return 0
  }
  let hit = 0
  for (let axis = 0; axis < 2; axis++) {
    const across = axis === 0
    let left = across ? dx : dy
    if (!Number.isFinite(left)) {
      continue
    }
    let strides = 2 * (across ? map.columns : map.rows) + 4
    while (left !== 0) {
      const step = strides-- > 0 ? Math.max(-REACH, Math.min(REACH, left)) : left
      left -= step
      if (across) {
        body.x += step
      } else {
        body.y += step
      }
      if (!blocked(map, body)) {
        continue
      }
      // Back to the edge of the cell it moved into.
      if (across) {
        body.x =
          step > 0
            ? Math.floor(body.x + body.columns - EDGE) - body.columns
            : Math.floor(body.x + EDGE) + 1
        hit |= step > 0 ? Hit.right : Hit.left
      } else {
        body.y =
          step > 0
            ? Math.floor(body.y + body.rows - EDGE) - body.rows
            : Math.floor(body.y + EDGE) + 1
        hit |= step > 0 ? Hit.bottom : Hit.top
      }
      left = 0
    }
  }
  return hit
}

/**
 * Whether any cell under the box holds one of a tile's character: a player on a gem, or in lava.
 * @experimental
 */
function touches(map: Tilemap, box: Rect, key: string) {
  const left = Math.floor(box.x + EDGE)
  const right = Math.floor(box.x + box.columns - EDGE)
  const top = Math.floor(box.y + EDGE)
  const bottom = Math.floor(box.y + box.rows - EDGE)
  if (!(left <= right && top <= bottom)) {
    return false
  }
  if (key === "" && (left < 0 || top < 0 || right >= map.columns || bottom >= map.rows)) {
    return true
  }
  const fromX = Math.max(0, left)
  const toX = Math.min(map.columns - 1, right)
  const fromY = Math.max(0, top)
  const toY = Math.min(map.rows - 1, bottom)
  for (let y = fromY; y <= toY; y++) {
    for (let x = fromX; x <= toX; x++) {
      if (map.get(x, y) === key) {
        return true
      }
    }
  }
  return false
}

/** @experimental */
interface FixedStepOptions {
  /** How many times a second `tick` runs: 60 by default, and 1000 at most. */
  rate?: number
  /**
   * The most time one frame catches up, in milliseconds: after a stall, the game slows for a
   * moment rather than running hundreds of ticks at once. 250 by default, and 1000 ticks at most.
   */
  most?: number
}

/**
 * Runs a game's `tick` at a fixed rate, whatever the frame rate: the same moves give the same
 * game on every machine. Call `update(frame)` in the view each frame; it runs as many ticks as the
 * time since the last frame holds, and returns how far it is to the next one, 0 to 1, to draw
 * things between where they were and where they are with `lerp`. It asks for the next frame, so
 * an app without `fps` keeps drawing.
 * @experimental
 */
function createFixedStep(tick: (seconds: number) => void, options: FixedStepOptions = {}) {
  const rate = options.rate ?? 60
  const catchUp = options.most ?? 250
  const perSecond = Number.isFinite(rate) && rate > 0 ? Math.min(rate, 1000) : 60
  const step = 1000 / Math.max(1, perSecond)
  const wanted = Number.isFinite(catchUp) && catchUp >= 0 ? catchUp : 250
  const most = Math.max(step, Math.min(wanted, step * MAX_TICKS))
  // The frame time it last ran to, or -1 when it starts again from the next frame.
  let last = -1
  let owed = 0
  const fixed = {
    /** How far it is between the last tick and the next, as of the last `update`. */
    alpha: 0,
    /** The ticks it has run. */
    ticks: 0,
    /** Runs the ticks this frame owes, and returns `alpha`. */
    update(frame: Frame) {
      frame.animate()
      if (Number.isFinite(frame.time)) {
        owed += last < 0 ? 0 : Math.min(most, Math.max(0, frame.time - last))
        last = frame.time
      }
      let ran = 0
      while (owed >= step && ran < MAX_TICKS) {
        owed -= step
        ran++
        fixed.ticks++
        tick(step / 1000)
      }
      if (owed >= step) {
        owed = 0
      }
      fixed.alpha = owed / step
      return fixed.alpha
    },
    /** Starts again from the next frame, after a pause: the time paused isn't caught up. */
    reset() {
      last = -1
      owed = 0
      fixed.alpha = 0
    },
  }
  return fixed
}

/** @experimental */
type FixedStep = ReturnType<typeof createFixedStep>

/**
 * The number `amount` of the way from `from` to `to`: where to draw a thing between ticks.
 * @experimental
 */
function lerp(from: number, to: number, amount: number) {
  return from + (to - from) * amount
}

export {
  type Camera,
  createCamera,
  createFixedStep,
  createSprite,
  createTilemap,
  drawSprite,
  drawTilemap,
  type FixedStep,
  type FixedStepOptions,
  Hit,
  lerp,
  moveBody,
  overlaps,
  type Paint,
  type Sprite,
  type Tile,
  type Tilemap,
  touches,
}
