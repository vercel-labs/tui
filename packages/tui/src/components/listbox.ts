import { text } from "../app/frame.ts"
import { mergeStyles, resting } from "../app/theme.ts"
import type { StyleInput } from "../cells/style.ts"
import { hintedIndex } from "../behaviors/list-navigation.ts"
import { createList, type ListSource } from "../behaviors/list.ts"
import { createSelection, type SelectionMode } from "../behaviors/selection.ts"
import type { ScrollAnchor } from "../behaviors/scroll.ts"
import type { ListKeysProps } from "../behaviors/list-keys.ts"
import { createTypeaheadState } from "../behaviors/typeahead.ts"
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
  /** Identifies the item; unique within the list. */
  value: string
  /** What's drawn, and what typeahead matches; the value when empty. */
  label: string
}

/** @experimental */
interface ListboxProps extends RootProps, ListKeysProps {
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
  /** Turns the wheel into Up and Down for this list, moving the highlight. False unless set. */
  wheelAsArrows?: boolean
  /**
   * What the view keeps in place as its items change: the first row, or its distance from the
   * last row. `"top"` unless set.
   */
  anchor?: ScrollAnchor
}

const NO_ITEMS: readonly ListboxItem[] = []
const NO_VALUES: readonly string[] = []

function createListbox() {
  return definePrimitive({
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
      /**
       * Where the highlight was found last: each read checks that the item there is still the
       * highlighted one.
       */
      highlightIndex: -1,
    }),
    api: (context, state) => {
      const typeahead = createTypeaheadState()
      function items() {
        return context.props().items ?? NO_ITEMS
      }
      function selectionMode() {
        return context.props().selectionMode ?? "single"
      }
      // The values in hand: the `items` prop's, or the ones a body drew last. Filled in place, so
      // a key over a long list allocates nothing.
      const valueList: string[] = []
      function countNow() {
        const given = context.props().items
        return given === undefined ? context.items().length : given.length
      }
      function valueAt(index: number) {
        const given = context.props().items
        return given === undefined ? (context.items()[index] ?? "") : (given[index]?.value ?? "")
      }
      function values() {
        const count = countNow()
        if (valueList.length !== count) {
          valueList.length = count
        }
        for (let index = 0; index < count; index++) {
          valueList[index] = valueAt(index)
        }
        return valueList
      }
      function labelAt(index: number) {
        const given = context.props().items
        if (given === undefined) {
          return context.labelOf(context.items()[index] ?? "")
        }
        const item = given[index]
        return item ? item.label || item.value : ""
      }
      /** Moves the highlight when the item is there, read the way the last draw found it. */
      function rowIndexOf(value: string) {
        const given = context.props().items
        const at =
          given === undefined
            ? context.items().indexOf(value)
            : hintedIndex(given, value, state.highlightIndex)
        if (given !== undefined) {
          state.highlightIndex = at
        }
        return at
      }
      const source: ListSource = {
        rowCount: countNow,
        values,
        has: (value) => rowIndexOf(value) >= 0,
        isDisabled: () => false,
        labelOf: (value) => {
          const at = rowIndexOf(value)
          return at < 0 ? value : labelAt(at)
        },
        labelAt,
        valueAt,
        rowDisabled: () => false,
        rowIndexOf,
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
      const list = createList({
        source,
        highlighted: state.highlighted,
        selected: selectedValues,
        hasSelected: isSelected,
        setSelected: setSelectedValues,
        selectionMode,
        activation: () => (context.props().activation === "automatic" ? "automatic" : "manual"),
        selection: (options) => createSelection(options),
        typeahead: () => typeahead,
        typeaheadEnabled: () => context.props().typeahead !== false,
        loop: () => context.props().loop ?? true,
        spaceSelects: () => context.props().spaceSelects !== false,
        wheelAsArrows: () => context.props().wheelAsArrows === true,
        anchor: () => context.props().anchor ?? "top",
        disabled: () => context.props().disabled === true,
        // The keys start on the first item, as a listbox does, whether or not one is chosen.
        current: () => state.highlighted.get() || valueAt(0),
        // Enter or Space picks the item the way a click does, unless the item took the key.
        onItemPress: (value, key) => selectionMode() === "single" && context.press(value, key),
        generation: () => context.generation(),
      })
      function select(value: string, key: Key | null) {
        const changed = list.select(value, key)
        list.reveal()
        return changed
      }
      function toggle(value: string, key: Key | null) {
        const changed = list.toggle(value, key)
        list.reveal()
        return changed
      }
      /** Picks an item as a click or Enter does, with its modifiers. */
      function pick(value: string, key: Key | null) {
        const changed = list.pick(value, key)
        list.reveal()
        return changed
      }
      return {
        items,
        list,
        /** The values of its items: the `items` prop's, or the ones drawn last. */
        values,
        /** The item the keys are on. */
        current: () => list.current(),
        selectionMode,
        /** The selected values: `[value]` in single mode, `selectedValues` in multiple mode. */
        selectedValues,
        /** Whether an item is selected. */
        isSelected,
        /** Moves the highlight to an item, and scrolls it into view. */
        highlight: (value: string) => {
          const changed = list.highlight(value)
          list.reveal()
          return changed
        },
        /** Picks an item, dropping the rest of the selection. */
        select,
        /** Toggles an item in multiple mode; in single mode it picks or clears it. */
        toggle,
        /** Picks an item as a click or Enter does, with its modifiers. */
        pick,
        /** What a key does in the list, as `Content` does with it. True when it did something. */
        navigate: (key: Key) => list.keys(key),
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
          const theme = item.theme
          const selected = item.api.isSelected(item.value) ? theme.selected : NONE
          if (item.props.disabled === true) {
            return mergeStyles(selected, theme.disabled)
          }
          if (item.api.current() !== item.value) {
            return selected
          }
          return item.focusWithin
            ? mergeStyles(selected, theme.highlight)
            : resting(item.frame, theme, selected, item.props.style)
        },
        press: (item, key) => {
          item.api.pick(item.value, key)
        },
        draw: (item) => {
          const { x, y, columns } = item.rect
          const pad = item.spacing.padding
          const check = item.api.isSelected(item.value) ? item.glyphs.check : ""
          const ambiguous = item.frame.cells.ambiguousWidth
          const mark = check ? widthOf(check, ambiguous) + 1 : 0
          const line = truncate(item.label, Math.max(0, columns - pad * 2 - mark), "…", ambiguous)
          const rest = " ".repeat(Math.max(0, columns - pad * 2 - mark - widthOf(line, ambiguous)))
          const end = check ? ` ${check}` : ""
          text(
            item.frame,
            x,
            y,
            " ".repeat(pad) + line + rest + end + " ".repeat(pad),
            item.style,
            item.rect,
          )
        },
      })
      const Content = slot("content", {
        focusable: true,
        keys: (key, content) => content.api.navigate(key),
        mouse: (key, content) => {
          const mouse = key.mouse
          if (
            mouse?.action !== "press" ||
            mouse.button !== "left" ||
            content.props.disabled === true ||
            content.drew.indexOf("item") >= 0
          ) {
            return false
          }
          // A body that draws no Items keeps the old click on a row by its position.
          const item = content.api.items()[content.api.list.offset() + mouse.y - content.rect.y]
          if (!item) {
            return false
          }
          content.api.pick(item.value, key)
          return true
        },
        wheel: (key, content) =>
          content.api.list.wheel(key, content.rect.rows, content.frame.wheelRows),
        draw: (content) => {
          const items = content.api.items()
          const { x, y, columns, rows } = content.rect
          const offset = content.api.list.settle(rows)
          for (let row = 0; row < rows && offset + row < items.length; row++) {
            Item(content, { x, y: y + row, columns, rows: 1 }, null, items[offset + row])
          }
        },
      })
      return { Root, Content, Item }
    },
  })
}

type ListboxComponent = ReturnType<typeof createListbox>

let listboxInstance: ListboxComponent | undefined

function listboxComponent(): ListboxComponent {
  return (listboxInstance ??= createListbox())
}

/**
 * A list to pick one item from, or several with `selectionMode: "multiple"`, always visible.
 * Up and Down, Home and End, the page keys and typeahead move the highlight; Enter or Space
 * picks it, or toggles it in multiple mode. `Content` draws `items` and scrolls to the
 * highlight; the wheel scrolls the view and leaves the highlight. Give it a body to draw
 * `Item`s of your own.
 * @experimental
 */
const Listbox: ListboxComponent = {
  Root(...args: Parameters<ListboxComponent["Root"]>) {
    return listboxComponent().Root(...args)
  },
  Content(...args: Parameters<ListboxComponent["Content"]>) {
    return listboxComponent().Content(...args)
  },
  Item(...args: Parameters<ListboxComponent["Item"]>) {
    return listboxComponent().Item(...args)
  },
}

export { Listbox, type ListboxItem, type ListboxProps }
