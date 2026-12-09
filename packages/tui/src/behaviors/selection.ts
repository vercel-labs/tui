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

/**
 * The selection shared by lists and tables: one value or many. A plain pick replaces the
 * selection, Shift extends it from the value chosen before, and Ctrl toggles one value.
 * @experimental
 */
function createSelection(options: SelectionOptions) {
  // The value the last choice started from, and what was selected before its range.
  let anchor = ""
  let base: readonly string[] = []

  function mode() {
    return options.mode()
  }
  /** The values selected now, as the component stores them. */
  function selected() {
    return options.selected()
  }
  /** Whether a value is selected. */
  function has(value: string) {
    return options.has ? options.has(value) : selected().includes(value)
  }
  /** Whether a value can be picked, toggled, or added to a range. */
  function canSelect(value: string) {
    return options.selectable ? options.selectable(value) : true
  }
  /** The values in the order their items are drawn, without duplicates. */
  function ordered(values: readonly string[]) {
    const wanted = new Set(values)
    return options.values().filter((value) => wanted.has(value))
  }
  function commit(values: readonly string[], reason: string, key: Key | null) {
    return options.set(values, reason, key)
  }
  /** Chooses one value and drops the rest. */
  function selectOnly(value: string, key: Key | null) {
    if (!canSelect(value)) {
      return false
    }
    const next = ordered([value])
    const changed = commit(next, key ? "item-press" : "imperative", key)
    if (changed) {
      anchor = value
      base = next
    }
    return changed
  }
  /** Checks a value that is not selected, and unchecks one that is. */
  function toggle(value: string, key: Key | null) {
    if (!canSelect(value)) {
      return false
    }
    if (mode() === "single") {
      return has(value) ? clear(key) : selectOnly(value, key)
    }
    const was = selected()
    const on = !was.includes(value)
    const next = on
      ? ordered([...was, value])
      : ordered(was.filter((candidate) => candidate !== value))
    const changed = commit(next, key ? "item-press" : "imperative", key)
    if (changed) {
      anchor = value
      base = next
    }
    return changed
  }
  /** The values from the anchor to `value`, added to what was selected before the range. */
  function extendTo(value: string, key: Key | null) {
    if (!canSelect(value)) {
      return false
    }
    if (mode() === "single") {
      return selectOnly(value, key)
    }
    const all = options.values()
    const from = anchor || options.current() || value
    const start = all.indexOf(from)
    const end = all.indexOf(value)
    if (start < 0 || end < 0) {
      return selectOnly(value, key)
    }
    const first = Math.min(start, end)
    const last = Math.max(start, end)
    const before = anchor ? base : selected()
    const range = all.slice(first, last + 1)
    // Skip values the list cannot select, without touching any selected before the range.
    const next = ordered(before.concat(options.selectable ? range.filter(canSelect) : range))
    const reason =
      key && key.name !== "mouse" ? "list-navigation" : key ? "item-press" : "imperative"
    const changed = commit(next, reason, key)
    if (changed) {
      anchor = from
      base = ordered(before)
    }
    return changed
  }
  /** What a click does: Shift extends, Ctrl toggles, and a plain pick chooses one value. */
  function pick(value: string, key: Key | null) {
    if (mode() === "single") {
      return selectOnly(value, key)
    }
    if (key?.shift) {
      return extendTo(value, key)
    }
    if (key?.ctrl) {
      return toggle(value, key)
    }
    return selectOnly(value, key)
  }
  /** Every selectable value, in the order drawn, without duplicates. */
  function allSelectable() {
    const values = options.values()
    if (!options.selectable) {
      return values
    }
    const seen = new Set<string>()
    const next: string[] = []
    for (let index = 0; index < values.length; index++) {
      const value = values[index]
      if (!seen.has(value) && canSelect(value)) {
        seen.add(value)
        next.push(value)
      }
    }
    return next
  }
  /** Selects every selectable value. Multiple mode only; the change reports `select-all`. */
  function selectAll(key: Key | null) {
    if (mode() === "single") {
      return false
    }
    const next = allSelectable()
    const changed = commit(next, key ? "select-all" : "imperative", key)
    if (changed) {
      anchor = ""
      base = next
    }
    return changed
  }
  /** Selects every selectable value, or clears the selection when they all are. */
  function toggleAll(key: Key | null) {
    if (mode() === "single") {
      return false
    }
    const values = options.values()
    let every = true
    for (let index = 0; index < values.length; index++) {
      const value = values[index]
      if (canSelect(value) && !has(value)) {
        every = false
        break
      }
    }
    if (!every) {
      return selectAll(key)
    }
    const changed = commit([], key ? "select-all" : "imperative", key)
    if (changed) {
      anchor = ""
      base = []
    }
    return changed
  }
  /** Drops every selected value. */
  function clear(key: Key | null) {
    const changed = commit([], key ? "item-press" : "imperative", key)
    if (changed) {
      anchor = ""
      base = []
    }
    return changed
  }
  return {
    /** The selected values now. */
    selected,
    /** Whether a value is selected. */
    has,
    /** Chooses one value and drops the rest. */
    selectOnly,
    /** Checks a value that is not selected, and unchecks one that is. */
    toggle,
    /** Extends the selection from the anchor to `value`. */
    extendTo,
    /** What a click does, by its modifiers. */
    pick,
    /** Selects every selectable value. Multiple mode only. */
    selectAll,
    /** Selects every selectable value, or clears the selection when they all are. */
    toggleAll,
    /** Drops every selected value. */
    clear,
  }
}

export { createSelection, type SelectionMode, type SelectionOptions }
