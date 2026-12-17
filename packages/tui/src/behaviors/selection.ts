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

/** The anchor, base, and written selections a set of selection operations shares. @internal */
interface SelectionState {
  anchor: string
  base: readonly string[]
  /** The selection an owner echoed last, still this state's when a newer write went unread. */
  confirmed: string[] | null
  /** Selections this state wrote that an owner has not echoed yet, oldest first. */
  pending: string[][]
}

function createSelectionState(): SelectionState {
  return { anchor: "", base: [], confirmed: null, pending: [] }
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
/** The values of `wanted` that `all` draws, in its order, once for each time it draws them. */
function orderedIn(all: readonly string[], wanted: readonly string[]) {
  const selected = new Set(wanted)
  return all.filter((value) => selected.has(value))
}
function ordered(options: SelectionOptions, values: readonly string[]) {
  return orderedIn(options.values(), values)
}
/** Whether two lists hold every value as often as the other, whatever their order. */
function sameValues(left: readonly string[], right: readonly string[]) {
  const counts = new Map<string, number>()
  for (let index = 0; index < right.length; index++) {
    const value = right[index]
    const seen = counts.get(value)
    counts.set(value, seen === undefined ? 1 : seen + 1)
  }
  for (let index = 0; index < left.length; index++) {
    const value = left[index]
    const seen = counts.get(value)
    if (seen === undefined) {
      return false
    }
    if (seen === 1) {
      counts.delete(value)
    } else {
      counts.set(value, seen - 1)
    }
  }
  return counts.size === 0
}
/** Whether two selections hold the same values, in any order. */
function matchesValues(left: readonly string[] | null, right: readonly string[]) {
  if (left === null || left.length !== right.length) {
    return false
  }
  let inOrder = true
  for (let index = 0; index < left.length; index++) {
    if (left[index] !== right[index]) {
      inOrder = false
      break
    }
  }
  return inOrder || sameValues(left, right)
}
/** The selection now, confirming the first pending write an owner echoed and dropping older ones. */
function observedSelection(state: SelectionState, options: SelectionOptions) {
  const selected = options.selected()
  if (matchesValues(state.confirmed, selected)) {
    return selected
  }
  for (let index = 0; index < state.pending.length; index++) {
    const proposal = state.pending[index]
    if (matchesValues(proposal, selected)) {
      state.confirmed = proposal
      state.pending.splice(0, index + 1)
      break
    }
  }
  return selected
}
/** Records a write an owner has not echoed yet, skipping an unchanged repeat. */
function queuePending(state: SelectionState, snapshot: string[]) {
  const last = state.pending[state.pending.length - 1]
  if (last !== undefined && matchesValues(last, snapshot)) {
    return
  }
  state.pending.push(snapshot)
}
/**
 * Stores a selection that replaces the range's base, keeping a copy the owner cannot edit and
 * dropping earlier writes, which belonged to the base being replaced.
 */
function replaceBase(
  state: SelectionState,
  options: SelectionOptions,
  anchor: string,
  values: readonly string[],
  reason: string,
  key: Key | null,
) {
  const held = values.slice()
  if (!options.set(values, reason, key)) {
    return false
  }
  state.anchor = anchor
  state.base = held
  state.confirmed = null
  state.pending = [held]
  return true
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
  const reason = key ? "item-press" : "imperative"
  return replaceBase(state, options, value, ordered(options, [value]), reason, key)
}

/** Drops every selected value. @internal */
function selectionClear(state: SelectionState, options: SelectionOptions, key: Key | null) {
  return replaceBase(state, options, "", [], key ? "item-press" : "imperative", key)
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
  const was = observedSelection(state, options)
  const next = was.includes(value)
    ? ordered(
        options,
        was.filter((candidate) => candidate !== value),
      )
    : ordered(options, [...was, value])
  return replaceBase(state, options, value, next, key ? "item-press" : "imperative", key)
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
  let start = -1
  let end = -1
  for (let index = 0; index < all.length; index++) {
    const candidate = all[index]
    if (start < 0 && candidate === from) {
      start = index
    }
    if (end < 0 && candidate === value) {
      end = index
    }
    if (start >= 0 && end >= 0) {
      break
    }
  }
  if (start < 0 || end < 0) {
    const pressed = key ? "item-press" : "imperative"
    return replaceBase(state, options, value, orderedIn(all, [value]), pressed, key)
  }
  const first = Math.min(start, end)
  const last = Math.max(start, end)
  const selectable = options.selectable
  const selected = observedSelection(state, options)
  const own = matchesValues(state.confirmed, selected)
  const before = state.anchor !== "" && own ? state.base : selected
  const wanted = new Set<string>()
  for (let index = first; index <= last; index++) {
    const candidate = all[index]
    if (selectable === undefined || selectable(candidate)) {
      wanted.add(candidate)
    }
  }
  const keep = before.length === 0 ? null : new Set(before)
  const kept: string[] = []
  const next: string[] = []
  for (let index = 0; index < all.length; index++) {
    const candidate = all[index]
    const held = keep !== null && keep.has(candidate)
    if (held) {
      kept.push(candidate)
    }
    if (held || wanted.has(candidate)) {
      next.push(candidate)
    }
  }
  const reason = key && key.name !== "mouse" ? "list-navigation" : key ? "item-press" : "imperative"
  const baseline = own ? null : selected.slice()
  const snapshot = next.slice()
  const changed = options.set(next, reason, key)
  if (changed) {
    state.anchor = from
    state.base = kept
    if (own) {
      queuePending(state, snapshot)
    } else {
      state.confirmed = baseline
      state.pending = matchesValues(baseline, snapshot) ? [] : [snapshot]
    }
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

/** Whether every value that can be selected already is. */
function everySelectable(options: SelectionOptions) {
  const values = options.values()
  for (let index = 0; index < values.length; index++) {
    const value = values[index]
    if (canSelect(options, value) && !hasValue(options, value)) {
      return false
    }
  }
  return true
}

/** Selects every selectable value. Multiple mode only. @internal */
function selectionSelectAll(state: SelectionState, options: SelectionOptions, key: Key | null) {
  if (options.mode() === "single") {
    return false
  }
  const reason = key ? "select-all" : "imperative"
  return replaceBase(state, options, "", allSelectable(options), reason, key)
}

/** Selects every selectable value, or clears the selection when they all are. @internal */
function selectionToggleAll(state: SelectionState, options: SelectionOptions, key: Key | null) {
  if (options.mode() === "single") {
    return false
  }
  if (!everySelectable(options)) {
    return selectionSelectAll(state, options, key)
  }
  return replaceBase(state, options, "", [], key ? "select-all" : "imperative", key)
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
