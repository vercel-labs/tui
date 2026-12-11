import type { Key } from "../terminal/keys.ts"

/** Whether a list picks one value or several. @experimental */
type SelectionMode = "single" | "multiple"

/** @experimental */
interface SelectionOptions {
  /** `"single"` unless set. */
  mode: () => SelectionMode
  /** The values in the order they are drawn. */
  values: () => readonly string[]
  /** The selected values now. */
  selected: () => readonly string[]
  /** Whether a value is selected, without building the list. */
  has?: (value: string) => boolean
  /** Stores the selected values. True when it changed. */
  set: (values: readonly string[], reason: string, key: Key | null) => boolean
  /** The value the keys are on, where a range starts when none was chosen before. */
  current: () => string
  /** Whether a value can be selected, toggled, or added to a range. All values unless set. */
  selectable?: (value: string) => boolean
}

/** The anchor and base a set of selection operations shares. @internal */
interface SelectionState {
  anchor: string
  base: readonly string[]
}

function createSelectionState(): SelectionState {
  return { anchor: "", base: [] }
}

function selectedOf(options: SelectionOptions) {
  return options.selected()
}
function hasValue(options: SelectionOptions, value: string) {
  return options.has ? options.has(value) : options.selected().includes(value)
}
function canSelect(options: SelectionOptions, value: string) {
  return options.selectable ? options.selectable(value) : true
}
function ordered(options: SelectionOptions, values: readonly string[]) {
  const wanted = new Set(values)
  return options.values().filter((value) => wanted.has(value))
}
function commit(
  options: SelectionOptions,
  values: readonly string[],
  reason: string,
  key: Key | null,
) {
  return options.set(values, reason, key)
}

/** The selection operations `createSelection` returns. @experimental */
interface Selection {
  /** The selected values now. */
  selected: () => readonly string[]
  /** Whether a value is selected. */
  has: (value: string) => boolean
  /** Chooses one value and drops the rest. */
  selectOnly: (value: string, key: Key | null) => boolean
  /** Checks a value that is not selected, and unchecks one that is. */
  toggle: (value: string, key: Key | null) => boolean
  /** Extends the selection from the anchor to `value`. */
  extendTo: (value: string, key: Key | null) => boolean
  /** What a click does, by its modifiers. */
  pick: (value: string, key: Key | null) => boolean
  /** Selects every selectable value. Multiple mode only. */
  selectAll: (key: Key | null) => boolean
  /** Selects every selectable value, or clears the selection when they all are. */
  toggleAll: (key: Key | null) => boolean
  /** Drops every selected value. */
  clear: (key: Key | null) => boolean
}

/** Chooses one value and drops the rest. @internal */
function selectionSelectOnly(
  state: SelectionState,
  options: SelectionOptions,
  value: string,
  key: Key | null,
) {
  if (!canSelect(options, value)) {
    return false
  }
  const next = ordered(options, [value])
  const changed = commit(options, next, key ? "item-press" : "imperative", key)
  if (changed) {
    state.anchor = value
    state.base = next
  }
  return changed
}

/** Drops every selected value. @internal */
function selectionClear(state: SelectionState, options: SelectionOptions, key: Key | null) {
  const changed = commit(options, [], key ? "item-press" : "imperative", key)
  if (changed) {
    state.anchor = ""
    state.base = []
  }
  return changed
}

/** Checks a value that is not selected, and unchecks one that is. @internal */
function selectionToggle(
  state: SelectionState,
  options: SelectionOptions,
  value: string,
  key: Key | null,
) {
  if (!canSelect(options, value)) {
    return false
  }
  if (options.mode() === "single") {
    return hasValue(options, value)
      ? selectionClear(state, options, key)
      : selectionSelectOnly(state, options, value, key)
  }
  const was = options.selected()
  const on = !was.includes(value)
  const next = on
    ? ordered(options, [...was, value])
    : ordered(
        options,
        was.filter((candidate) => candidate !== value),
      )
  const changed = commit(options, next, key ? "item-press" : "imperative", key)
  if (changed) {
    state.anchor = value
    state.base = next
  }
  return changed
}

/** The values from the anchor to `value`, added to what was selected before the range. @internal */
function selectionExtendTo(
  state: SelectionState,
  options: SelectionOptions,
  value: string,
  key: Key | null,
) {
  if (!canSelect(options, value)) {
    return false
  }
  if (options.mode() === "single") {
    return selectionSelectOnly(state, options, value, key)
  }
  const all = options.values()
  const from = state.anchor || options.current() || value
  const start = all.indexOf(from)
  const end = all.indexOf(value)
  if (start < 0 || end < 0) {
    return selectionSelectOnly(state, options, value, key)
  }
  const first = Math.min(start, end)
  const last = Math.max(start, end)
  const before = state.anchor ? state.base : options.selected()
  const range = all.slice(first, last + 1)
  const next = ordered(
    options,
    before.concat(
      options.selectable ? range.filter((candidate) => canSelect(options, candidate)) : range,
    ),
  )
  const reason = key && key.name !== "mouse" ? "list-navigation" : key ? "item-press" : "imperative"
  const changed = commit(options, next, reason, key)
  if (changed) {
    state.anchor = from
    state.base = ordered(options, before)
  }
  return changed
}

/** What a click does: Shift extends, Ctrl toggles, and a plain pick chooses one value. @internal */
function selectionPick(
  state: SelectionState,
  options: SelectionOptions,
  value: string,
  key: Key | null,
) {
  if (options.mode() === "single") {
    return selectionSelectOnly(state, options, value, key)
  }
  if (key?.shift) {
    return selectionExtendTo(state, options, value, key)
  }
  if (key?.ctrl) {
    return selectionToggle(state, options, value, key)
  }
  return selectionSelectOnly(state, options, value, key)
}

function allSelectable(options: SelectionOptions) {
  const values = options.values()
  if (!options.selectable) {
    return values
  }
  const seen = new Set<string>()
  const next: string[] = []
  for (let index = 0; index < values.length; index++) {
    const value = values[index]
    if (!seen.has(value) && canSelect(options, value)) {
      seen.add(value)
      next.push(value)
    }
  }
  return next
}

/** Selects every selectable value. Multiple mode only. @internal */
function selectionSelectAll(state: SelectionState, options: SelectionOptions, key: Key | null) {
  if (options.mode() === "single") {
    return false
  }
  const next = allSelectable(options)
  const changed = commit(options, next, key ? "select-all" : "imperative", key)
  if (changed) {
    state.anchor = ""
    state.base = next
  }
  return changed
}

/** Selects every selectable value, or clears the selection when they all are. @internal */
function selectionToggleAll(state: SelectionState, options: SelectionOptions, key: Key | null) {
  if (options.mode() === "single") {
    return false
  }
  const values = options.values()
  let every = true
  for (let index = 0; index < values.length; index++) {
    const value = values[index]
    if (canSelect(options, value) && !hasValue(options, value)) {
      every = false
      break
    }
  }
  if (!every) {
    return selectionSelectAll(state, options, key)
  }
  const changed = commit(options, [], key ? "select-all" : "imperative", key)
  if (changed) {
    state.anchor = ""
    state.base = []
  }
  return changed
}

/**
 * The selection shared by lists and tables: one value or many. A plain pick replaces the
 * selection, Shift extends it from the value chosen before, and Ctrl toggles one value.
 * @experimental
 */
function createSelection(options: SelectionOptions) {
  const state = createSelectionState()
  return {
    /** The selected values now. */
    selected: () => selectedOf(options),
    /** Whether a value is selected. */
    has: (value: string) => hasValue(options, value),
    /** Chooses one value and drops the rest. */
    selectOnly: (value: string, key: Key | null) => selectionSelectOnly(state, options, value, key),
    /** Checks a value that is not selected, and unchecks one that is. */
    toggle: (value: string, key: Key | null) => selectionToggle(state, options, value, key),
    /** Extends the selection from the anchor to `value`. */
    extendTo: (value: string, key: Key | null) => selectionExtendTo(state, options, value, key),
    /** What a click does, by its modifiers. */
    pick: (value: string, key: Key | null) => selectionPick(state, options, value, key),
    /** Selects every selectable value. Multiple mode only. */
    selectAll: (key: Key | null) => selectionSelectAll(state, options, key),
    /** Selects every selectable value, or clears the selection when they all are. */
    toggleAll: (key: Key | null) => selectionToggleAll(state, options, key),
    /** Drops every selected value. */
    clear: (key: Key | null) => selectionClear(state, options, key),
  }
}

export {
  createSelection,
  createSelectionState,
  type Selection,
  type SelectionMode,
  type SelectionOptions,
  type SelectionState,
  selectionClear,
  selectionExtendTo,
  selectionPick,
  selectionSelectAll,
  selectionSelectOnly,
  selectionToggle,
  selectionToggleAll,
}
