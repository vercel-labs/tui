import type { Key } from "../terminal/keys.ts"

/** Which arrow keys move a list: Up and Down, Left and Right, or both. @experimental */
type NavigationOrientation = "vertical" | "horizontal" | "both"

/** @experimental */
interface ListNavigationOptions {
  /** Whether moving past the last item goes to the first, and back. A function is read per key. */
  loop?: boolean | (() => boolean)
  /** How many items a page key moves by. 10 unless set. A function is read per key. */
  page?: number | (() => number)
  /** Which arrow keys move: `"vertical"`, `"horizontal"`, or `"both"`. `"vertical"` unless set. */
  orientation?: NavigationOrientation | (() => NavigationOrientation)
}

/** What a set of navigation operations shares. @internal */
interface NavigationState {
  loop: ListNavigationOptions["loop"]
  page: ListNavigationOptions["page"]
  orientation: ListNavigationOptions["orientation"]
  checkedValues: readonly string[] | null
  valueIsDisabled: ((value: string) => boolean) | null
}

/** The first or last enabled index, or null when every item is disabled. */
function edgeIndex(count: number, direction: number, isDisabled?: (index: number) => boolean) {
  let index = direction > 0 ? 0 : count - 1
  if (isDisabled === undefined) {
    return index
  }
  for (let moved = 0; moved < count; moved++) {
    if (!isDisabled(index)) {
      return index
    }
    index += direction
  }
  return null
}

/** The state a set of navigation operations shares. @internal */
function createNavigationState(options: ListNavigationOptions = {}): NavigationState {
  return {
    loop: options.loop,
    page: options.page,
    orientation: options.orientation,
    checkedValues: null,
    valueIsDisabled: null,
  }
}

/** An item a list finds by its value. @internal */
interface IndexedItem {
  readonly value: string
}

/**
 * Index of the item whose `value` equals `value`, checking `hint` first so a steady highlight
 * avoids scanning the whole list (matching `Table`'s index hint).
 * @internal
 */
function hintedIndex<Item extends IndexedItem>(
  items: readonly Item[],
  value: string,
  hint: number,
) {
  if (hint >= 0 && hint < items.length && items[hint]?.value === value) {
    return hint
  }
  for (let index = 0; index < items.length; index++) {
    if (items[index]?.value === value) {
      return index
    }
  }
  return -1
}

function loopSetting(state: NavigationState) {
  const value = state.loop
  return value === undefined ? false : typeof value === "function" ? value() : value
}

function pageSetting(state: NavigationState) {
  const value = state.page
  return Math.max(1, value === undefined ? 10 : typeof value === "function" ? value() : value)
}

function orientationSetting(state: NavigationState) {
  const value = state.orientation
  return value === undefined ? "vertical" : typeof value === "function" ? value() : value
}

/** Where `by` items from index `at` land, skipping disabled items the way it moves. */
function stepIndex(
  state: NavigationState,
  count: number,
  at: number,
  by: number,
  isDisabled?: (index: number) => boolean,
) {
  const last = count - 1
  const loop = loopSetting(state)
  let next: number
  if (at < 0) {
    next = by > 0 ? 0 : last
  } else {
    next = at + by
    if (loop && (next < 0 || next > last) && Math.abs(by) === 1) {
      next = next < 0 ? last : 0
    } else {
      next = Math.max(0, Math.min(last, next))
    }
  }
  if (isDisabled === undefined) {
    return next
  }
  if (!isDisabled(next)) {
    return next
  }
  const direction = by > 0 ? 1 : -1
  const wraps = loop && Math.abs(by) === 1
  let index = next
  // At most one pass, so an all-disabled list ends without looping forever.
  for (let moved = 0; moved < count; moved++) {
    index += direction
    if (index < 0 || index > last) {
      if (!wraps) {
        break
      }
      index = direction > 0 ? 0 : last
    }
    if (!isDisabled(index)) {
      return index
    }
  }
  // Nothing enabled past the jump: take the nearest enabled item on the way back to the
  // current one, so a page key stops at the last enabled item instead of not moving.
  if (at >= 0 && at <= last) {
    const back = -direction
    for (let scan = next + back; back > 0 ? scan <= at : scan >= at; scan += back) {
      if (!isDisabled(scan)) {
        return scan
      }
    }
  }
  return null
}

/**
 * Where a key moves the highlight from index `at` of `count` items, -1 for none; null when it
 * doesn't move it or when every item is disabled.
 * @internal
 */
function navigationMoveIndex(
  state: NavigationState,
  count: number,
  at: number,
  key: Key,
  isDisabled?: (index: number) => boolean,
) {
  if (!count || key.alt) {
    return null
  }
  const orientation = orientationSetting(state)
  const vertical = orientation !== "horizontal"
  const horizontal = orientation !== "vertical"
  if (vertical && (key.name === "down" || (key.ctrl && key.name === "char" && key.text === "n"))) {
    return stepIndex(state, count, at, 1, isDisabled)
  }
  if (vertical && (key.name === "up" || (key.ctrl && key.name === "char" && key.text === "p"))) {
    return stepIndex(state, count, at, -1, isDisabled)
  }
  if (horizontal && key.name === "left") {
    return stepIndex(state, count, at, -1, isDisabled)
  }
  if (horizontal && key.name === "right") {
    return stepIndex(state, count, at, 1, isDisabled)
  }
  if (key.name === "home" && !key.ctrl) {
    return edgeIndex(count, 1, isDisabled)
  }
  if (key.name === "end" && !key.ctrl) {
    return edgeIndex(count, -1, isDisabled)
  }
  if (key.name === "pagedown") {
    return stepIndex(state, count, at, pageSetting(state), isDisabled)
  }
  if (key.name === "pageup") {
    return stepIndex(state, count, at, -pageSetting(state), isDisabled)
  }
  return null
}

// One adapter for a value check, so passing `isDisabled` doesn't build a closure per key.
function indexIsDisabled(state: NavigationState, index: number) {
  const values = state.checkedValues
  const check = state.valueIsDisabled
  return values === null || check === null ? false : check(values[index] ?? "")
}

/** Where a key moves the highlight of `values`, or the next enabled value; null when none. @internal */
function navigationMove(
  state: NavigationState,
  values: readonly string[],
  current: string,
  key: Key,
  isDisabled?: (value: string) => boolean,
) {
  if (isDisabled === undefined) {
    const index = navigationMoveIndex(state, values.length, values.indexOf(current), key)
    return index === null ? null : (values[index] ?? null)
  }
  state.checkedValues = values
  state.valueIsDisabled = isDisabled
  const index = navigationMoveIndex(
    state,
    values.length,
    values.indexOf(current),
    key,
    (position) => indexIsDisabled(state, position),
  )
  state.checkedValues = null
  state.valueIsDisabled = null
  return index === null ? null : (values[index] ?? null)
}

/**
 * Where a key moves the highlight in a list: up, down, Home, End and the page keys, plus
 * Ctrl+P and Ctrl+N. Left and Right move a horizontal or both-way list. Disabled items are
 * skipped, and an all-disabled list reports no move. Null when the key doesn't move it.
 * @experimental
 */
function createListNavigation(options: ListNavigationOptions = {}) {
  const state = createNavigationState(options)
  return {
    /** Where a key moves the highlight of `values`, or the next enabled value; null when none. */
    move: (
      values: readonly string[],
      current: string,
      key: Key,
      isDisabled?: (value: string) => boolean,
    ) => navigationMove(state, values, current, key, isDisabled),
    /**
     * Where a key moves the highlight from index `at` of `count` items, -1 for none; null when it
     * doesn't move it or when every item is disabled.
     */
    moveIndex: (count: number, at: number, key: Key, isDisabled?: (index: number) => boolean) =>
      navigationMoveIndex(state, count, at, key, isDisabled),
  }
}

export {
  createListNavigation,
  createNavigationState,
  hintedIndex,
  type IndexedItem,
  type ListNavigationOptions,
  navigationMove,
  navigationMoveIndex,
  type NavigationOrientation,
  type NavigationState,
}
