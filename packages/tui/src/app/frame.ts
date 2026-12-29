import { type Cells, fill, type Rect, write } from "../cells/cells.ts"
import type { StyleInput, Styles } from "../cells/style.ts"
import type { AgentEntry } from "../primitive/primitive.ts"
import type { Key, MouseButton } from "../terminal/keys.ts"
import type { PixelSize } from "../terminal/terminal.ts"
import { defaultGlyphs, type Glyphs } from "./glyphs.ts"
import { defaultSpacing, type Spacing } from "./spacing.ts"
import { defaultTheme, type Theme } from "./theme.ts"
import type { FocusHooks, FocusTransactionApi } from "../agent/focus-transaction.ts"

/**
 * Where the focus went and why, for `onFocus` and `onBlur`.
 * @experimental
 */
interface FocusDetails {
  /** The component's id. */
  id: string
  /** The part that gained or lost the focus: `${id}/${part}`. */
  part: string
  /**
   * Why it changed: `"auto"`, `"tab"`, `"shift-tab"`, `"click"`, `"programmatic"`, `"restore"`, or
   * `"removed"`.
   */
  reason: string
}

/**
 * A part that layers over what's behind it, drawn while a frame is made: a dialog, or an open
 * menu. The last one drawn is on top and hears Escape and presses outside it.
 * @internal
 */
interface Layer {
  /** The part that draws it, such as `dialog/content`. */
  id: string
  /** The component it belongs to. */
  owner: string
  /** Where it is, for a press outside it. */
  rect: Rect
  /** Whether it blocks keys, clicks, and the focus behind it, as a dialog does. */
  modal: boolean
  /** Whether a point is on it: this rect, and its anchor's. Null when `rect` is all there is. */
  contains: ((x: number, y: number) => boolean) | null
  /** Its keys, seen before the focused part's, Tab included. */
  keysFirst: ((key: Key) => boolean) | null
  /** The component that owns `keysFirst`: a layer can carry an ancestor's handler. */
  keysFirstOwner: string
  /** Its own keys, after the focused part left the key alone. */
  keys: ((key: Key) => boolean) | null
  /** The component that owns `keys`. */
  keysOwner: string
  /** Closes it on Escape, after its own keys left the key alone. */
  onEscape: ((key: Key) => boolean) | null
  /** The component that owns `onEscape`. */
  onEscapeOwner: string
  /** Handles a press outside it. */
  onOutsidePress: ((key: Key) => boolean) | null
  /** The component that owns `onOutsidePress`. */
  onOutsidePressOwner: string
  /** The part or component id to focus when it opens. */
  initialFocus: string
  /** The part or component id to focus when it closes. */
  finalFocus: string
  /** Whether the focus goes back to where it was when it closes. True unless set. */
  restoreFocus: boolean
}

/** A part that takes keys while it has the focus, registered as a frame is drawn. */
interface Focusable {
  id: string
  /** The component it belongs to. */
  root: string
  /** Handles a key; true when it did. */
  keys: (key: Key) => boolean
  /** The id of the modal layer it is inside, or "" outside every one of them. */
  trap: string
  /** Where it goes in Tab order, or undefined to follow draw order. Negative leaves it out. */
  tabIndex: number | undefined
  /** Its component's `disabled`: skipped by Tab and `focus`. */
  disabled: boolean
  /** Takes Tab itself while focused, before the focus moves. */
  acceptsTab: boolean
  /** Its component's `autoFocus`: the part focused when nothing else is. */
  autoFocus: boolean
  onFocus: ((details: FocusDetails) => void) | undefined
  onBlur: ((details: FocusDetails) => void) | undefined
}

/**
 * How a pointer capture ends without a release.
 * @experimental
 */
interface PointerCaptureOptions {
  /** Runs when the terminal loses focus, or Escape cancels the capture. */
  onCancel?: () => void
  /** Whether Escape ends the capture first: a dialog behind it and the app never see the key. */
  cancelOnEscape?: boolean
  /** The button whose release ends the capture. Any release ends it unless set. */
  button?: MouseButton
}

/** @internal Where a part was drawn, for the mouse: the last one drawn at a cell is on top. */
interface Region {
  rect: Rect
  /** The part that takes the focus when it's clicked: this one, or the part it's drawn in. */
  owner: string
  /** The component that drew it: an agent step's policy is judged by this one. */
  root: string
  /** The id of the modal layer it is inside, or "" outside every one of them. */
  trap: string
  /** Whether the part is disabled: it takes no clicks, and no wheel report. */
  disabled: boolean
  /** The part's own keys, for a wheel turned into arrows under it. */
  keys: ((key: Key) => boolean) | null
  /** An item's action, as Enter on it. */
  press: ((key: Key) => void) | null
  /** The part's own mouse handling; true when it took the event. */
  mouse: ((key: Key) => boolean) | null
  /** The part's wheel handling; true when it took the event. */
  wheel: ((key: Key) => boolean) | null
}

/** A cursor's shape, as a terminal draws it: a block, an underline, or a bar. @experimental */
type CursorShape = "block" | "underline" | "bar"

/**
 * Where the terminal's cursor shows, and how it's drawn.
 * @experimental
 */
interface Cursor {
  x: number
  y: number
  /**
   * A block, an underline or a bar; the terminal's own when it isn't given. On leaving, the app
   * writes DECSCUSR 0, which a terminal draws as its default shape: xterm's blinking block.
   */
  shape?: CursorShape
  /** Whether the shape blinks: it does unless this is false. */
  blink?: boolean
}

/**
 * What a view draws into: the screen, its styles, and where the terminal's cursor goes.
 * @experimental
 */
interface Frame {
  cells: Cells
  styles: Styles
  /** What components draw with: the app's `theme`. */
  theme: Theme
  /**
   * The terminal's background as `#rrggbb`, once it has said what it is; null until then, and in
   * a terminal that doesn't say.
   */
  background: string | null
  /**
   * The tint of the terminal's background that a theme's `"auto"` surface is drawn in; null
   * until the background is known, with fewer than every color, and when the app turns
   * `surfaces` off.
   */
  tint: StyleInput | null
  /**
   * @internal Whether raised parts can have a surface: the app left `surfaces` on, in a terminal
   * that shows every color.
   */
  surfaces: boolean
  /**
   * @internal Whether the frame just drawn has anything whose look the surface changes: a
   * raised part, or a row resting on it. The answer draws the view only when it does.
   */
  surfaceUsed: boolean
  /** The glyphs components draw with: the app's, or `defaultGlyphs`. */
  glyphs: Glyphs
  /** The spacing components draw with: the app's, or `defaultSpacing`. */
  spacing: Spacing
  /** The whole screen. */
  rect: Rect
  /**
   * One cell's size in device pixels, as the terminal reports it, or null when it hasn't: an image
   * drawn at `rect.columns * cellSize.width` by `rect.rows * cellSize.height` pixels is sharp.
   */
  cellSize: PixelSize | null
  /**
   * The screen's size in device pixels, from the terminal's report or from `cellSize` and the
   * cells it has; null when neither says.
   */
  pixelSize: PixelSize | null
  /**
   * Where the cursor shows, or null to hide it. A text input sets it while focused. `shape` and
   * `blink` ask for how the terminal draws it, written only when they change; the terminal's
   * default shape comes back as the app stops.
   */
  cursor: Cursor | null
  /** Milliseconds from the app's start to this frame: what an animation is drawn at. */
  time: number
  /** Milliseconds since the frame before, 0 for the first: how far a game moves things. */
  delta: number
  /**
   * The frames the terminal got in the last second, measured: what an app at `fps` really shows.
   * Always 0 in a test app.
   */
  fps: number
  /**
   * Whether a key is down now, by its `base`: `"w"`, `"space"`, `"up"`, `"shift"`. Only an app
   * with `heldKeys` knows; see it for how sure this is.
   */
  held: (key: string) => boolean
  /**
   * Puts text on the system clipboard, through the terminal: it works over SSH too. Some terminals
   * ask first, or need it turned on.
   */
  copy: (text: string) => void
  /**
   * Asks for another frame, a sixtieth of a second from now, for something in motion. An app
   * without `fps` draws only when something changes: while a view calls this each frame, it keeps
   * drawing, and it stops once none does. `createSpring` and `createTransition` call it for you.
   */
  animate: () => void
  /**
   * Starts a pointer capture. `capturePointer(frame, ...)` and `installPointerCapture(frame)`
   * set it, so an app that never captures the pointer does not link the behavior.
   */
  capturePointer?: (handler: (key: Key) => boolean, options?: PointerCaptureOptions) => void
  /** Stops a capture without running its `onCancel`. Installed with `capturePointer`. */
  releasePointer?: () => void
  /** @internal Ends the running capture as its `onCancel` asks. Set while one runs. */
  cancelPointer?: () => void
  /**
   * @internal The modal layer the captured part was drawn inside, from the frame that took the
   * press: a modal layer that opens elsewhere ends the capture.
   */
  captureTrap: string
  /**
   * @internal Runs a key through the active pointer capture: 0 when it leaves the key alone,
   * 1 when a component took it, 2 when the app did, 3 when the capture took the report but
   * left it unhandled (the app then treats it as an unhandled mouse report). `capturePointer`
   * sets it, and it clears on release.
   */
  captureKey: ((key: Key) => 0 | 1 | 2 | 3) | null
  /** @internal Inside these bounds, only the last drag in a read moves the selection. */
  dragBounds: Rect | null
  /**
   * @internal Ends the active pointer capture: `true` runs its `onCancel`, `false` only stops it.
   * Null when nothing captures the pointer.
   */
  captureEnd?: ((cancel: boolean) => void) | null
  /** @internal Counts capture attempts, so a part can tell whether its own attempt is in force. */
  captureId?: number
  /**
   * @internal The component whose mouse handler is running, so a capture remembers which one
   * took the press.
   */
  pointerRoot: string
  /** @internal The modal layer the part whose mouse handler is running was drawn inside, or "". */
  pointerTrap: string
  /** @internal Whether this frame asked for another. */
  animating: boolean
  /** The cell the mouse was last at, in an app with `mouse`; -1 for both until it moves. */
  pointer: { x: number; y: number }
  /** @internal Whether images are drawn with the kitty graphics protocol. */
  graphics: boolean
  /** @internal What images send the terminal before the frame: their data and placements. */
  graphicsOut: Uint8Array[]
  /**
   * Whether the app wants the mouse captured now. It starts from the app's `mouse` option; set
   * it while drawing to switch capture after the frame. Off, the terminal's own selection works
   * with a plain drag, and the wheel arrives as arrow keys for the focused part.
   */
  mouse: boolean
  /** @internal Rows a wheel report scrolls a view, from the app's `wheelRows`. */
  wheelRows: number
  /** @internal The parts drawn this frame, for the mouse. */
  regions: Region[]
  /** @internal The focusable part being drawn, which an item inside it gives the focus to. */
  owner: string
  /** @internal Whether a part around the one being drawn is disabled. */
  blocked: boolean
  /** @internal The nearest part's keys below the one being drawn. */
  keysHandler: ((key: Key) => boolean) | null
  /** @internal The component that owns `keysHandler`. */
  keysHandlerOwner: string
  /** @internal */
  focusables: Focusable[]
  /** @internal */
  focused: string
  /** @internal Tells frames apart, for the components drawn in each. */
  serial: number
  /**
   * @internal Whether the frame is drawn once and dropped, as a printed block's is: the components
   * drawn in it keep nothing for a frame that comes again.
   */
  once: boolean
  /** @internal Counts the frames drawn. */
  generation: number
  /** @internal The components drawn this frame, by id. */
  seen: Set<string>
  /** @internal The next suffix to try for the ids of the components drawn without one. */
  suffixes: Map<string, number>
  /** @internal The id of the modal layer the part being drawn is inside, or "". */
  trap: string
  /**
   * @internal What each primitive does when a frame starts: it moves the components it drew last
   * frame into the map it looks them up in, and says how many it keeps.
   */
  primitiveSwaps: (() => number)[]
  /**
   * @internal How a primitive hands this frame the components it keeps for it, by the primitive's
   * slot: the store lives on the frame, so it ends with the app.
   */
  primitiveLoaders: Map<number, () => void>
  /** @internal How many components the primitives kept across the last frame. */
  primitiveCount: number
  /** @internal The components drawn this frame that agents can see. */
  agents: AgentEntry[]
  /** @internal Where parts marked secret or hidden were drawn, for agent screens. */
  privateParts: { rect: Rect; privacy: "secret" | "hidden" }[]
  /** @internal The layers drawn this frame, in draw order: the last is on top. */
  layers: Layer[]
  /**
   * @internal While an agent step runs, whether a component may receive what the step does: a key
   * for the owner of a keys-first part, or the end of a capture it holds. It holds for the whole
   * step, so a custom action and the modal cleanup the step causes are judged by the same policy.
   * Null for the user's own keys.
   */
  keysFirstAllowed: ((root: string) => boolean) | null
  /** @internal */
  redraw: () => void
  /**
   * Moves the focus to a part by its id, or to a component's id for its first part that takes
   * keys. False when it isn't drawn, takes no keys, or a dialog keeps it out.
   */
  focus: (id: string) => boolean
  /** @internal Moves the focus to a component's own part by the component's id. */
  focusComponent: (id: string) => boolean
  /** @internal Starts recording focus callbacks for one agent step. */
  beginFocusTransaction: () => void
  /**
   * @internal Ends the step: settles the view, delivers the queued focus callbacks that `allowed`
   * permits, or restores the focus snapshot behind the gate. False when it rolled back.
   */
  endFocusTransaction: (allowed: (root: string) => boolean, settle: () => void) => boolean
  /** @internal What the agent focus transaction reads and writes, set by the app loop. */
  focusHooks?: FocusHooks
  /** @internal The agent focus transaction, installed only when an agent uses the app. */
  focusTransaction?: FocusTransactionApi
}

let serials = 0

function createFrame(
  cells: Cells,
  styles: Styles,
  redraw: () => void,
  theme: Theme = defaultTheme,
  glyphs: Glyphs = defaultGlyphs,
  spacing: Spacing = defaultSpacing,
): Frame {
  const frame: Frame = {
    cells,
    styles,
    theme,
    background: null,
    tint: null,
    surfaces: false,
    surfaceUsed: false,
    glyphs,
    spacing,
    rect: { x: 0, y: 0, columns: cells.columns, rows: cells.rows },
    cellSize: null,
    pixelSize: null,
    cursor: null,
    time: 0,
    delta: 0,
    fps: 0,
    held: () => false,
    copy: () => {},
    animate: () => {},
    captureKey: null,
    captureEnd: null,
    captureId: 0,
    captureTrap: "",
    cancelPointer: undefined,
    dragBounds: null,
    pointerRoot: "",
    pointerTrap: "",
    animating: false,
    pointer: { x: -1, y: -1 },
    graphics: false,
    graphicsOut: [],
    mouse: false,
    wheelRows: 3,
    regions: [],
    owner: "",
    blocked: false,
    keysHandler: null,
    keysHandlerOwner: "",
    focusables: [],
    focused: "",
    serial: serials++,
    once: false,
    generation: 0,
    seen: new Set(),
    suffixes: new Map(),
    trap: "",
    primitiveSwaps: [],
    primitiveLoaders: new Map(),
    primitiveCount: 0,
    layers: [],
    keysFirstAllowed: null,
    agents: [],
    privateParts: [],
    redraw,
    focus: () => false,
    focusComponent: () => false,
    beginFocusTransaction: () => frame.focusTransaction?.begin(),
    endFocusTransaction: (allowed, settle) => frame.focusTransaction?.end(allowed, settle) ?? false,
  }
  return frame
}

/**
 * Writes one line of text at a point of the frame, clipped to `clip`, the frame's rect by default.
 * @experimental
 */
function text(
  frame: Frame,
  x: number,
  y: number,
  value: string,
  style: number | StyleInput = 0,
  clip: Rect = frame.rect,
) {
  if (y < clip.y || y >= clip.y + clip.rows) {
    return x
  }
  const id = typeof style === "number" ? style : frame.styles.style(style)
  return write(frame.cells, x, y, value, id, clip.x + clip.columns, clip.x)
}

/**
 * Fills a rect of the frame with spaces in `style`: a background.
 * @experimental
 */
function paint(frame: Frame, rect: Rect, style: number | StyleInput = 0) {
  fill(frame.cells, rect, typeof style === "number" ? style : frame.styles.style(style))
}

/**
 * One part of a split: a number of cells, a percentage of the space, a share of what's left, and
 * bounds on the result. `cells` takes precedence over `percent`; `grow` adds a share of the space
 * left after both.
 * @experimental
 */
interface SplitSizeOptions {
  /** A fixed number of cells. */
  cells?: number
  /** A percentage of the space left after the gaps. */
  percent?: number
  /** The smallest size the part takes, in cells. */
  min?: number
  /** The largest size the part takes, in cells. */
  max?: number
  /** A share of the space left after `cells` and `percent`, next to other grow parts. */
  grow?: number
}

/**
 * A size in `split`: a positive number is that many cells, a negative number is a share of what's
 * left, and an object sets cells, a percentage, a share of what's left, and limits.
 * @experimental
 */
type SplitSize = number | SplitSizeOptions

/** The sizes `split` takes: numbers, objects, or either. */
type SplitSizes = readonly number[] | readonly SplitSize[]

/** Where a rect goes inside another. @experimental */
type Align = "start" | "center" | "end"

interface SplitPart {
  size: number
  weight: number
  percent: number
  min: number
  max: number
}

function finite(value: number | undefined, fallback: number) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback
}

function resolveSize(size: SplitSize): SplitPart {
  if (typeof size === "number") {
    const value = finite(size, 0)
    return value >= 0
      ? { size: Math.floor(value), weight: 0, percent: 0, min: 0, max: Infinity }
      : { size: 0, weight: -value, percent: 0, min: 0, max: Infinity }
  }
  const grow = Math.max(0, finite(size.grow, 0))
  const min = Math.max(0, Math.floor(finite(size.min, 0)))
  const max = size.max === undefined ? Infinity : Math.max(min, Math.floor(finite(size.max, 0)))
  if (size.cells !== undefined) {
    return {
      size: Math.max(0, Math.floor(finite(size.cells, 0))),
      weight: grow,
      percent: 0,
      min,
      max,
    }
  }
  return {
    size: 0,
    weight: grow,
    percent: Math.max(0, finite(size.percent, 0)),
    min,
    max,
  }
}

/** Gives `amount` cells to the parts by `weight`, filling each to its `max`. */
function growParts(parts: SplitPart[], amount: number) {
  let pool = amount
  let active = parts.filter((part) => part.weight > 0 && part.size < part.max)
  while (pool > 0 && active.length > 0) {
    let weights = 0
    for (const part of active) {
      weights += part.weight
    }
    let given = 0
    let capped = false
    for (const part of active) {
      const share = Math.floor((pool * part.weight) / weights)
      const room = part.max - part.size
      if (share > room) {
        capped = true
      }
      const take = Math.max(0, Math.min(share, room))
      part.size += take
      given += take
    }
    pool -= given
    active = active.filter((part) => part.size < part.max)
    // Without a limit, what the floors left over is rounding: the last share takes it, as
    // negative sizes always did. A capped share goes back around to the others.
    if (pool > 0 && active.length > 0 && !capped) {
      const last = active[active.length - 1]
      const take = Math.min(pool, last.max - last.size)
      last.size += take
      pool -= take
      active = active.filter((part) => part.size < part.max)
    }
  }
}

function numericSizes(sizes: SplitSizes) {
  for (const size of sizes) {
    if (typeof size !== "number") {
      return false
    }
  }
  return true
}

/** Whether every size from `start` on is a fixed count of cells. */
function fixedAfter(sizes: SplitSizes, start: number) {
  for (let index = start; index < sizes.length; index++) {
    const later = sizes[index]
    if (typeof later !== "number" || (later < 0 && Number.isFinite(later))) {
      return false
    }
  }
  return true
}

/** A split size in whole cells: a share keeps its fraction, and anything that isn't a number is 0. */
function splitCells(value: number) {
  if (!Number.isFinite(value)) {
    return 0
  }
  return value > 0 ? Math.floor(value) : value
}

/** A gap of whole cells: a positive number floored, and 0 for one that isn't. */
function splitGap(gap: number) {
  return Number.isFinite(gap) && gap > 0 ? Math.floor(gap) : 0
}

/** The numeric split as it was: a share of what's left, and the last share takes the rounding. */
function splitNumbers(rect: Rect, direction: "rows" | "columns", sizes: SplitSizes, gap: number) {
  const total = direction === "rows" ? rect.rows : rect.columns
  const step = splitGap(gap)
  let fixed = step * Math.max(0, sizes.length - 1)
  let shares = 0
  for (let index = 0; index < sizes.length; index++) {
    const value = sizes[index]
    const size = typeof value === "number" ? splitCells(value) : 0
    if (size >= 0) {
      fixed += size
    } else {
      shares -= size
    }
  }
  const left = Math.max(0, total - fixed)
  const out: Rect[] = []
  let at = 0
  let given = 0
  for (let index = 0; index < sizes.length; index++) {
    const value = sizes[index]
    const size = typeof value === "number" ? splitCells(value) : 0
    let length = size >= 0 ? size : Math.floor((left * -size) / Math.max(1, shares))
    if (size < 0) {
      given += length
      if (fixedAfter(sizes, index + 1)) {
        length += left - given
      }
    }
    const start = Math.min(at, total)
    length = Math.max(0, Math.min(length, total - start))
    out.push(
      direction === "rows"
        ? { x: rect.x, y: rect.y + start, columns: rect.columns, rows: length }
        : { x: rect.x + start, y: rect.y, columns: length, rows: rect.rows },
    )
    at = start + length + step
  }
  return out
}

/**
 * Splits a rect into rows or columns. A positive number is that many cells; a negative number is a
 * share of what's left; an object sets `cells`, `percent`, `min`, `max` and `grow`. Gaps are taken
 * out first, then cells, then percentages of the space left, then grow shares divide the rest.
 * Limits clamp each part, and the last parts shrink so the result never exceeds the rect. Numbers
 * alone keep the original split, where the last share takes the rounding.
 * @experimental
 */
function split(rect: Rect, direction: "rows" | "columns", sizes: SplitSizes, gap = 0) {
  if (numericSizes(sizes)) {
    return splitNumbers(rect, direction, sizes, gap)
  }
  const total = direction === "rows" ? rect.rows : rect.columns
  const step = splitGap(gap)
  const available = Math.max(0, total - step * Math.max(0, sizes.length - 1))
  const parts: SplitPart[] = []
  for (const size of sizes) {
    parts.push(resolveSize(size))
  }
  let percentTotal = 0
  for (const part of parts) {
    if (part.percent > 0) {
      percentTotal += part.percent
      part.size = Math.floor((available * part.percent) / 100)
    }
    part.size = Math.max(part.min, Math.min(part.max, part.size))
  }
  let used = 0
  for (const part of parts) {
    used += part.size
  }
  if (used < available) {
    const grow = parts.filter((part) => part.weight > 0)
    if (grow.length > 0) {
      growParts(grow, available - used)
    } else if (percentTotal >= 100) {
      // The floors of full-width percentages leave cells over; the last ones take them.
      let left = available - used
      let moved = left > 0
      while (left > 0 && moved) {
        moved = false
        for (let index = parts.length - 1; index >= 0 && left > 0; index--) {
          const part = parts[index]
          if (part.percent > 0 && part.size < part.max) {
            part.size++
            left--
            moved = true
          }
        }
      }
    }
  }
  let excess = -available
  for (const part of parts) {
    excess += part.size
  }
  // The last parts give up what does not fit, but not below their minimum.
  for (let index = parts.length - 1; index >= 0 && excess > 0; index--) {
    const room = parts[index].size - parts[index].min
    const take = Math.min(room, excess)
    parts[index].size -= take
    excess -= take
  }
  const out: Rect[] = []
  let at = 0
  for (const part of parts) {
    const start = Math.min(at, total)
    const length = Math.max(0, Math.min(part.size, total - start))
    out.push(
      direction === "rows"
        ? { x: rect.x, y: rect.y + start, columns: rect.columns, rows: length }
        : { x: rect.x + start, y: rect.y, columns: length, rows: rect.rows },
    )
    at = start + length + step
  }
  return out
}

/**
 * A rect of `width` by `height` aligned inside another. Sizes are clipped to the rect, and the
 * position follows `horizontal` and `vertical`: `"start"` (the default), `"center"`, or `"end"`.
 * @experimental
 */
function align(
  rect: Rect,
  options: { width?: number; height?: number; horizontal?: Align; vertical?: Align } = {},
) {
  const width = Math.max(0, Math.min(Math.floor(finite(options.width, rect.columns)), rect.columns))
  const height = Math.max(0, Math.min(Math.floor(finite(options.height, rect.rows)), rect.rows))
  const horizontal = options.horizontal ?? "start"
  const vertical = options.vertical ?? "start"
  return {
    x:
      rect.x +
      (horizontal === "center"
        ? Math.floor((rect.columns - width) / 2)
        : horizontal === "end"
          ? rect.columns - width
          : 0),
    y:
      rect.y +
      (vertical === "center"
        ? Math.floor((rect.rows - height) / 2)
        : vertical === "end"
          ? rect.rows - height
          : 0),
    columns: width,
    rows: height,
  }
}

/**
 * The rect inside another, by `padding` cells on every side, or `[vertical, horizontal]`.
 * @experimental
 */
function inset(rect: Rect, padding: number | readonly [number, number]) {
  const vertical = typeof padding === "number" ? padding : padding[0]
  const horizontal = typeof padding === "number" ? padding : padding[1]
  return {
    x: rect.x + horizontal,
    y: rect.y + vertical,
    columns: Math.max(0, rect.columns - horizontal * 2),
    rows: Math.max(0, rect.rows - vertical * 2),
  }
}

/**
 * A rect of `columns` by `rows` centered in another: where a dialog goes. Sizes are floored and
 * clipped to the rect, and stay at zero or above, as `align` does.
 * @experimental
 */
function center(rect: Rect, columns: number, rows: number) {
  return align(rect, { width: columns, height: rows, horizontal: "center", vertical: "center" })
}

export {
  align,
  type Align,
  center,
  createFrame,
  type Cursor,
  type CursorShape,
  type Focusable,
  type FocusDetails,
  type Frame,
  inset,
  type Layer,
  type PointerCaptureOptions,
  paint,
  type Region,
  split,
  type SplitSize,
  type SplitSizeOptions,
  text,
}
