import type { Rect } from "../cells/cells.ts"
import type { StyleInput } from "../cells/style.ts"
import { type FocusDetails, type Frame, paint } from "../app/frame.ts"
import { instanceStyle, mergeStyles, mergeThemes, surfaceOfTint, type Theme } from "../app/theme.ts"
import type { Key } from "../terminal/keys.ts"
import { type Glyphs, mergeGlyphs } from "../app/glyphs.ts"
import { mergeSpacing, type Spacing } from "../app/spacing.ts"

/**
 * How a change was caused: a key, a paste, the program, or an agent through `tui/agent`.
 * @experimental
 */
type ChangeSource = "keyboard" | "mouse" | "paste" | "programmatic" | "agent"

/** A value an agent reads. @experimental */
type AgentValue = string | number | boolean | readonly string[]

/**
 * A change an agent's step made, as the component's change callback heard it.
 * @experimental
 */
interface AgentChange {
  /** The component's ref: its id. */
  ref: string
  /** Which of its values: `value`, `open`, `highlighted`... */
  key: string
  value: AgentValue
}

/**
 * What a component tells an agent: its state, its items, and the actions it takes. An action
 * returns "" when it ran, or why it didn't.
 * @experimental
 */
interface AgentDescription {
  state: Record<string, AgentValue>
  items: readonly { value: string; label: string }[]
  actions: Record<string, (args: readonly string[]) => string>
}

/** @internal A component drawn this frame, for `tui/agent`. */
interface AgentEntry {
  ref: string
  component: string
  label: string
  secret: boolean
  describe: () => AgentDescription
}

// The changes the agent's current step makes, while it runs one, and the ones whose component
// was secret when it changed: a component can hide itself in its change callback before the
// agent looks its ref up again.
interface AgentChanges {
  changes: AgentChange[]
  secrets: Set<AgentChange>
}

let agentChanges: AgentChanges | null = null

/** @internal Runs `step` as the agent: its changes report the source `"agent"` and are listed. */
function runAsAgent(step: () => string) {
  const run: AgentChanges = { changes: [], secrets: new Set<AgentChange>() }
  agentChanges = run
  try {
    return { error: step(), changes: run.changes, secrets: run.secrets }
  } finally {
    agentChanges = null
  }
}

/**
 * What every change callback hears after the new value: why, how, and a way to stop it.
 * @experimental
 */
interface ChangeDetails {
  /** Why it changed: `list-navigation`, `item-press`, `escape-key`, `typing`, `paste`... */
  reason: string
  /** How the user caused it. */
  source: ChangeSource
  /** The key behind it, or null. */
  key: Key | null
  /** Stops the change. A controlled value never changes without its owner anyway. */
  cancel: () => void
  /** Whether `cancel()` was called. */
  readonly canceled: boolean
}

/**
 * What a commit callback hears once an interaction settles: the value is final and cannot be
 * canceled. A drag commits when the pointer is released. A keyboard step commits when the key
 * that moved it ends.
 * @experimental
 */
interface CommitDetails {
  /** Why it settled: `pointer-release`, `keyboard-step`... */
  reason: string
  /** How the user caused it. */
  source: ChangeSource
  /** The key behind it, or null. */
  key: Key | null
}

function createChangeDetails(reason: string, key: Key | null): ChangeDetails {
  const source: ChangeSource =
    agentChanges !== null
      ? "agent"
      : key === null
        ? "programmatic"
        : key.name === "paste"
          ? "paste"
          : key.name === "mouse"
            ? "mouse"
            : "keyboard"
  const details = {
    reason,
    source,
    key,
    canceled: false,
    cancel: () => {
      details.canceled = true
    },
  }
  return details
}

/**
 * What a component's state and behaviors are given: its id, its props for this frame, and the
 * items drawn in its last frame.
 * @experimental
 */
interface PrimitiveContext<Props> {
  /** Its `id` prop, or its name. */
  id: string
  /** The props it was drawn with last. */
  props: () => Props
  /** The number of the frame being drawn: it changes every frame. */
  generation: () => number
  /** The theme it draws with: the app's, with its `theme` prop's roles over it. */
  theme: () => Theme
  /** The values of the items drawn in its last frame, in order. */
  items: () => readonly string[]
  /** An item's label, for typeahead; its value when it has none. */
  labelOf: (value: string) => string
  /** Whether the item drawn with `value` was disabled. */
  isDisabled: (value: string) => boolean
  /** Runs the `press` of the item drawn with `value`. False when there's none. */
  press: (value: string, key: Key | null) => boolean
  /** Draws again. */
  redraw: () => void
}

/**
 * One piece of public state: the prop's value when the prop is given, and what's stored when it
 * isn't. `set` calls the change callback first, and stores the value unless the prop controls it
 * or the callback cancels.
 * @experimental
 */
interface Controllable<T> {
  get: () => T
  /**
   * True when the value was accepted, even when it equals the value held or a controlled owner
   * hasn't applied it yet; false for a veto. A custom setter can also return false for a value it
   * already holds. Read `get()` for the value applied, and `canceled()` to detect a veto.
   */
  set: (value: T, reason: string, key: Key | null) => boolean
  /** Whether the owner of a controlled value vetoed the last `set`. */
  canceled?: () => boolean
}

/** @internal The text a secret value reads as to agents. */
const REDACTED = "[redacted]"

// Whether a controlled value changed since the last frame was drawn: its new props exist only
// after the view runs, so a key after it draws first.
let controlledChanged = false

/**
 * Takes whether a controlled value changed since the last call, and clears it.
 * @internal
 */
function takeControlledChange() {
  const changed = controlledChanged
  controlledChanged = false
  return changed
}

/**
 * The `value`, `defaultValue` and `onValueChange` contract, for one value of a component. A change
 * reaches agents as `"[redacted]"` when the component's `agent` prop is `"secret"`, and not at all
 * when it is `"hidden"`. `privacy` gives one value a stricter setting than the props say.
 * @experimental
 */
function controllable<Props, T extends AgentValue>(
  context: PrimitiveContext<Props>,
  name: string,
  read: (props: Props) => T | undefined,
  initial: T,
  notify: (props: Props, value: T, details: ChangeDetails) => void,
  privacy?: "secret" | "hidden" | (() => "secret" | "hidden" | undefined),
): Controllable<T> {
  let stored = initial
  let vetoed = false
  function get() {
    const given = read(context.props())
    return given === undefined ? stored : given
  }
  function set(value: T, reason: string, key: Key | null) {
    const props = context.props()
    const details = createChangeDetails(reason, key)
    notify(props, value, details)
    vetoed = details.canceled
    if (details.canceled) {
      return false
    }
    const given = read(context.props())
    if (given === undefined) {
      stored = value
    } else if (given !== value) {
      controlledChanged = true
    }
    const agent =
      (typeof privacy === "function" ? privacy() : privacy) ??
      (props as unknown as { agent?: "secret" | "hidden" }).agent
    if (agent !== "hidden" && agentChanges) {
      const secret = agent === "secret"
      const change: AgentChange = {
        ref: context.id,
        key: name,
        value: secret ? REDACTED : value,
      }
      agentChanges.changes.push(change)
      if (secret) {
        agentChanges.secrets.add(change)
      }
    }
    context.redraw()
    return true
  }
  return { get, set, canceled: () => vetoed }
}

/**
 * A component as it's drawn, or one of its parts: where, in what style, and what it knows.
 * @experimental
 */
interface Part<State, Api, Props> {
  frame: Frame
  rect: Rect
  state: State
  api: Api
  props: Props
  /** The theme it draws with: the app's, with the root's `theme` prop over it. */
  theme: Theme
  /** The glyphs it draws with: the app's, with the root's `glyphs` prop over them. */
  glyphs: Glyphs
  /** The spacing it draws with: the app's, with the root's `spacing` prop over it. */
  spacing: Spacing
  /** The style its part gives it now, with the root's `style` over it, as an id for `text`. */
  style: number
  /**
   * Whether it's drawn on the theme's `surface`: a raised component, in an app that has one,
   * with no background of its own.
   */
  raised: boolean
  /** Whether it has the focus. */
  focused: boolean
  /** Whether a part of the same component has it: an item of the list that has the focus. */
  focusWithin: boolean
  /** An item's value, or "". */
  value: string
  /** An item's label, or its value. */
  label: string
  /** @internal */
  core: Core<Props>
  /** @internal The names of the parts drawn inside this one in this frame. */
  drew: string[]
}

/**
 * How a part layers over what's behind it: a dialog, or an open menu. A modal layer blocks keys,
 * clicks, and the focus behind it. Any layer hears Escape and a press outside it.
 * @experimental
 */
interface LayerOptions<State = unknown, Api = unknown, Props = unknown> {
  /** Whether it blocks keys, clicks, and the focus behind it. True unless set. */
  modal?: boolean
  /** Whether it blocks keys, clicks, and the focus behind it now, read when the layer is drawn. */
  modalRule?: () => boolean
  /** The part or component id to focus when it opens, over `autoFocus` and the first part. */
  initialFocus?: string
  /** The part or component id to focus when it opens now, read when the layer is drawn. */
  initialFocusRule?: () => string | undefined
  /** The part or component id to focus when it closes, over the part that had it before. */
  finalFocus?: string
  /** The part or component id to focus when it closes now, read when the layer is drawn. */
  finalFocusRule?: () => string | undefined
  /** Whether the focus goes back to where it was when it closes. True unless set. */
  restoreFocus?: boolean
  /** Whether the focus goes back now, read when the layer is drawn. */
  restoreFocusRule?: () => boolean
  /** Whether a point is on it: its rect, plus an anchor's, for a menu and its trigger. */
  contains?: (x: number, y: number) => boolean
  /** Closes it on Escape, after the focused part left the key alone. */
  escape?: (key: Key, part: Part<State, Api, Props>) => boolean
  /** Handles a press outside it. */
  outsidePress?: (key: Key, part: Part<State, Api, Props>) => boolean
  /** Its own keys, before the focused part and before Escape. True when it took the key. */
  keysFirst?: (key: Key, part: Part<State, Api, Props>) => boolean
}

/** @experimental */
interface PartOptions<State, Api, Props> {
  /**
   * Takes keys while focused; Tab moves the focus between such parts. A function is asked as the
   * part is drawn: a disabled or read-only field can leave the order.
   */
  focusable?: boolean | ((part: Part<State, Api, Props>) => boolean)
  /** Its keys: while it's focused, or while it's an open dialog. True when it handled one. */
  keys?: (key: Key, part: Part<State, Api, Props>) => boolean
  /**
   * While it's an open trap, sees each key before the focused part, Tab included. True when it
   * handled one. Unlike `keys`, it hears keys a part inside it would take too.
   */
  keysFirst?: (key: Key, part: Part<State, Api, Props>) => boolean
  /** Its style. */
  style?: (part: Part<State, Api, Props>) => StyleInput
  /** Whether it's drawn. */
  present?: (part: Part<State, Api, Props>) => boolean
  /** An item's action: Enter on it, or a click in an app with `mouse`. */
  press?: (part: Part<State, Api, Props>, key: Key | null) => void
  /**
   * Its own mouse handling, in an app with `mouse`: a `mouse` key over it, after a click has given
   * it the focus. True when it took it.
   */
  mouse?: (key: Key, part: Part<State, Api, Props>) => boolean
  /**
   * Takes a wheel report under it in an app with `mouse`. True when it scrolled or otherwise
   * handled it; false lets the report reach the part drawn under it, then the ones around it.
   */
  wheel?: (key: Key, part: Part<State, Api, Props>) => boolean
  /**
   * While it's drawn, a layer over what's behind it: a dialog with `true`, or an open menu with
   * `{ modal: false }`. A modal layer keeps keys, clicks, and the focus inside it.
   */
  trap?: boolean | LayerOptions<State, Api, Props>
  /** Whether a raised component fills this part's rect with the surface before it draws. */
  fill?: boolean
  /** What it draws around its body, first: a border. Returns the rect left inside it. */
  decorate?: (part: Part<State, Api, Props>) => Rect
  /** What it draws when it's given no body. */
  draw?: (part: Part<State, Api, Props>) => void
  /** Skips it in Tab order and in `focus`. A function reads it from the part. */
  disabled?: boolean | ((part: Part<State, Api, Props>) => boolean)
  /**
   * Takes Tab itself while focused: Tab reaches its `keys` before the focus moves. A function
   * reads it from the part.
   */
  acceptsTab?: boolean | ((part: Part<State, Api, Props>) => boolean)
}

/** @internal What a component keeps between frames, besides its state. */
interface Core<Props> {
  id: string
  props: Props
  frame: Frame
  drawn: string[]
  last: string[]
  labels: Map<string, string>
  presses: Map<string, (key: Key | null) => void>
  /** The values of the disabled items it drew. */
  disabled: Set<string>
}

/** @experimental */
interface RootProps {
  /** Tells two of the same component apart, and keeps each one's state. Agents call it by it. */
  id?: string
  /** What it's called, for agents: `"Search"`, `"Files"`. */
  label?: string
  /** What agents see of it: `"secret"` reads its values as `"[redacted]"`, `"hidden"` leaves it out. */
  agent?: "secret" | "hidden"
  /** Roles to draw this instance with: each one keeps its settings from the app's theme that it doesn't set. */
  theme?: Partial<Theme>
  /** Glyphs to draw this instance with, over the app's: only the ones it changes. */
  glyphs?: Partial<Glyphs>
  /** Spacing to draw this instance with, over the app's: only what it changes. */
  spacing?: Partial<Spacing>
  /**
   * A style for this instance's content, over the role styles it's drawn with. A background a
   * role sets itself, such as a highlight's, stays over this style's `bg`.
   */
  style?: StyleInput
  /** Takes the focus when nothing else does: the first frame, or after the focused part goes. */
  autoFocus?: boolean
  /**
   * Where it goes in Tab order, lower first. Parts of components without one come after those
   * with one, in draw order. A negative value leaves it out of Tab order; `focus` still reaches it.
   */
  tabIndex?: number
  /**
   * Whether its parts take the focus. False leaves them out of Tab order and `focus`, and they
   * take no keys, while the wheel under them still scrolls them. True unless set.
   */
  focusable?: boolean
  /**
   * Takes no keys, is skipped by Tab and `focus`, takes no clicks, and the wheel under it does
   * nothing. `focusable: false` leaves the wheel working.
   */
  disabled?: boolean
  /** Called when the focus moves into one of its parts. */
  onFocus?: (details: FocusDetails) => void
  /** Called when the focus leaves one of its parts. */
  onBlur?: (details: FocusDetails) => void
}

/** @experimental */
interface PartProps {
  /** An item's value. */
  value: string
  /** An item's label, for typeahead; its value when empty. */
  label: string
  /**
   * Whether the item is disabled: it takes no clicks and no `press`, and a component's keys and
   * typeahead skip it.
   */
  disabled?: boolean
}

const NO_ITEM: PartProps = { value: "", label: "" }
const NO_STYLE: StyleInput = {}

/**
 * A part, as a function to draw it with: inside its component, in a rect, with a body that draws
 * inside it instead of its own drawing, and as an item when given `item`.
 * @experimental
 */
type PartFunction<State, Api, Props> = (
  parent: Part<State, Api, Props>,
  rect: Rect,
  body?: ((part: Part<State, Api, Props>) => void) | null,
  item?: PartProps,
) => void

/**
 * Draws a component and keeps its state while it's drawn every frame. A component left out of
 * one frame starts over the next time it's drawn.
 * @experimental
 */
type RootFunction<State, Api, Props> = (
  frame: Frame,
  props: Props,
  body: (root: Part<State, Api, Props>) => void,
) => void

let nextSlot = 1

interface FrameInstances<State, Api, Props> {
  current: Map<string, Instance<State, Api, Props>>
  previous: Map<string, Instance<State, Api, Props>>
}

interface Instance<State, Api, Props> {
  core: Core<Props>
  state: State
  api: Api
}

/**
 * Puts one component's state, behaviors and slots together, with no styles of its own. It
 * returns the component: `Root` and the parts the `slots` name, each a function to draw it with.
 * @experimental
 */
function definePrimitive<State, Api, Props extends RootProps, Parts>(definition: {
  name: string
  /**
   * Whether it's drawn on the theme's `surface` when there is one: a field or a button. The
   * surface is then its `style`'s background, unless the instance gives one.
   */
  raised?: boolean
  state: (context: PrimitiveContext<Props>) => State
  api: (context: PrimitiveContext<Props>, state: State) => Api
  /** Keys for the whole component, after its focused part's. */
  keys?: (key: Key, part: Part<State, Api, Props>) => boolean
  /** What it tells an agent, read from it as it was last drawn. */
  agent?: (root: Part<State, Api, Props>) => AgentDescription
  slots: (
    slot: (
      name: string,
      options: PartOptions<State, Api, Props>,
    ) => PartFunction<State, Api, Props>,
    Root: RootFunction<State, Api, Props>,
  ) => Parts
}) {
  const slot = nextSlot++
  let active: FrameInstances<State, Api, Props> | null = null

  function create(id: string, frame: Frame, props: Props) {
    const core: Core<Props> = {
      id,
      props,
      frame,
      drawn: [],
      last: [],
      labels: new Map(),
      presses: new Map(),
      disabled: new Set(),
    }
    const context: PrimitiveContext<Props> = {
      id,
      props: () => core.props,
      generation: () => core.frame.generation,
      theme: () => mergeThemes(core.frame.theme, core.props.theme),
      items: () => core.last,
      labelOf: (value) => core.labels.get(value) ?? value,
      isDisabled: (value) => core.disabled.has(value),
      press: (value, key) => {
        const press = core.presses.get(value)
        if (!press) {
          return false
        }
        press(key)
        return true
      },
      redraw: () => core.frame.redraw(),
    }
    const state = definition.state(context)
    const api = definition.api(context, state)
    const instance: Instance<State, Api, Props> = { core, state, api }
    return instance
  }

  function Root(frame: Frame, props: Props, body: (root: Part<State, Api, Props>) => void) {
    const base = props.id ?? definition.name
    // The ids below are all taken in this frame, so each base remembers the suffix to try next
    // instead of probing up from 2 for every component drawn without an id.
    let count = frame.suffixes.get(base) ?? 1
    let id = count === 1 ? base : `${base}#${count}`
    while (frame.seen.has(id)) {
      count++
      id = `${base}#${count}`
    }
    frame.seen.add(id)
    frame.suffixes.set(base, count + 1)
    let store: FrameInstances<State, Api, Props> | null = null
    const load = frame.primitiveLoaders.get(slot)
    if (load) {
      load()
      store = active
      active = null
    }
    if (!store) {
      const fresh: FrameInstances<State, Api, Props> = {
        current: new Map(),
        previous: new Map(),
      }
      frame.primitiveLoaders.set(slot, () => {
        active = fresh
      })
      frame.primitiveSwaps.push(() => {
        fresh.previous.clear()
        const swap = fresh.previous
        fresh.previous = fresh.current
        fresh.current = swap
        return fresh.current.size + fresh.previous.size
      })
      store = fresh
    }
    let instance = store.current.get(id)
    if (!instance) {
      instance = store.previous.get(id)
      store.previous.delete(id)
      if (!instance) {
        instance = create(id, frame, props)
      }
      store.current.set(id, instance)
    }
    const { core } = instance
    core.props = props
    core.frame = frame
    core.last = core.drawn
    core.drawn = []
    core.presses.clear()
    core.disabled.clear()
    const theme = mergeThemes(frame.theme, props.theme)
    const surface = surfaceOfTint(theme, frame.tint)
    const raised = definition.raised === true && surface !== null && props.style?.bg === undefined
    if (
      definition.raised === true &&
      frame.surfaces &&
      props.style?.bg === undefined &&
      (surface !== null || typeof theme.surface === "string")
    ) {
      // Its look changes when the terminal says what its background is.
      frame.surfaceUsed = true
    }
    if (raised && surface !== null) {
      // The parts draw with the surface under the app's own style, so its foreground and text
      // attributes reach them too.
      props = { ...props, style: mergeStyles(surface, props.style ?? NO_STYLE) }
    }
    const root: Part<State, Api, Props> = {
      frame,
      rect: frame.rect,
      state: instance.state,
      api: instance.api,
      props,
      theme,
      raised,
      glyphs: mergeGlyphs(frame.glyphs, props.glyphs),
      spacing: mergeSpacing(frame.spacing, props.spacing),
      style: props.style ? frame.styles.style(props.style) : 0,
      focused: false,
      focusWithin: frame.focused.startsWith(`${id}/`),
      value: "",
      label: "",
      core,
      drew: [],
    }
    const focusables = frame.focusables.length
    const regions = frame.regions.length
    const layers = frame.layers.length
    const agents = frame.agents.length
    const agent = definition.agent
    if (agent && props.agent !== "hidden") {
      frame.agents.push({
        ref: id,
        component: definition.name,
        label: props.label ?? "",
        secret: props.agent === "secret",
        describe: () => agent(root),
      })
    }
    let completed = false
    try {
      body(root)
      completed = true
    } finally {
      if (!completed) {
        frame.focusables.length = focusables
        frame.regions.length = regions
        frame.layers.length = layers
        frame.agents.length = agents
      }
    }
  }

  function part(name: string, options: PartOptions<State, Api, Props>) {
    const draw: PartFunction<State, Api, Props> = (parent, rect, body = null, item = NO_ITEM) => {
      const { frame, core } = parent
      const focusId = `${core.id}/${name}`
      const overlay = options.trap !== undefined && options.trap !== false
      const settings = typeof options.trap === "object" ? options.trap : null
      const modal =
        overlay &&
        (settings === null ||
          (settings.modalRule ? settings.modalRule() : settings.modal !== false))
      const current: Part<State, Api, Props> = {
        frame,
        rect,
        state: parent.state,
        api: parent.api,
        props: parent.props,
        theme: parent.theme,
        raised: parent.raised,
        glyphs: parent.glyphs,
        spacing: parent.spacing,
        style: 0,
        focused: false,
        focusWithin: parent.focusWithin,
        value: item.value,
        label: item.label || item.value,
        core,
        drew: [],
      }
      if (options.present && !options.present(current)) {
        return
      }
      const previousTrap = frame.trap
      const previousOwner = frame.owner
      const previousBlocked = frame.blocked
      const previousKeys = frame.keysHandler
      const previousKeysOwner = frame.keysHandlerOwner
      const outerKeys = modal ? null : previousKeys
      const outerOwner = outerKeys ? previousKeysOwner : ""
      const focusables = frame.focusables.length
      const regions = frame.regions.length
      const layers = frame.layers.length
      const agents = frame.agents.length
      let completed = false
      if (modal) {
        frame.trap = focusId
      }
      try {
        const focusable =
          parent.props.focusable !== false &&
          (typeof options.focusable === "function"
            ? options.focusable(current)
            : options.focusable === true)
        current.focused = focusable && frame.focused === focusId
        parent.drew.push(name)
        const privacy = parent.props.agent
        if (privacy === "secret" || privacy === "hidden") {
          frame.privateParts.push({ rect, privacy })
        }
        if (options.style || parent.props.style) {
          const own = options.style ? options.style(current) : NO_STYLE
          current.style = frame.styles.style(
            parent.props.style ? instanceStyle(own, parent.props.style) : own,
          )
        }
        const itemDisabled = item.disabled === true
        if (item.value) {
          core.drawn.push(item.value)
          core.labels.set(item.value, current.label)
          if (itemDisabled) {
            core.disabled.add(item.value)
          } else if (options.press) {
            const press = options.press
            core.presses.set(item.value, (key) => press(current, key))
          }
        }
        const own = options.keys
        const root = definition.keys
        const keys = (key: Key) =>
          (own ? own(key, current) : false) || (root ? root(key, current) : false)
        const disabled =
          itemDisabled ||
          parent.props.disabled === true ||
          options.disabled === true ||
          (typeof options.disabled === "function" && options.disabled(current))
        const blocked = previousBlocked || disabled
        const ownsKeys = own !== undefined || root !== undefined
        if (focusable) {
          const acceptsTab =
            options.acceptsTab === true ||
            (typeof options.acceptsTab === "function" && options.acceptsTab(current))
          frame.focusables.push({
            id: focusId,
            root: core.id,
            trap: frame.trap,
            keys,
            tabIndex: parent.props.tabIndex,
            disabled: blocked,
            acceptsTab,
            autoFocus: parent.props.autoFocus === true,
            onFocus: parent.props.onFocus,
            onBlur: parent.props.onBlur,
          })
        }
        if (overlay) {
          const first = options.keysFirst ?? settings?.keysFirst
          const escape = settings?.escape
          const outsidePress = settings?.outsidePress
          frame.layers.push({
            id: focusId,
            owner: core.id,
            rect,
            modal,
            contains: settings?.contains ?? null,
            keysFirst: first ? (key: Key) => first(key, current) : null,
            keysFirstOwner: first ? core.id : "",
            keys: ownsKeys ? keys : outerKeys,
            keysOwner: ownsKeys ? core.id : outerOwner,
            onEscape: escape ? (key: Key) => escape(key, current) : null,
            onEscapeOwner: escape ? core.id : "",
            onOutsidePress: outsidePress ? (key: Key) => outsidePress(key, current) : null,
            onOutsidePressOwner: outsidePress ? core.id : "",
            initialFocus: settings?.initialFocusRule
              ? (settings.initialFocusRule() ?? "")
              : (settings?.initialFocus ?? ""),
            finalFocus: settings?.finalFocusRule
              ? (settings.finalFocusRule() ?? "")
              : (settings?.finalFocus ?? ""),
            restoreFocus: settings?.restoreFocusRule
              ? settings.restoreFocusRule()
              : settings?.restoreFocus !== false,
          })
        }
        if (frame.mouse) {
          const press = item.value ? options.press : undefined
          const mouse = options.mouse
          const wheel = options.wheel
          const region = focusable ? focusId : previousOwner
          if (region || press || mouse || wheel) {
            frame.regions.push({
              rect,
              owner: region,
              root: core.id,
              trap: frame.trap,
              disabled: blocked,
              keys: ownsKeys ? keys : outerKeys,
              press: press ? (key) => press(current, key) : null,
              mouse: mouse ? (key) => mouse(key, current) : null,
              wheel: wheel ? (key) => wheel(key, current) : null,
            })
          }
        }
        if (focusable) {
          frame.owner = focusId
        }
        if (options.fill && current.raised) {
          paint(frame, rect, parent.props.style ?? NO_STYLE)
        }
        frame.blocked = blocked
        frame.keysHandler = ownsKeys ? keys : outerKeys
        frame.keysHandlerOwner = ownsKeys ? core.id : outerOwner
        if (options.decorate) {
          current.rect = options.decorate(current)
        }
        if (body) {
          body(current)
        } else if (options.draw) {
          options.draw(current)
        }
        completed = true
      } finally {
        frame.trap = previousTrap
        frame.owner = previousOwner
        frame.blocked = previousBlocked
        frame.keysHandler = previousKeys
        frame.keysHandlerOwner = previousKeysOwner
        if (!completed) {
          frame.focusables.length = focusables
          frame.regions.length = regions
          frame.layers.length = layers
          frame.agents.length = agents
        }
      }
    }
    return draw
  }

  return definition.slots(part, Root)
}

export {
  type AgentChange,
  type AgentDescription,
  type AgentEntry,
  type AgentValue,
  runAsAgent,
  type ChangeDetails,
  type ChangeSource,
  type CommitDetails,
  type Controllable,
  controllable,
  definePrimitive,
  REDACTED,
  type LayerOptions,
  type Part,
  type PartFunction,
  type PartOptions,
  type PartProps,
  type PrimitiveContext,
  type RootFunction,
  type RootProps,
  takeControlledChange,
}
