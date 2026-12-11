import type { Controllable } from "../primitive/primitive.ts"
import type { Key } from "../terminal/keys.ts"
import { createCollection, type CollectionItem } from "./collection.ts"
import { createListNavigation, type NavigationOrientation } from "./list-navigation.ts"
import { createScroll, type ScrollAnchor, wheelKey } from "./scroll.ts"
import type { Selection, SelectionMode, SelectionOptions } from "./selection.ts"
import type { Typeahead } from "./typeahead.ts"

/** @experimental */
interface ListBehaviorOptions<Item extends CollectionItem = CollectionItem> {
  /** The items, groups, and separators it reads. */
  collection: ReturnType<typeof createCollection<Item>>
  /** The highlighted value, controlled or held by the caller. */
  highlighted: Controllable<string>
  /** The selected values now, in draw order. */
  selected: () => readonly string[]
  /** Whether a value is selected, without building the list. */
  hasSelected?: (value: string) => boolean
  /** Stores the selected values. True when it changed. */
  setSelected: (values: readonly string[], reason: string, key: Key | null) => boolean
  /** `"single"` unless set. */
  selectionMode?: () => SelectionMode
  /** Whether the selection follows the keys. `"manual"` unless set. */
  activation?: () => "automatic" | "manual"
  /** Which arrows move. `"vertical"` unless set. */
  orientation?: () => NavigationOrientation
  /** Whether moving past an end goes around. False unless set. */
  loop?: () => boolean
  /**
   * Builds the selection, such as `createSelection`. It receives the options this list reads
   * from: the collection's values, the selected values, its setters, the current value, and
   * which values are selectable. Nothing selects when unset.
   */
  selection?: (options: SelectionOptions) => Selection
  /**
   * Builds the typeahead, such as `createTypeahead`. Typed letters move the highlight when set,
   * and do nothing when unset.
   */
  typeahead?: () => Typeahead
  /** Whether Space picks the highlighted item. True unless set. */
  spaceSelects?: () => boolean
  /** Whether Ctrl+A selects every enabled item in multiple mode. True unless set. */
  selectAll?: () => boolean
  /** Whether the list takes keys and clicks. False unless set. */
  disabled?: () => boolean
  /** What the view keeps in place as rows change. `"top"` unless set. */
  anchor?: () => ScrollAnchor
  /** Whether the wheel moves the highlight instead of the view. False unless set. */
  wheelAsArrows?: () => boolean
  /** An item press to run before selection, such as a component's `press`. True when it took it. */
  onItemPress?: (value: string, key: Key | null) => boolean
  /** Enter to run before selection, such as a submit. True when it took the key. */
  onEnter?: (current: string, key: Key) => boolean
  /** What a plain click does in multiple mode. `"replace"` unless set. */
  multipleClick?: () => "replace" | "toggle"
}

/**
 * The list engine shared by list-like components: a collection, a highlight, navigation and
 * scrolling, and the selection and typeahead it composes when the caller gives them. It reads
 * keys and pointer reports, changes the caller's state, and draws nothing.
 * @experimental
 */
function createList<Item extends CollectionItem = CollectionItem>(
  options: ListBehaviorOptions<Item>,
) {
  const { collection } = options
  const navigation = createListNavigation({
    orientation: options.orientation ?? (() => "vertical"),
    loop: options.loop ?? (() => false),
  })
  const typeahead = options.typeahead?.() ?? null
  let offset = 0
  const scroll = createScroll({
    total: () => collection.rows().length,
    offset: {
      get: () => offset,
      set: (value) => {
        offset = value
        return true
      },
    },
    anchor: options.anchor,
    wheelAsArrows: options.wheelAsArrows,
  })
  const selection =
    options.selection?.({
      mode: () => options.selectionMode?.() ?? "single",
      values: () => collection.values(),
      selected: options.selected,
      has: options.hasSelected,
      set: options.setSelected,
      current: () => current(),
      selectable: (value) => !collection.isDisabled(value),
    }) ?? null
  let lastCurrent = ""
  let lastRows = -1
  let revealNext = false

  function disabled() {
    return options.disabled?.() === true
  }
  function mode() {
    return options.selectionMode?.() ?? "single"
  }
  /** The highlighted item, the selected one, or the first enabled item. */
  function current() {
    const at = options.highlighted.get()
    if (at && collection.has(at) && !collection.isDisabled(at)) {
      return at
    }
    const selected = options.selected()
    for (let index = 0; index < selected.length; index++) {
      const value = selected[index]
      if (collection.has(value) && !collection.isDisabled(value)) {
        return value
      }
    }
    return collection.firstEnabled()
  }
  function highlight(value: string, key: Key | null = null) {
    if (disabled() || !collection.has(value) || collection.isDisabled(value)) {
      return false
    }
    return options.highlighted.set(value, key ? "item-press" : "imperative", key)
  }
  function select(value: string, key: Key | null = null) {
    if (selection === null || disabled() || collection.isDisabled(value)) {
      return false
    }
    options.highlighted.set(value, "item-press", key)
    return selection.selectOnly(value, key)
  }
  function toggle(value: string, key: Key | null = null) {
    if (selection === null || disabled() || collection.isDisabled(value)) {
      return false
    }
    options.highlighted.set(value, "item-press", key)
    return selection.toggle(value, key)
  }
  function pick(value: string, key: Key | null = null) {
    if (selection === null || disabled() || collection.isDisabled(value)) {
      return false
    }
    if (mode() === "multiple" && key?.shift) {
      selection.extendTo(value, key)
      options.highlighted.set(value, "item-press", key)
      return true
    }
    options.highlighted.set(value, "item-press", key)
    if (mode() === "multiple" && key?.ctrl) {
      return selection.toggle(value, key)
    }
    if (mode() === "multiple" && (options.multipleClick?.() ?? "replace") === "toggle") {
      return selection.toggle(value, key)
    }
    return selection.selectOnly(value, key)
  }
  function automatic() {
    return (options.activation?.() ?? "manual") === "automatic"
  }
  function keys(key: Key) {
    if (disabled()) {
      return false
    }
    const values = collection.values()
    const at = current()
    if (
      selection !== null &&
      key.ctrl &&
      !key.alt &&
      !key.shift &&
      key.name === "char" &&
      key.text.toLowerCase() === "a" &&
      mode() === "multiple" &&
      options.selectAll?.() !== false
    ) {
      return selection.toggleAll(key)
    }
    const moved = navigation.move(values, at, key, (value) => collection.isDisabled(value))
    if (moved !== null) {
      if (selection !== null && key.shift && mode() === "multiple") {
        selection.extendTo(moved, key)
      }
      const highlighted = options.highlighted.set(moved, "list-navigation", key)
      revealNext = true
      if (selection !== null && highlighted && automatic() && mode() === "single") {
        options.setSelected([moved], "list-navigation", key)
      }
      return true
    }
    if (typeahead !== null) {
      const found = typeahead.find(
        values,
        (value) => collection.labelOf(value),
        at,
        key,
        (value) => collection.isDisabled(value),
      )
      if (found !== null) {
        const highlighted = options.highlighted.set(found, "list-navigation", key)
        revealNext = true
        if (selection !== null && highlighted && automatic() && mode() === "single") {
          options.setSelected([found], "list-navigation", key)
        }
        return true
      }
    }
    const space =
      options.spaceSelects?.() !== false &&
      key.name === "char" &&
      key.text === " " &&
      !key.alt &&
      (!key.ctrl || mode() === "multiple")
    const picks = key.name === "enter" || space
    if (!picks || !key.alone || !at) {
      return false
    }
    if (key.name === "enter" && options.onEnter?.(at, key) === true) {
      return true
    }
    if (options.onItemPress?.(at, key) === true) {
      return true
    }
    if (selection === null) {
      return false
    }
    if (mode() === "multiple") {
      toggle(at, key)
    } else {
      select(at, key)
    }
    return true
  }
  function wheel(key: Key, viewportRows: number, fallbackStep: number) {
    if (disabled()) {
      return false
    }
    if (options.wheelAsArrows?.() === true) {
      const arrow = wheelKey(key)
      return arrow === null ? false : keys(arrow)
    }
    return scroll.wheel(key, fallbackStep)
  }
  /** Settles the view for `viewportRows` and returns the first row in view. */
  function settle(viewportRows: number) {
    const at = current()
    if (revealNext || at !== lastCurrent || viewportRows !== lastRows) {
      scroll.reveal(collection.rowIndexOf(at))
      revealNext = false
      lastCurrent = at
      lastRows = viewportRows
    }
    return scroll.settle(viewportRows)
  }
  return {
    collection,
    selection,
    scroll,
    current,
    highlight,
    select,
    toggle,
    pick,
    keys,
    wheel,
    settle,
  }
}

export { createList, type ListBehaviorOptions }
