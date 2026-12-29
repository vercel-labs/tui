import { type Cells, cellText, clear, createCells, rowText } from "../cells/cells.ts"
import { type ColorDepth, colorDepthOf, createRenderer } from "../cells/renderer.ts"
import {
  BOLD,
  type Color,
  createStyles,
  DIM,
  INVERSE,
  ITALIC,
  PACKED,
  packedColor,
  RGB,
  STRIKETHROUGH,
  type Styles,
  UNDERLINE,
} from "../cells/style.ts"
import {
  createKeyReader,
  type Key,
  type KeyName,
  type KeyReaderOptions,
  matchesShortcut,
  type Mouse,
  type MouseAction,
  shortcutParts,
} from "../terminal/keys.ts"
import type { Rect } from "../cells/cells.ts"
import {
  bindTerminal,
  type MouseOptions,
  type PixelSize,
  plainOutput,
  type SignalName,
  type TerminalInput,
  type TerminalOutput,
} from "../terminal/terminal.ts"
import type { AgentApp } from "../agent/agent.ts"
import { takeControlledChange } from "../primitive/primitive.ts"
import { createFrame, type Focusable, type Frame, type Layer } from "./frame.ts"
import { defaultGlyphs, type Glyphs, mergeGlyphs } from "./glyphs.ts"
import { defaultSpacing, mergeSpacing, type Spacing } from "./spacing.ts"
import {
  backgroundFrom,
  beginDraw,
  defaultTheme,
  endDraw,
  surfaceFor,
  type Theme,
} from "./theme.ts"

/**
 * What lets AI agents use an app: `agentServer` from `tui/agent` makes one.
 * @experimental
 */
interface AppAgent {
  /** Serves `yourapp mcp` and returns true when that's the command; the app then stays off the terminal. */
  serve: () => boolean
  /** Lets agents use the app once it runs. */
  listen: (app: AgentApp) => void
}

/** @experimental */
interface AppOptions {
  /** Draws the whole screen. Called again for every frame that changed. */
  view: (frame: Frame) => void
  /** Keys no focused part took. True when it handled one. */
  keys?: (key: Key, frame: Frame) => boolean
  /** Where frames and control sequences go: stdout by default. */
  output?: TerminalOutput
  /** Where keys come from: stdin by default. */
  input?: TerminalInput
  /** Colors to draw in; read from the environment by default. */
  colors?: ColorDepth
  /** The styles components draw with; `defaultTheme` when it isn't given. */
  theme?: Theme
  /** The glyphs components draw with, over `defaultGlyphs`: only the ones the app changes. */
  glyphs?: Partial<Glyphs>
  /** The spacing components draw with, over `defaultSpacing`: only what the app changes. */
  spacing?: Partial<Spacing>
  /**
   * Draws inline in this many rows below the cursor, under what the terminal already shows,
   * instead of on the alternate screen: a command's prompt or progress. Its last frame stays when
   * the app stops, without its blank rows at the bottom.
   */
  rows?: number
  /**
   * Draws this many frames a second while the app runs, for animations and games: each frame's
   * `time` and `delta` say when it's drawn. Without it, the app draws only when something changes.
   */
  fps?: number
  /**
   * Knows which keys are held, for games: `frame.held("w")`. In a terminal with the kitty keyboard
   * protocol, a key is held from its press to its release. In others, which never say a key is let
   * go, a key counts as held until a moment after its last press or repeat, so a tap lasts that
   * moment too. Releases, the modifiers alone and the focus never reach components or `keys`.
   */
  heldKeys?: boolean
  /**
   * Whether a multiplexer in front of the terminal passes the graphics protocol's escapes on, as
   * `passthroughOf` answers it: images then go out wrapped for it to pass on.
   */
  graphicsPassthrough?: boolean
  /**
   * Calls `onFocusChange` when the window gets or loses the focus, as a terminal reports it while
   * the mouse is on: `true` for focus, `false` for blur. An app that shows another program's
   * screen can pass the report on to it.
   */
  onFocusChange?: (focused: boolean) => void
  /**
   * How long the key reader holds a partial escape sequence: `escapeDelay` for a lone Esc, and
   * `sequenceDelay` for an unfinished one. `createKeyReader`'s defaults: 25 ms and 250 ms.
   */
  keyDelays?: KeyReaderOptions
  /**
   * How much of the mouse the app takes on the alternate screen.
   *
   * `true` takes all of it: a click focuses the part under it and presses an item, and
   * `frame.pointer` follows the pointer. The wheel scrolls the nearest scrollable part under it
   * (a `ScrollArea`, `Listbox`, `Table` or `Tree`), without moving the focus or the selection, and
   * bubbles to the scrollable part around it when it's at an end. What no part takes goes to
   * `keys`, as a `mouse` key.
   *
   * `{ motion: false }` takes clicks and the wheel only; pointer moves and drags don't arrive.
   * Selecting text needs the terminal's override key: Shift in most terminals, Option in iTerm2
   * and Terminal.app.
   *
   * `false`, the default, keeps the terminal's own selection on a plain drag and leaves alternate
   * scroll on: the wheel arrives as Up/Down (and Left/Right) arrow keys, so the focused part
   * scrolls or moves its highlight. The terminal reports no pointer position, so the part with
   * the focus moves, not the part under the pointer. xterm, Ghostty, iTerm2, kitty, and WezTerm
   * provide this; Terminal.app has a profile setting, Scroll alternate screen, instead.
   *
   * A view can change capture while it runs by setting `frame.mouse`.
   */
  mouse?: boolean | MouseOptions
  /**
   * Rows a wheel report scrolls a view: 3 unless set. A `ScrollArea`'s own `wheelRows` takes
   * precedence.
   */
  wheelRows?: number
  /**
   * Whether fields, buttons and resting rows are drawn on a surface, a tint of the terminal's
   * background, once the terminal says what that is. They are unless this is false. A theme
   * that sets `surface` itself is left alone either way.
   */
  surfaces?: boolean
  /**
   * Turns wheel reports into the arrow keys for every part, as earlier versions did: over a
   * `Listbox` it moves the highlight. Parts can also opt in with their own `wheelAsArrows`.
   * False unless set. With the mouse off (`false`), the terminal already sends the wheel as arrow
   * keys, so this changes nothing there.
   */
  wheelAsArrows?: boolean
  /**
   * Lets AI agents use the app, from `agentServer` in `tui/agent`: only apps that import it carry
   * the code.
   */
  agent?: AppAgent
  /**
   * Runs when SIGHUP, SIGINT, SIGQUIT or SIGTERM ends the app, after the terminal is put back.
   * Its promise is awaited, up to two seconds, before the process exits with the signal's code,
   * so async cleanup can finish when a multiplexer pane closes the app. Errors are ignored and
   * the app exits anyway.
   */
  onSignal?: (signal: SignalName) => void | Promise<void>
}

// How long a key counts as held after its last press, in a terminal that never says it's let go:
// longer than the wait before a held key starts to repeat.
const HOLD_WITHOUT_RELEASE = 500

/**
 * Whether the terminal draws images with the kitty graphics protocol's placeholders, from its
 * environment: kitty and Ghostty do, and nothing inside tmux or screen, which don't pass it on.
 * @internal
 */
// The terminal names that draw images with the kitty graphics protocol's placeholders.
/** @internal */
function imageTerm(term: string) {
  return term === "xterm-kitty" || term === "xterm-ghostty" || term === "xterm-rex"
}

/**
 * Whether the terminal draws images with the kitty graphics protocol's placeholders, from its
 * environment: kitty, Ghostty and Rex do, and nothing inside tmux or screen, which don't pass it
 * on: see `passthroughOf` for tmux.
 * @internal
 */
function graphicsOf(env: Record<string, string | undefined>) {
  if (env.TMUX || (env.TERM ?? "").startsWith("screen")) {
    return false
  }
  // TERM, which each terminal sets for what it runs: TERM_PROGRAM passes on to a terminal started
  // from another, and is what tells Rex apart on Windows, where it names itself xterm-256color.
  return imageTerm(env.TERM ?? "") || env.TERM_PROGRAM === "rex"
}

// The bytes that start and end a passthrough DCS: `ESC P tmux;` and `ESC \`.
const DCS_START = [27, 80, 116, 109, 117, 120, 59]
const DCS_END = [27, 92]

/**
 * One piece of the graphics protocol's escapes as tmux passes them on: tmux drops an APC it
 * doesn't know, so each escape is wrapped in a DCS of its own, with every ESC in it doubled.
 * @internal
 */
function passthroughPieces(piece: Uint8Array) {
  const pieces: Uint8Array[] = []
  let at = 0
  while (at + 1 < piece.length) {
    // An escape, `ESC _ ... ESC \`, up to its end or the piece's.
    if (piece[at] !== 27 || piece[at + 1] !== 0x5f) {
      at++
      continue
    }
    let end = at + 2
    while (end + 1 < piece.length && !(piece[end] === 27 && piece[end + 1] === 0x5c)) {
      end++
    }
    const stop = Math.min(piece.length, end + 2)
    let escapes = 0
    for (let index = at; index < stop; index++) {
      if (piece[index] === 27) {
        escapes++
      }
    }
    const wrapped = new Uint8Array(DCS_START.length + stop - at + escapes + DCS_END.length)
    wrapped.set(DCS_START, 0)
    let to = DCS_START.length
    for (let index = at; index < stop; index++) {
      if (piece[index] === 27) {
        wrapped[to++] = 27
      }
      wrapped[to++] = piece[index] ?? 0
    }
    wrapped.set(DCS_END, to)
    pieces.push(wrapped)
    at = stop
  }
  return pieces
}

// The arrow key the wheel moves a part with.
const ARROWS: Partial<Record<MouseAction, KeyName>> = {
  "scroll-up": "up",
  "scroll-down": "down",
  "scroll-left": "left",
  "scroll-right": "right",
}

function arrowKey(name: KeyName): Key {
  return {
    name,
    text: "",
    base: name,
    event: "press",
    ctrl: false,
    alt: false,
    shift: false,
    alone: true,
  }
}

/** Whether a key is a wheel report: one of the mouse's scroll actions. */
function wheeled(item: Key) {
  return item.mouse !== undefined && item.mouse.action.startsWith("scroll-")
}

/**
 * Whether a key only moves a cursor, a selection, or a viewport: a run of them in one read can
 * draw once, at its end. A key that types or acts draws before the next one.
 */
function navigation(item: Key) {
  if (item.mouse) {
    return wheeled(item)
  }
  return (
    item.name === "up" ||
    item.name === "down" ||
    item.name === "left" ||
    item.name === "right" ||
    item.name === "home" ||
    item.name === "end" ||
    item.name === "pageup" ||
    item.name === "pagedown"
  )
}

// What took a key. A component part's state can wait for the batch draw; the app and its traps
// can change which parts are drawn, so the key after one needs a frame that shows the change.
const UNHANDLED = 0
const COMPONENT = 1
const APP = 2

function inside(rect: Rect, x: number, y: number) {
  return x >= rect.x && y >= rect.y && x < rect.x + rect.columns && y < rect.y + rect.rows
}

/** `value` as a count of rows, or `fallback` when it isn't one. */
function positive(value: number | undefined, fallback: number) {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : fallback
}

/**
 * A printed block's rows down to the last that has something on it, each without the spaces at
 * its end, as a command's output reads.
 */
function blockLines(cells: Cells) {
  const lines: string[] = []
  let last = -1
  for (let y = 0; y < cells.rows; y++) {
    const line = rowText(cells, y).trimEnd()
    lines.push(line)
    if (line.length > 0) {
      last = y
    }
  }
  lines.length = last + 1
  return lines
}

/**
 * A block of cells to print above these frames: `rows` of them at `columns`, drawn by `view` in
 * the app's styles, theme, glyphs and spacing, so a printed line looks like the frame's. It takes
 * the app's background and surface tint too, so a raised component draws on the same surface.
 */
function printedCells(
  styles: Styles,
  shown: Frame,
  columns: number,
  rows: number,
  view: (frame: Frame) => void,
) {
  const cells = createCells(columns, rows)
  const frame = createFrame(cells, styles, () => {}, shown.theme, shown.glyphs, shown.spacing)
  frame.background = shown.background
  frame.tint = shown.tint
  frame.surfaces = shown.surfaces
  // Drawn once: the components in it keep nothing, and nothing of it is kept.
  frame.once = true
  view(frame)
  return cells
}

function sameBytes(first: Uint8Array, second: Uint8Array) {
  if (first.length !== second.length) {
    return false
  }
  for (let index = 0; index < first.length; index++) {
    if (first[index] !== second[index]) {
      return false
    }
  }
  return true
}

// How long after a frame that asked for another, with `animate`, the next is drawn.
const ANIMATION_INTERVAL = 1000 / 60
const COMPOSE_PASSES = 3
// Frames kept to measure `fps`: enough for 240 a second.
const SYNC_START = "\x1b[?2026h"
const FPS_WINDOW = 240

/**
 * The loop every app runs: draw, route keys to the focused part, draw again. Tab and Shift+Tab
 * move the focus between parts that take keys; inside an open dialog, only between its own.
 * @internal
 */
function createLoop(options: AppOptions, columns: number, rows: number, clock: () => number) {
  const styles = createStyles()
  let cells = createCells(columns, rows)
  let dirty = true
  // Drawn since the terminal last got a frame.
  let unpainted = false
  let scheduled: (() => void) | null = null
  const frame = createFrame(
    cells,
    styles,
    () => {
      dirty = true
      scheduled?.()
    },
    options.theme ?? defaultTheme,
    mergeGlyphs(defaultGlyphs, options.glyphs),
    mergeSpacing(defaultSpacing, options.spacing),
  )

  frame.animate = () => {
    frame.animating = true
  }
  frame.focusHooks = {
    getHeard: () => focusHeard,
    reason: () => focusReason,
    setHeard: (part: Focusable | null) => {
      focusHeard = part
    },
    setReason: (reason: string) => {
      focusReason = reason
    },
    deliver: deliverFocus,
    compose,
    snapshot: () => ({
      layers: openLayers.slice(),
      saved: new Map(savedFocus),
    }),
    restore: (snapshot: { layers: import("./frame.ts").Layer[]; saved: Map<string, string> }) => {
      openLayers.length = 0
      for (const layer of snapshot.layers) {
        openLayers.push(layer)
      }
      savedFocus.clear()
      snapshot.saved.forEach((saved: string, id: string) => savedFocus.set(id, saved))
    },
  }

  frame.focus = focus
  frame.focusComponent = focusComponent

  function draw(again = false) {
    const generation = styles.generation()
    const now = clock()
    frame.delta = frame.generation ? Math.max(0, now - frame.time) : 0
    frame.time = now
    beginDraw(frame)
    try {
      compose()
    } finally {
      endDraw()
    }
    // The props a controlled change made are the frame's now.
    takeControlledChange()
    // A table of styles that filled while the view drew starts over, and the cells drawn before
    // it hold ids it no longer has: the frame is drawn again, once, from what's in it now.
    if (!again && styles.generation() !== generation) {
      draw(true)
    }
  }

  // Why the focus last moved, for the next `onFocus` and `onBlur`.
  let focusReason = "auto"
  // The part whose `onFocus` last heard about it, kept for its `onBlur` after it goes.
  let focusHeard: Focusable | null = null
  // The focus saved for each open layer, by its id: where it goes back when it closes.
  const savedFocus = new Map<string, string>()
  // The component whose mouse handler is running, so a capture knows which one took the press.
  // The layers drawn in the frame before.
  const openLayers: Layer[] = []

  /** The layer drawn last, which is on top, or null when there's none. */
  function topLayer() {
    return frame.layers.length ? (frame.layers[frame.layers.length - 1] ?? null) : null
  }

  /** The layer drawn last that blocks what's behind it, or null when none does. */
  function activeModal() {
    for (let index = frame.layers.length - 1; index >= 0; index--) {
      const layer = frame.layers[index]
      if (layer?.modal) {
        return layer
      }
    }
    return null
  }

  /** Whether a layer that blocks what's behind it is open. */
  function modalOpen() {
    return activeModal() !== null
  }

  /**
   * Whether a part or a region tagged with `trap` takes the focus and the keys now: one inside
   * the modal layer that is open, and never one behind it.
   */
  function reachable(trap: string) {
    const modal = activeModal()
    return modal === null || trap === modal.id
  }

  /**
   * Ends the pointer capture when the modal layer open now doesn't hold the part that started
   * it, as an inner dialog does, and returns the capture that still runs.
   */
  function endTrappedCapture() {
    if (frame.captureKey !== null && !reachable(frame.captureTrap)) {
      frame.cancelPointer?.()
      frame.redraw()
    }
    return frame.captureKey
  }

  /**
   * Whether an agent step may reach the component that owns a layer handler. The owner travels
   * with the handler, since a nested layer can carry an ancestor's keys.
   */
  function allowedOwner(owner: string) {
    return !frame.keysFirstAllowed || owner === "" || frame.keysFirstAllowed(owner)
  }

  /** While a modal layer is open, only the parts inside it take the focus, even when it has none. */
  function candidates() {
    return modalOpen() ? frame.focusables.filter((item) => reachable(item.trap)) : frame.focusables
  }

  /** The parts that take the focus now: drawn, and not disabled. */
  function eligible() {
    return candidates().filter((item) => !item.disabled)
  }

  /**
   * The parts Tab moves between: those with a `tabIndex` first, lowest first, then the rest in
   * draw order. A negative `tabIndex` leaves a part out.
   */
  function tabOrder() {
    const all = eligible()
    const ranked = all.filter((item) => item.tabIndex !== undefined && (item.tabIndex ?? 0) >= 0)
    ranked.sort((left, right) => (left.tabIndex ?? 0) - (right.tabIndex ?? 0))
    return ranked.concat(all.filter((item) => item.tabIndex === undefined))
  }

  /** The part by its id, or the first one of a component by the component's id. */
  function targetOf(id: string) {
    return (
      frame.focusables.find((item) => item.id === id) ??
      frame.focusables.find((item) => item.root === id && !item.disabled)
    )
  }

  /** A part an id names, or a component's first part: undefined when it can't take the focus. */
  function layerTarget(id: string) {
    const exact = frame.focusables.find((item) => item.id === id)
    if (exact) {
      return exact.disabled ? undefined : exact
    }
    return frame.focusables.find((item) => item.root === id && !item.disabled)
  }

  /** Moves the focus to a part; false when it takes none now. */
  function focusOn(target: Focusable | undefined, reason: string) {
    if (!target || target.disabled || !reachable(target.trap)) {
      return false
    }
    if (frame.focused !== target.id) {
      frame.focused = target.id
      focusReason = reason
      frame.redraw()
    }
    return true
  }

  /** Moves the focus to a part by its id, or to a component's first part by the component's id. */
  function focus(id: string, reason = "programmatic") {
    return focusOn(targetOf(id), reason)
  }

  /** Moves the focus to a component's own first part: an id with a slash never takes it. */
  function focusComponent(id: string) {
    return focusOn(
      frame.focusables.find((item) => item.root === id && !item.disabled),
      "programmatic",
    )
  }

  /** Calls `onBlur` and `onFocus` once, when the focused part changed: true when it did. */
  function deliverFocus(allowed?: (root: string) => boolean) {
    const next = frame.focusables.find((item) => item.id === frame.focused) ?? null
    if ((next?.id ?? "") === (focusHeard?.id ?? "")) {
      focusHeard = next
      return false
    }
    if (next && allowed && !allowed(next.root)) {
      return false
    }
    const reason = next ? focusReason : "removed"
    if (focusHeard) {
      focusHeard.onBlur?.({ id: focusHeard.root, part: focusHeard.id, reason })
    }
    if (next) {
      next.onFocus?.({ id: next.root, part: next.id, reason })
    }
    focusHeard = next
    focusReason = "auto"
    return true
  }

  /**
   * Draws the view, and draws it again while the focus it just moved to wasn't known to the parts
   * drawn. A view that never settles keeps its last frame and loses the focus rather than drawing
   * on forever.
   */
  function compose() {
    let kept = 0
    for (let index = 0; index < frame.primitiveSwaps.length; index++) {
      kept += frame.primitiveSwaps[index]?.() ?? 0
    }
    frame.primitiveCount = kept
    for (let pass = 0; pass < COMPOSE_PASSES; pass++) {
      if (!paintFrame()) {
        break
      }
      if (pass === COMPOSE_PASSES - 1) {
        frame.focused = ""
        focusReason = "removed"
      }
    }
    if (!frame.focusTransaction?.record()) {
      deliverFocus()
    }
  }

  /** Draws one frame and settles the focus: true when the parts drawn have to see it again. */
  function paintFrame() {
    dirty = false
    unpainted = true
    frame.surfaceUsed = false
    clear(cells)
    frame.focusables.length = 0
    frame.seen.clear()
    frame.suffixes.clear()
    frame.generation++
    frame.cursor = null
    frame.trap = ""
    frame.layers.length = 0
    frame.agents.length = 0
    frame.privateParts.length = 0
    frame.regions.length = 0
    frame.dragBounds = null
    frame.owner = ""
    frame.blocked = false
    frame.keysHandler = null
    frame.keysHandlerOwner = ""
    frame.animating = false
    const before = frame.focused
    options.view(frame)
    endTrappedCapture()
    const layers = frame.layers
    // A layer that closed gives the focus back to where it was when it opened, or to the part
    // it names. The outermost one that names a part wins.
    let restored = ""
    let finalTarget = ""
    for (let index = openLayers.length - 1; index >= 0; index--) {
      const closed = openLayers[index]
      if (!closed) {
        continue
      }
      let open = false
      for (let next = 0; next < layers.length; next++) {
        if (layers[next]?.id === closed.id) {
          open = true
          break
        }
      }
      if (open) {
        continue
      }
      if (closed.finalFocus) {
        finalTarget = closed.finalFocus
      }
      if (closed.restoreFocus) {
        const saved = savedFocus.get(closed.id)
        if (saved !== undefined) {
          restored = saved
        }
      }
      savedFocus.delete(closed.id)
    }
    // A layer that opened and takes the focus remembers what had it. The last one that names a
    // part, or that is modal, chooses where the focus goes.
    let opened: Layer | null = null
    for (let index = 0; index < layers.length; index++) {
      const layer = layers[index]
      if (!layer) {
        continue
      }
      let known = false
      for (let previous = 0; previous < openLayers.length; previous++) {
        if (openLayers[previous]?.id === layer.id) {
          known = true
          break
        }
      }
      if (known) {
        continue
      }
      if (layer.restoreFocus && (layer.modal || layer.initialFocus)) {
        savedFocus.set(layer.id, before)
      }
      if (layer.initialFocus || layer.modal) {
        opened = layer
      }
    }
    openLayers.length = 0
    for (let index = 0; index < layers.length; index++) {
      const layer = layers[index]
      if (layer) {
        openLayers.push(layer)
      }
    }
    // Whether the parts drawn above saw the focus the frame ends with.
    let refocus = false
    if (opened) {
      let next = opened.initialFocus ? layerTarget(opened.initialFocus) : undefined
      if (next && !reachable(next.trap)) {
        next = undefined
      }
      if (!next && opened.modal) {
        const members = eligible().filter((item) => item.trap === opened.id)
        next = members.find((item) => item.autoFocus) ?? members[0]
      }
      if (next && frame.focused !== next.id) {
        frame.focused = next.id
        focusReason = "auto"
        refocus = true
      }
    }
    let back = finalTarget ? layerTarget(finalTarget) : undefined
    if (back && !reachable(back.trap)) {
      back = undefined
    }
    if (!back && restored) {
      back = eligible().find((item) => item.id === restored)
    }
    if (back) {
      if (frame.focused !== back.id) {
        frame.focused = back.id
        focusReason = "restore"
        refocus = true
      }
    }
    const restoring = restored !== "" || finalTarget !== ""
    const order = eligible()
    if (order.length && !order.some((item) => item.id === frame.focused)) {
      // A layer that closed without the part it names goes to the first eligible part;
      // otherwise the component that asked with `autoFocus`, then the first.
      const next = restoring ? order[0] : (order.find((item) => item.autoFocus) ?? order[0])
      frame.focused = next.id
      focusReason = restoring ? "restore" : "auto"
      return true
    }
    if (!order.length && frame.focused) {
      // Nothing can take the focus: the part that had it, disabled or gone, loses it.
      frame.focused = ""
      focusReason = "removed"
      refocus = true
    }
    return refocus
  }

  /**
   * Routes a key, and draws what it changed before the next one: a component reads its props
   * from the last frame, so a controlled input given two keys in a row needs the first one's
   * value back before the second.
   */
  function key(item: Key) {
    const handled = route(item) !== UNHANDLED
    if (dirty) {
      draw()
    }
    return handled
  }

  /**
   * Routes the keys one read from the terminal gave, in order. Keys that only move a cursor, a
   * selection, or a viewport draw once at the end of the read, as long as a component took them;
   * the app's own handler and a dialog trap can change which parts are drawn, so a movement key
   * they took draws before the next key. A key that types or acts, or changes a controlled value,
   * draws before the next one too. `unhandled` hears every key no part or the app took, in order.
   */
  function keys(items: readonly Key[], unhandled?: (item: Key) => void) {
    // Whether the key before this one was a wheel report: a run of them shares one draw.
    let wheelBefore = false
    for (let index = 0; index < items.length; index++) {
      const item = items[index]
      const mouse = item.mouse
      if (
        mouse?.action === "drag" &&
        mouse.button === "left" &&
        frame.dragBounds &&
        inside(frame.dragBounds, mouse.x, mouse.y) &&
        items[index + 1]?.mouse?.action === "drag" &&
        items[index + 1]?.mouse?.button === "left"
      ) {
        continue
      }
      const moves = navigation(item)
      const wheel = wheeled(item)
      // A keyboard movement can move a component's viewport while its draw brings the highlight
      // into view, so a wheel after one starts from that offset. What moved before any other key
      // must reach the props it reads.
      if (dirty && (wheel ? !wheelBefore : !moves)) {
        draw()
      }
      const handled = route(item)
      if (handled === UNHANDLED && unhandled) {
        unhandled(item)
      }
      const controlled = takeControlledChange()
      // Only a movement key a component took may share its draw with the next one.
      const shares = moves && handled === COMPONENT && !controlled
      if (dirty && (!shares || index === items.length - 1)) {
        draw()
      }
      wheelBefore = wheel
    }
  }

  // When each held key was last pressed or repeated, by its base.
  const held = new Map<string, number>()
  // The terminal says when a key is let go: once it has, only that ends a hold.
  let releases = false
  frame.held = (name: string) => {
    const at = held.get(name)
    if (at === undefined) {
      return false
    }
    return releases || clock() - at < HOLD_WITHOUT_RELEASE
  }

  /** Keeps track of what's held; true when the key is only that, and goes no further. */
  function track(item: Key) {
    if (item.name === "blur") {
      held.clear()
      options.onFocusChange?.(false)
      return true
    }
    if (item.name === "focus") {
      options.onFocusChange?.(true)
      return true
    }
    if (item.event === "release") {
      releases = true
      held.delete(item.base)
      return true
    }
    if (item.name !== "paste" && item.name !== "reply") {
      held.set(item.base, clock())
    }
    return item.name === "shift" || item.name === "ctrl" || item.name === "alt"
  }

  frame.mouse =
    options.mouse === true || (typeof options.mouse === "object" && options.mouse !== null)
  frame.wheelRows = positive(options.wheelRows, 3)

  // A surface is a color of its own, so it needs a terminal that shows every color.
  const surfaces =
    options.surfaces !== false && (options.colors ?? colorDepthOf(process.env)) === "truecolor"
  frame.surfaces = surfaces
  /** Takes the terminal's background, and the tint an `"auto"` surface is drawn in from it. */
  function setBackground(background: string | null) {
    if (background === null || background === frame.background) {
      return
    }
    frame.background = background
    if (!surfaces) {
      return
    }
    frame.tint = surfaceFor(background)
    // What the surface changes is the view's own knowledge: a replay of parts can diverge
    // from it. Draw the view once instead, on the next frame, and only when something in the
    // frame rests on the surface.
    if (frame.surfaceUsed) {
      frame.redraw()
    }
  }

  /** A mouse report no part took: to the app's keys, unless an open dialog keeps them out. */
  function unhandledMouse(item: Key) {
    if (modalOpen()) {
      return UNHANDLED
    }
    if (options.keys?.(item, frame)) {
      frame.redraw()
      return APP
    }
    return UNHANDLED
  }

  /** A mouse key: to the part under it, from the top, then the app's keys. */
  function point(item: Key, mouse: Mouse) {
    frame.pointer.x = mouse.x
    frame.pointer.y = mouse.y
    const top = topLayer()
    // The top layer hears a press outside it first: closing a menu, or a dialog that opts in.
    const outsideOwner = top?.onOutsidePressOwner ?? ""
    if (top?.onOutsidePress && mouse.action === "press") {
      const on = top.contains ? top.contains(mouse.x, mouse.y) : inside(top.rect, mouse.x, mouse.y)
      if (!on && allowedOwner(outsideOwner) && top.onOutsidePress(item)) {
        frame.redraw()
        return COMPONENT
      }
    }
    const trapping = modalOpen()
    const regions = frame.regions
    // The wheel moves a view, never a selection: it goes to the nearest part under the pointer
    // that takes it, then outward to the scrollable parts around it, then to the app's keys.
    if (mouse.action.startsWith("scroll-") && !options.wheelAsArrows) {
      for (let index = regions.length - 1; index >= 0; index--) {
        const region = regions[index]
        if (!region || !reachable(region.trap) || !inside(region.rect, mouse.x, mouse.y)) {
          continue
        }
        if (region.disabled) {
          continue
        }
        frame.pointerRoot = region.root
        frame.pointerTrap = region.trap
        const took = region.wheel?.(item) === true || region.mouse?.(item) === true
        frame.pointerRoot = ""
        frame.pointerTrap = ""
        if (took) {
          frame.redraw()
          return COMPONENT
        }
      }
      return trapping ? UNHANDLED : unhandledMouse(item)
    }
    for (let index = regions.length - 1; index >= 0; index--) {
      const region = regions[index]
      if (!region || !reachable(region.trap) || !inside(region.rect, mouse.x, mouse.y)) {
        continue
      }
      const click = mouse.action === "press" && mouse.button === "left"
      if (click && region.owner && !region.disabled) {
        focus(region.owner, "click")
      }
      let tookMouse = false
      if (!region.disabled) {
        frame.pointerRoot = region.root
        frame.pointerTrap = region.trap
        tookMouse = region.mouse?.(item) === true
        frame.pointerRoot = ""
        frame.pointerTrap = ""
      }
      if (tookMouse) {
        frame.redraw()
        return COMPONENT
      }
      if (click && !region.disabled && (region.owner || region.press)) {
        frame.pointerRoot = region.root
        frame.pointerTrap = region.trap
        region.press?.(item)
        frame.pointerRoot = ""
        frame.pointerTrap = ""
        frame.redraw()
        return COMPONENT
      }
      const arrow = ARROWS[mouse.action]
      if (arrow && !region.disabled) {
        const owner = region.owner ? targetOf(region.owner) : undefined
        // The part under the pointer first, focused or not, then the part it is drawn in. A
        // focusable part's region and its owner share one handler, so it runs once.
        if (region.keys?.(arrowKey(arrow))) {
          frame.redraw()
          return COMPONENT
        }
        if (owner && owner.keys !== region.keys && owner.keys(arrowKey(arrow))) {
          frame.redraw()
          return COMPONENT
        }
      }
    }
    if (trapping) {
      return UNHANDLED
    }
    return unhandledMouse(item)
  }

  function route(item: Key) {
    if (item.name === "reply") {
      // The terminal's background: kept, and passed on for an app that asked for its own use.
      setBackground(backgroundFrom(item.text))
    }
    const capture = endTrappedCapture()
    if (capture !== null) {
      // A capture only takes drags, moves and releases; a press or the wheel still reaches the
      // part under the pointer, so a scroll area keeps scrolling and a press still focuses.
      const result = capture(item)
      if (result === 3) {
        return unhandledMouse(item)
      }
      if (result !== 0) {
        frame.redraw()
        return result === 2 ? APP : COMPONENT
      }
    }
    if (track(item)) {
      return UNHANDLED
    }
    if (item.mouse) {
      return point(item, item.mouse)
    }
    // The top layer's keys see every key first, its parts' included. A layer behind it can't take
    // a key it left. An agent step is judged by the component that owns the handler, which may be
    // an ancestor when a nested layer carries its keys.
    const top = topLayer()
    const firstOwner = top?.keysFirstOwner ?? ""
    if (top?.keysFirst && allowedOwner(firstOwner) && top.keysFirst(item)) {
      frame.redraw()
      return APP
    }
    // A dialog's keys can move the focus while forwarding a key. The agent step's policy must
    // allow the part that would take it now, not only the focus deliver() started with.
    if (frame.keysFirstAllowed) {
      const current = frame.focusables.find((candidate) => candidate.id === frame.focused)
      if (current && !frame.keysFirstAllowed(current.root)) {
        return UNHANDLED
      }
    }
    if ((item.name === "tab" && !item.ctrl && !item.alt) || matchesShortcut(item, "shift+tab")) {
      // A part that takes Tab gets it first, for tab insertion or completion.
      const current = eligible().find((candidate) => candidate.id === frame.focused)
      if (current?.acceptsTab && current.keys(item)) {
        frame.redraw()
        return COMPONENT
      }
      const order = tabOrder()
      if (order.length && item.name !== "paste") {
        const at = order.findIndex((candidate) => candidate.id === frame.focused)
        if (at < 0) {
          frame.focused = order[item.shift ? order.length - 1 : 0].id
          focusReason = item.shift ? "shift-tab" : "tab"
        } else {
          const step = item.shift ? order.length - 1 : 1
          frame.focused = order[(at + step) % order.length].id
          focusReason = item.shift ? "shift-tab" : "tab"
        }
        frame.redraw()
        return COMPONENT
      }
    }
    const focused = eligible().find((candidate) => candidate.id === frame.focused)
    if (focused?.keys(item)) {
      frame.redraw()
      return COMPONENT
    }
    // The top layer's own keys, such as Escape closing a dialog, belong to the component that owns
    // them, which its agent step must allow like its keys-first handler.
    const keysOwner = top?.keysOwner ?? ""
    if (top?.keys && allowedOwner(keysOwner) && top.keys(item)) {
      frame.redraw()
      return APP
    }
    const escapeOwner = top?.onEscapeOwner ?? ""
    if (
      item.name === "escape" &&
      top?.onEscape &&
      allowedOwner(escapeOwner) &&
      top.onEscape(item)
    ) {
      frame.redraw()
      return APP
    }
    if (modalOpen()) {
      // Nothing behind a modal layer takes keys, the app's included.
      return UNHANDLED
    }
    if (options.keys?.(item, frame)) {
      frame.redraw()
      return APP
    }
    return UNHANDLED
  }

  function resize(nextColumns: number, nextRows: number) {
    cells = createCells(nextColumns, nextRows)
    frame.cells = cells
    frame.rect = { x: 0, y: 0, columns: nextColumns, rows: nextRows }
    frame.redraw()
  }

  /** Presses one key by its shortcut: `"down"`, `"enter"`, `"space"`, `"ctrl+k"`, `"x"`. */
  function press(shortcut: string) {
    const parts = shortcutParts(shortcut)
    const name = parts[parts.length - 1]
    const space = name === "space"
    const single = space || name.length === 1
    return key({
      name: single ? "char" : (name as Key["name"]),
      text: single ? (space ? " " : name) : "",
      base: single ? (space || name === " " ? "space" : name.toLowerCase()) : name,
      event: "press",
      ctrl: parts.includes("ctrl"),
      alt: parts.includes("alt"),
      shift: parts.includes("shift"),
      alone: true,
    })
  }

  /** Types text one keystroke at a time. */
  function type(text: string) {
    for (const char of text) {
      key({
        name: "char",
        text: char,
        base: char === " " ? "space" : char.toLowerCase(),
        event: "press",
        ctrl: false,
        alt: false,
        shift: false,
        alone: true,
      })
    }
  }

  /** The screen as lines of text, without trailing spaces. */
  function screen() {
    const lines: string[] = []
    for (let row = 0; row < frame.cells.rows; row++) {
      lines.push(rowText(frame.cells, row).trimEnd())
    }
    return lines
  }

  return {
    frame,
    styles,
    surfaces,
    setBackground,
    draw,
    key,
    keys,
    press,
    type,
    screen,
    resize,
    get dirty() {
      return dirty
    },
    /** Takes the frame drawn since the last call, if there is one. */
    takeFrame: () => {
      const fresh = unpainted
      unpainted = false
      return fresh
    },
    onDirty: (callback: () => void) => {
      scheduled = callback
    },
  }
}

/**
 * Runs an app in the terminal until it calls `stop` or `exit`, or Ctrl+C when nothing takes it.
 * Redraws are coalesced: any number of changes in one turn of the event loop draw one frame.
 * @experimental
 */
function runApp(options: AppOptions) {
  const agent = options.agent
  const mcp = agent?.serve() ?? false
  let terminal: ReturnType<typeof bindTerminal> | null = null
  const inline = options.rows !== undefined
  // The rows an inline app takes: `setRows` changes them while it runs.
  let wantedRows = options.rows ?? 1
  const screenRows = () => (options.output ? options.output.rows || 24 : process.stdout.rows || 24)
  const height = (screen: number) => (inline ? Math.max(1, Math.min(wantedRows, screen)) : screen)
  const columns = options.output ? options.output.columns || 80 : process.stdout.columns || 80
  const rows = height(screenRows())
  const started = performance.now()
  const clock = () => performance.now() - started
  const loop = createLoop(options, columns, rows, clock)
  // The capture to ask for when a view turns the mouse on: the app's setting, or all motion.
  const capture = options.mouse === undefined || options.mouse === false ? true : options.mouse
  let wantedMouse = loop.frame.mouse
  // Whether the app has asked the terminal for its background: once, and only after a frame
  // rests something on a surface.
  let asked = false
  const plain = plainOutput(
    process.env,
    options.output ? options.output.isTTY === true : process.stdout.isTTY === true,
  )
  const renderer = createRenderer(loop.styles, {
    colors: options.colors ?? colorDepthOf(process.env),
    inline,
    plain,
  })
  let pending = false
  // In plain mode, the frame last written, to leave out one that changes nothing.
  let shown: Uint8Array | null = null
  // When the last frames reached the terminal, to measure `fps`.
  const painted = new Float64Array(FPS_WINDOW)
  let paints = 0
  const interval = options.fps && options.fps > 0 ? 1000 / options.fps : 0
  let ticker: ReturnType<typeof setTimeout> | null = null
  let animator: ReturnType<typeof setTimeout> | null = null
  let due = 0
  let stoppedWith: number | null = null
  let awaiting = false
  // A signal ends the app: the loop stops before the terminal is put back, so no frame follows it.
  let halted = false
  let settleDone: ((code: number) => void) | null = null
  const completion = new Promise<number>((resolve) => {
    settleDone = resolve
  })

  /** Settles `done` once, with the code the app stopped with. */
  function finish(code: number) {
    if (stoppedWith !== null) {
      return
    }
    stoppedWith = code
    settleDone?.(code)
  }

  function measure(now: number) {
    let count = 0
    const kept = Math.min(paints, FPS_WINDOW)
    for (let index = 0; index < kept; index++) {
      if (now - (painted[index] ?? 0) < 1000) {
        count++
      }
    }
    return count
  }

  function paint(final = false) {
    pending = false
    if (!terminal || halted) {
      return
    }
    if (loop.dirty) {
      loop.frame.fps = measure(clock())
      loop.draw()
    }
    // A view that changed `frame.mouse` while drawing switches capture after the frame.
    if (loop.frame.mouse !== wantedMouse) {
      wantedMouse = loop.frame.mouse
      terminal.setMouse(wantedMouse ? capture : false)
    }
    if (!loop.takeFrame()) {
      return
    }
    // Something in motion asked for the next frame: at 60 a second, when no timer draws them.
    // A plain fullscreen app draws only its last frame, so there is nothing to animate.
    if ((!plain || inline) && loop.frame.animating && !interval && !animator) {
      animator = setTimeout(animateFrame, ANIMATION_INTERVAL)
    }
    if (!plain) {
      const graphics = loop.frame.graphicsOut
      if (graphics.length) {
        // One update with the frame's cells, which end it: an image is never shown replaced
        // but not yet placed.
        terminal.write(SYNC_START)
        for (const piece of graphics) {
          if (passthrough) {
            for (const wrapped of passthroughPieces(piece)) {
              terminal.write(wrapped)
            }
          } else {
            terminal.write(piece)
          }
        }
        graphics.length = 0
      }
    }
    if (!plain) {
      const shape = renderer.shapeBytes(loop.frame.cursor)
      if (shape.length) {
        terminal.write(shape)
      }
    }
    const bytes = renderer.render(loop.frame.cells, loop.frame.cursor)
    if (plain) {
      // Fullscreen, only its last frame is written, as it stops; inline, each update is a line.
      if (!inline && !final) {
        return
      }
      if (shown && sameBytes(shown, bytes)) {
        return
      }
      shown = bytes.slice()
    }
    terminal.write(bytes)
    // The answer comes as a key, whenever it comes: nothing waits for it. An app that draws
    // nothing on a surface never asks, and the Linux console would show the question.
    if (
      !asked &&
      !final &&
      !plain &&
      loop.surfaces &&
      loop.frame.surfaceUsed &&
      process.env.TERM !== "linux"
    ) {
      asked = true
      terminal.askBackground()
    }
    painted[paints % FPS_WINDOW] = clock()
    paints++
  }

  function animateFrame() {
    animator = null
    if (terminal && !halted) {
      loop.frame.redraw()
    }
  }

  /** Draws a frame each `interval`, on time: a late one doesn't make the next come sooner. */
  function tick() {
    ticker = null
    if (!terminal || halted) {
      return
    }
    loop.frame.redraw()
    const now = clock()
    due = Math.max(due + interval, now)
    ticker = setTimeout(tick, due - now)
  }

  loop.onDirty(() => {
    if (!pending && !halted) {
      pending = true
      setImmediate(paint)
    }
  })

  /** Stops the timers and animation before a signal puts the terminal back. */
  function halt() {
    halted = true
    if (ticker) {
      clearTimeout(ticker)
      ticker = null
    }
    if (animator) {
      clearTimeout(animator)
      animator = null
    }
  }

  /**
   * Gives the terminal back, and leaves an inline app's last frame on screen: drawn again first,
   * so a change made just before, like a prompt's answer, is in it.
   */
  function release() {
    if (ticker) {
      clearTimeout(ticker)
      ticker = null
    }
    if (animator) {
      clearTimeout(animator)
      animator = null
    }
    loop.frame.redraw()
    paint(true)
    terminal?.restore()
    terminal = null
  }

  function stop() {
    release()
    finish(0)
  }

  function exit(code = 0) {
    release()
    finish(code)
    process.exit(code)
  }

  /**
   * An unhandled Ctrl+C: the process exits at once, unless the app's end is awaited, in which
   * case the caller gets to clean up and the process keeps the interrupt's code.
   */
  function interrupt(code: number) {
    release()
    finish(code)
    if (awaiting) {
      process.exitCode = code
    } else {
      process.exit(code)
    }
  }

  const app = {
    frame: loop.frame,
    stop,
    exit,
    /**
     * A promise that settles when the app stops, with the code it stopped with: 0 for `stop`,
     * `exit`'s code, or 130 for an unhandled Ctrl+C. Calling it takes over Ctrl+C: the terminal
     * is given back and the promise settles, instead of the process exiting at once.
     */
    done: () => {
      awaiting = true
      return completion
    },
    redraw: () => loop.frame.redraw(),
    /**
     * Moves the focus to a part by its id, or to a component's id for its first part that takes
     * keys. False when it isn't drawn, takes no keys, or a dialog keeps it out.
     */
    focus: (id: string) => {
      const moved = loop.frame.focus(id)
      if (moved) {
        paint()
      }
      return moved
    },
    /** The id of the part with the focus, or "" when none takes it. */
    focused: () => loop.frame.focused,
    /** Draws now what changed, instead of on the next turn of the event loop. */
    settle: paint,
    press: (shortcut: string) => {
      loop.press(shortcut)
      paint()
    },
    type: (text: string) => {
      loop.type(text)
      paint()
    },
    screen: () => {
      paint()
      return loop.screen()
    },
    /**
     * Prints `count` rows above an inline app's frame, drawn by `view` at the screen's width in
     * the app's styles, theme, glyphs and spacing, and puts them in the terminal's scrollback
     * with the next frame. False in a full-screen app, which has no scrollback.
     */
    print: (count: number, view: (frame: Frame) => void) => {
      if (!inline) {
        return false
      }
      const rect = loop.frame.rect
      const cells = printedCells(loop.styles, loop.frame, rect.columns, positive(count, 1), view)
      if (plain) {
        // Plain output has no frame of cells: the rows go out as the lines a command writes.
        let text = ""
        for (const line of blockLines(cells)) {
          text += `${line}\n`
        }
        terminal?.write(text)
        return true
      }
      renderer.print(cells)
      loop.frame.redraw()
      paint()
      return true
    },
    /**
     * Changes how many rows an inline app takes from the next frame on, up to the screen's: a
     * prompt that grows and shrinks. False in a full-screen app, which takes them all.
     */
    setRows: (count: number) => {
      if (!inline) {
        return false
      }
      wantedRows = positive(count, 1)
      loop.resize(loop.frame.rect.columns, height(screenRows()))
      paint()
      return true
    },
  }
  // `yourapp mcp` only answers for the app in the terminal; it never takes one.
  if (mcp) {
    return app
  }
  loop.frame.copy = (value: string) => {
    terminal?.copy(value)
  }
  // Unicode placeholders need true color, which carries an image's id. Through a multiplexer
  // they reach the terminal only in passthrough escapes, which it passes on when its caller
  // found that it does.
  const passthrough = !plain && options.graphicsPassthrough === true
  loop.frame.graphics =
    !plain &&
    (graphicsOf(process.env) || passthrough) &&
    (options.colors ?? colorDepthOf(process.env)) === "truecolor"
  /** A key no part and no app callback took: the app's own shortcuts. */
  function unhandled(item: Key) {
    if (matchesShortcut(item, "ctrl+c")) {
      interrupt(130)
    } else if (matchesShortcut(item, "ctrl+z")) {
      terminal?.suspend()
    }
  }
  terminal = bindTerminal({
    input: options.input,
    output: options.output,
    inline,
    plain,
    keyEvents: options.heldKeys ?? false,
    keyDelays: options.keyDelays,
    mouse: inline ? false : (options.mouse ?? false),
    onSignal: options.onSignal,
    onSignalStart: halt,
    onKey: (item) => {
      if (!loop.key(item)) {
        unhandled(item)
      }
    },
    onKeys: (items) => loop.keys(items, unhandled),
    onResize: (size) => {
      renderer.resize(size.columns)
      loop.resize(size.columns, height(size.rows))
    },
    onPixels: (cell, screen) => {
      loop.frame.cellSize = cell
      loop.frame.pixelSize = screen
      loop.frame.redraw()
      paint()
    },
    onRestore: () => (inline ? renderer.leave() : renderer.shapeReset()),
    onResume: () => {
      renderer.invalidate()
      loop.frame.redraw()
      paint()
    },
  })
  paint()
  if (interval) {
    due = clock()
    tick()
  }
  agent?.listen(app)
  return app
}

/**
 * One cell of a test app's screen: its text and how it's drawn. Colors are as a style takes
 * them: `"default"`, a palette index, or `#rrggbb`.
 * @experimental
 */
interface TestCell {
  /** The cell's character, or "" for the right half of a wide one. */
  text: string
  fg: Color
  bg: Color
  bold: boolean
  dim: boolean
  italic: boolean
  underline: boolean
  inverse: boolean
  strikethrough: boolean
  /** The URL it links to, or "". */
  link: string
}

/** A mouse report as the terminal sends it (SGR), for a cell counted from 0. */
function mouseReport(code: number, x: number, y: number, end: string) {
  return `\x1b[<${code};${Math.max(0, x | 0) + 1};${Math.max(0, y | 0) + 1}${end}`
}

function hex(value: number) {
  return `#${(value & 0xffffff).toString(16).padStart(6, "0")}` as `#${string}`
}

/** A style's color, stored as -1, a palette index, or `RGB` with the color in it, as a `Color`. */
function colorName(value: number) {
  if (value < 0) {
    return "default" as Color
  }
  return value >= RGB ? hex(value) : value
}

/**
 * An app on a screen of its own, for tests and agents: press keys, type, and read the screen
 * back as text. Nothing is written to the terminal.
 * @experimental
 */
function createTestApp(
  options: AppOptions & {
    columns?: number
    rows?: number
    /** Draws images as a terminal with the kitty graphics protocol would get them. */
    graphics?: boolean
    /** The terminal's background as `#rrggbb`, as a terminal that says what it is would. */
    background?: string
    /** One cell's size in device pixels, as the terminal would report it. */
    cellSize?: PixelSize
    /** The screen's size in device pixels, as the terminal would report it. */
    pixelSize?: PixelSize
  },
) {
  let now = 0
  const loop = createLoop(options, options.columns ?? 80, options.rows ?? 24, () => now)
  const reader = createKeyReader(options.keyDelays)
  // What the terminal would have reported, and when it would have said it again: a resize drops
  // the screen's report (it described the old window), while a cell's still holds.
  let cellReport: PixelSize | null = options.cellSize ?? null
  let screenReport: PixelSize | null = options.pixelSize ?? null
  function applyPixels() {
    const rect = loop.frame.rect
    const columns = Math.max(1, rect.columns)
    const rows = Math.max(1, rect.rows)
    loop.frame.cellSize = cellReport
      ? cellReport
      : screenReport
        ? {
            width: Math.max(1, Math.round(screenReport.width / columns)),
            height: Math.max(1, Math.round(screenReport.height / rows)),
          }
        : null
    loop.frame.pixelSize = screenReport
      ? screenReport
      : cellReport
        ? { width: cellReport.width * columns, height: cellReport.height * rows }
        : null
  }
  applyPixels()
  // When the held prefix's deadline passes, as the terminal's timer would deliver it.
  let flushAt = 0
  const copied: string[] = []
  const printed: string[] = []
  loop.frame.copy = (value: string) => {
    copied.push(value)
  }
  loop.frame.graphics = options.graphics ?? false
  loop.setBackground(options.background ?? null)
  loop.draw()

  function settle() {
    if (loop.dirty) {
      loop.draw()
    }
  }

  function input(data: string) {
    loop.keys(reader.read(data))
    const delay = reader.flushDelay()
    flushAt = delay > 0 ? now + delay : 0
    settle()
  }

  return {
    frame: loop.frame,
    /** Sends what the terminal would: `"\r"`, `"\x1b[B"`, a bracketed paste. */
    input,
    /** Presses one key by its shortcut: `"down"`, `"enter"`, `"space"`, `"ctrl+k"`, `"x"`. */
    press(shortcut: string) {
      loop.press(shortcut)
      settle()
    },
    /** Types text one keystroke at a time. */
    type(text: string) {
      loop.type(text)
      settle()
    },
    /** The screen as lines of text, without trailing spaces. */
    screen() {
      settle()
      return loop.screen()
    },
    /**
     * Prints `count` rows above the app, drawn by `view` as `runApp`'s `print` draws them, and
     * keeps what they say for `scrollback`.
     */
    print(count: number, view: (frame: Frame) => void) {
      const rect = loop.frame.rect
      const cells = printedCells(loop.styles, loop.frame, rect.columns, positive(count, 1), view)
      for (const line of blockLines(cells)) {
        printed.push(line)
      }
      settle()
      return true
    },
    /** What the app printed above its frame: every line, oldest first. */
    scrollback: () => printed,
    /** Draws now what changed. */
    settle,
    /**
     * Clicks the left button on a cell, counted from 0 at the top left: a press and a release,
     * as the terminal sends them. Parts take the mouse in an app run with `mouse: true`.
     */
    click(x: number, y: number) {
      input(mouseReport(0, x, y, "M") + mouseReport(0, x, y, "m"))
    },
    /** Turns the mouse wheel once over a cell, `"up"` or `"down"`. */
    wheel(x: number, y: number, direction: "up" | "down") {
      input(mouseReport(direction === "up" ? 64 : 65, x, y, "M"))
    },
    /**
     * Where `text` first is on the screen, from the top, as the cell it starts at: what `click`
     * takes. Null when it isn't on the screen.
     */
    find(text: string) {
      settle()
      const cells = loop.frame.cells
      for (let y = 0; y < cells.rows; y++) {
        const line = rowText(cells, y)
        const at = text ? line.indexOf(text) : -1
        if (at < 0) {
          continue
        }
        // The column the match starts at: wide characters before it take two.
        let x = 0
        let index = 0
        const rowStart = y * cells.columns
        while (x < cells.columns && index < at) {
          index += cellText(cells, rowStart + x).length
          x++
        }
        while (x < cells.columns && cells.widths[rowStart + x] === 0) {
          x++
        }
        return { x, y }
      }
      return null
    },
    /** A cell of the screen, counted from 0 at the top left: its text and style. */
    cell(x: number, y: number) {
      settle()
      const cells = loop.frame.cells
      const styles = loop.styles
      const onScreen = x >= 0 && y >= 0 && x < cells.columns && y < cells.rows
      const at = onScreen ? (y | 0) * cells.columns + (x | 0) : -1
      const id = at >= 0 ? (cells.styles[at] ?? 0) >>> 0 : 0
      const packed = id >= PACKED
      const attrs = packed ? 0 : (styles.attributes[id] ?? 0)
      const cell: TestCell = {
        text: at >= 0 ? cellText(cells, at) : "",
        fg: packed ? hex(packedColor(id, false)) : colorName(styles.foregrounds[id] ?? -1),
        bg: packed ? hex(packedColor(id, true)) : colorName(styles.backgrounds[id] ?? -1),
        bold: (attrs & BOLD) !== 0,
        dim: (attrs & DIM) !== 0,
        italic: (attrs & ITALIC) !== 0,
        underline: (attrs & UNDERLINE) !== 0,
        inverse: (attrs & INVERSE) !== 0,
        strikethrough: (attrs & STRIKETHROUGH) !== 0,
        link: packed ? "" : (styles.links[id] ?? ""),
      }
      return cell
    },
    /**
     * Moves the app's clock on by `ms` and draws: with `fps`, or after a frame that called
     * `animate`, a frame as the timer would; otherwise only what changed.
     */
    advance(ms: number) {
      now += Math.max(0, ms)
      if (flushAt > 0 && now >= flushAt) {
        flushAt = 0
        loop.keys(reader.flush())
      }
      if ((options.fps && options.fps > 0) || loop.frame.animating) {
        loop.frame.redraw()
      }
      settle()
    },
    /** What images sent the terminal, and empties it: their data and placements. */
    graphics: () => {
      let out = ""
      for (const piece of loop.frame.graphicsOut.splice(0)) {
        // In runs short enough to pass as arguments.
        for (let at = 0; at < piece.length; at += 8192) {
          out += String.fromCharCode(...piece.subarray(at, at + 8192))
        }
      }
      return out
    },
    /** What the app put on the clipboard, oldest first. */
    copied: () => copied.slice(),
    /**
     * Moves the focus to a part by its id, or to a component's id for its first part that takes
     * keys. False when it isn't drawn, takes no keys, or a dialog keeps it out.
     */
    focus(id: string) {
      const moved = loop.frame.focus(id)
      settle()
      return moved
    },
    /** The id of the part with the focus. */
    focused: () => loop.frame.focused,
    /**
     * Changes the screen's size, as a terminal would: the screen's pixel report describes the old
     * window, so it's dropped unless given again. A cell's report still holds and gives the new
     * screen's size.
     */
    resize(
      columns: number,
      rows: number,
      pixels: { cellSize?: PixelSize; pixelSize?: PixelSize } = {},
    ) {
      loop.resize(columns, rows)
      screenReport = pixels.pixelSize ?? null
      if (pixels.cellSize) {
        cellReport = pixels.cellSize
      }
      applyPixels()
      settle()
    },
  }
}

export {
  type AppAgent,
  type AppOptions,
  createTestApp,
  graphicsOf,
  imageTerm,
  passthroughPieces,
  runApp,
  type TestCell,
}
