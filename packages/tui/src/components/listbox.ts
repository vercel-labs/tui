import { text } from "../app/frame.ts"
import { mergeStyles } from "../app/theme.ts"
import type { StyleInput } from "../cells/style.ts"
import { createListNavigation } from "../behaviors/list-navigation.ts"
import { scrollIntoView } from "../behaviors/scroll.ts"
import { createSelection, type SelectionMode } from "../behaviors/selection.ts"
import { createTypeahead } from "../behaviors/typeahead.ts"
import {
  type ChangeDetails,
  controllable,
  definePrimitive,
  type PrimitiveContext,
  type RootProps,
} from "../primitive/primitive.ts"
import type { Key } from "../terminal/keys.ts"
import { truncate, widthOf } from "../text/text.ts"

const NONE: StyleInput = {}

/** @experimental */
interface ListboxItem {
  value: string
  /** What's drawn, and what typeahead matches; the value when empty. */
  label: string
}

/** @experimental */
interface ListboxProps extends RootProps {
  /** The items, drawn by `Content` when it's given no body. */
  items?: readonly ListboxItem[]
  /** The chosen item's value, controlled. */
  value?: string
  defaultValue?: string
  /** Reasons: `item-press` or `imperative`. */
  onValueChange?: (value: string, details: ChangeDetails) => void
  /** The item the keys are on, controlled. */
  highlighted?: string
  defaultHighlighted?: string
  /** Reasons: `list-navigation`, `item-press` or `imperative`. */
  onHighlight?: (value: string, details: ChangeDetails) => void
  /** Whether moving past either end goes around. True unless set. */
  loop?: boolean
  /**
   * Whether the selection follows the highlight. `"automatic"` picks as the keys move;
   * `"manual"` waits for Enter or Space. `"manual"` unless set.
   */
  activation?: "automatic" | "manual"
  /** Whether it picks one item or many. `"single"` unless set. */
  selectionMode?: SelectionMode
  /** The chosen items' values, in the items' order, controlled. Used when `selectionMode` is `"multiple"`. */
  selectedValues?: readonly string[]
  defaultSelectedValues?: readonly string[]
  /** Reasons: `item-press`, `list-navigation` or `imperative`. */
  onSelectedValuesChange?: (values: readonly string[], details: ChangeDetails) => void
  /** Whether it takes keys and clicks. A disabled list draws muted and Tab skips it. */
  disabled?: boolean
}

const NO_ITEMS: readonly ListboxItem[] = []
const NO_VALUES: readonly string[] = []

/**
 * A list to pick one item from, or several with `selectionMode: "multiple"`, always visible.
 * Up and Down, Home and End, the page keys and typeahead move the highlight; Enter or Space
 * picks it, or toggles it in multiple mode. `Content` draws `items` and scrolls to the
 * highlight; give it a body to draw `Item`s of your own.
 * @experimental
 */
const Listbox = definePrimitive({
  name: "listbox",
  state: (context: PrimitiveContext<ListboxProps>) => ({
    value: controllable(
      context,
      "value",
      (props) => props.value,
      context.props().defaultValue ?? "",
      (props, value, details) => props.onValueChange?.(value, details),
    ),
    selectedValues: controllable(
      context,
      "selectedValues",
      (props) => props.selectedValues,
      context.props().defaultSelectedValues ?? NO_VALUES,
      (props, values, details) => props.onSelectedValuesChange?.(values, details),
    ),
    highlighted: controllable(
      context,
      "highlighted",
      (props) => props.highlighted,
      context.props().defaultHighlighted ??
        context.props().defaultValue ??
        context.props().defaultSelectedValues?.[0] ??
        "",
      (props, value, details) => props.onHighlight?.(value, details),
    ),
    /** The first row in view. */
    offset: 0,
  }),
  api: (context, state) => {
    const navigation = createListNavigation({ loop: context.props().loop ?? true })
    const automatic = () => context.props().activation === "automatic"
    const typeahead = createTypeahead()
    function items() {
      return context.props().items ?? NO_ITEMS
    }
    function values() {
      const given = context.props().items
      return given ? given.map((item) => item.value) : context.items()
    }
    function labelOf(value: string) {
      const item = items().find((candidate) => candidate.value === value)
      return item ? item.label || item.value : context.labelOf(value)
    }
    function selectionMode() {
      return context.props().selectionMode ?? "single"
    }
    /** The selected values: the `value` prop's or stored one, or every checked item in multiple mode. */
    function selectedValues() {
      const given = context.props().selectedValues
      if (given !== undefined) {
        return selectionMode() === "single" ? given.slice(given.length - 1) : given
      }
      if (selectionMode() === "multiple") {
        return state.selectedValues.get()
      }
      const value = state.value.get()
      return value ? [value] : NO_VALUES
    }
    function setSelectedValues(next: readonly string[], reason: string, key: Key | null) {
      if (selectionMode() === "multiple") {
        return state.selectedValues.set(next, reason, key)
      }
      const single = next.length ? next[next.length - 1] : ""
      if (context.props().selectedValues !== undefined) {
        return state.selectedValues.set(single ? [single] : NO_VALUES, reason, key)
      }
      return state.value.set(single, reason, key)
    }
    /** Whether an item is selected, without building the list. */
    function isSelected(value: string) {
      const given = context.props().selectedValues
      if (given !== undefined) {
        return selectionMode() === "single"
          ? given[given.length - 1] === value
          : given.includes(value)
      }
      if (selectionMode() === "multiple") {
        return state.selectedValues.get().includes(value)
      }
      return state.value.get() === value
    }
    /** The highlighted item, or the first when none is. */
    function current() {
      return state.highlighted.get() || values()[0] || ""
    }
    const selection = createSelection({
      mode: selectionMode,
      values,
      selected: selectedValues,
      has: isSelected,
      set: setSelectedValues,
      current,
    })
    function select(value: string, key: Key | null) {
      state.highlighted.set(value, "item-press", key)
      return selection.selectOnly(value, key)
    }
    function toggle(value: string, key: Key | null) {
      state.highlighted.set(value, "item-press", key)
      return selection.toggle(value, key)
    }
    /** Picks an item as a click or Enter does, with its modifiers. */
    function pick(value: string, key: Key | null) {
      if (context.props().disabled === true) {
        return false
      }
      const extending = selectionMode() === "multiple" && key?.shift === true
      if (!extending) {
        state.highlighted.set(value, "item-press", key)
      }
      const changed = selection.pick(value, key)
      if (extending) {
        state.highlighted.set(value, "item-press", key)
      }
      return changed
    }
    /** Moves the highlight, and picks the item too when selection follows it. */
    function moveTo(value: string, key: Key) {
      if (!state.highlighted.set(value, "list-navigation", key)) {
        return
      }
      if (automatic() && selectionMode() === "single") {
        setSelectedValues([value], "list-navigation", key)
      }
    }
    function navigate(key: Key) {
      if (context.props().disabled === true) {
        return false
      }
      const all = values()
      const at = current()
      const moved = navigation.move(all, at, key)
      if (moved !== null) {
        if (key.shift && selectionMode() === "multiple") {
          selection.extendTo(moved, key)
        }
        moveTo(moved, key)
        return true
      }
      const found = typeahead.find(all, labelOf, at, key)
      if (found !== null) {
        moveTo(found, key)
        return true
      }
      const space =
        key.name === "char" &&
        key.text === " " &&
        !key.alt &&
        (!key.ctrl || selectionMode() === "multiple")
      const picks = key.name === "enter" || space
      if (picks && key.alone && at) {
        if (selectionMode() === "multiple") {
          toggle(at, key)
        } else if (!context.press(at, key)) {
          select(at, key)
        }
        return true
      }
      return false
    }
    return {
      items,
      /** The values of its items: the `items` prop's, or the ones drawn last. */
      values,
      current,
      selectionMode,
      /** The selected values: `[value]` in single mode, `selectedValues` in multiple mode. */
      selectedValues,
      /** Whether an item is selected. */
      isSelected,
      /** Moves the highlight to an item. */
      highlight: (value: string) => state.highlighted.set(value, "imperative", null),
      /** Picks an item, dropping the rest of the selection. */
      select,
      /** Toggles an item in multiple mode; in single mode it picks or clears it. */
      toggle,
      /** Picks an item as a click or Enter does, with its modifiers. */
      pick,
      /** What a key does in the list, as `Content` does with it. True when it did something. */
      navigate,
    }
  },
  agent: (root) => ({
    state: {
      value: root.api.selectedValues()[0] ?? "",
      highlighted: root.api.current(),
      selectedValues: root.api.selectedValues(),
      selectionMode: root.api.selectionMode(),
      disabled: root.props.disabled === true,
    },
    items:
      root.props.items ??
      root.core.last.map((value) => ({ value, label: root.core.labels.get(value) ?? value })),
    actions: {
      select: (args) => {
        const value = args[0] ?? ""
        if (root.props.disabled === true) {
          return "it is disabled"
        }
        if (!root.api.values().includes(value)) {
          return `no item "${value}"`
        }
        root.api.select(value, null)
        return ""
      },
      toggle: (args) => {
        const value = args[0] ?? ""
        if (root.props.disabled === true) {
          return "it is disabled"
        }
        if (!root.api.values().includes(value)) {
          return `no item "${value}"`
        }
        root.api.toggle(value, null)
        return ""
      },
      highlight: (args) => {
        const value = args[0] ?? ""
        if (!root.api.values().includes(value)) {
          return `no item "${value}"`
        }
        root.api.highlight(value)
        return ""
      },
    },
  }),
  slots: (slot, Root) => {
    const Item = slot("item", {
      style: (item) => {
        const theme = item.frame.theme
        const selected = item.api.isSelected(item.value) ? theme.selected : NONE
        if (item.props.disabled === true) {
          return mergeStyles(selected, theme.muted)
        }
        return item.api.current() === item.value && item.focusWithin
          ? mergeStyles(selected, theme.highlight)
          : selected
      },
      press: (item, key) => {
        item.api.pick(item.value, key)
      },
      draw: (item) => {
        const { x, y, columns } = item.rect
        const line = truncate(item.label, Math.max(0, columns - 2))
        const padding = " ".repeat(Math.max(0, columns - 1 - widthOf(line)))
        text(item.frame, x, y, ` ${line}${padding}`, item.style, item.rect)
      },
    })
    function drawContent(content: Parameters<typeof Item>[0]) {
      const items = content.api.items()
      const at = content.api.current()
      const index = Math.max(
        0,
        items.findIndex((item) => item.value === at),
      )
      const { x, y, columns, rows } = content.rect
      const offset = scrollIntoView(content.state.offset, index, rows, items.length)
      content.state.offset = offset
      for (let row = 0; row < rows && offset + row < items.length; row++) {
        Item(content, { x, y: y + row, columns, rows: 1 }, null, items[offset + row])
      }
    }
    const Content = slot("content", {
      focusable: true,
      keys: (key, content) => content.api.navigate(key),
      draw: drawContent,
    })
    const DisabledContent = slot("content", {
      draw: drawContent,
    })
    const content = ((parent, rect, body, item) =>
      parent.props.disabled === true
        ? DisabledContent(parent, rect, body, item)
        : Content(parent, rect, body, item)) as typeof Content
    return { Root, Content: content, Item }
  },
})

export { Listbox, type ListboxItem, type ListboxProps }
