import { text } from "../app/frame.ts"
import { mergeStyles, resting } from "../app/theme.ts"
import type { StyleInput } from "../cells/style.ts"
import {
  createNavigationState,
  hintedIndex,
  navigationMoveIndex,
} from "../behaviors/list-navigation.ts"
import {
  createSelectionState,
  selectionExtendTo,
  selectionPick,
  selectionSelectOnly,
  selectionToggle,
  type SelectionMode,
  type SelectionOptions,
} from "../behaviors/selection.ts"
import {
  anchoredOffset,
  type ScrollAnchor,
  scrollIntoView,
  wheelKey,
  wheelOffset,
  wheelSteps,
} from "../behaviors/scroll.ts"
import type { ListKeysProps } from "../behaviors/list-keys.ts"
import { createTypeaheadState, typeaheadFindIndex } from "../behaviors/typeahead.ts"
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
      /** The first row in view. */
      offset: 0,
      /** The number of items drawn last, to anchor the view as they change. */
      shownTotal: -1,
      /** The highlighted index drawn last: the view scrolls to it when it changes. */
      shown: -1,
      /** The height drawn last: a resize scrolls back to the highlight. */
      shownRows: -1,
      /** Whether the next draw scrolls the highlight into view, even when it didn't move. */
      reveal: false,
      /**
       * Where the highlight was found last: each read checks that the item there is still the
       * highlighted one.
       */
      highlightIndex: -1,
    }),
    api: (context, state) => {
      const navigation = createNavigationState({
        loop: () => context.props().loop ?? true,
      })
      const automatic = () => context.props().activation === "automatic"
      const typeahead = createTypeaheadState()
      function items() {
        return context.props().items ?? NO_ITEMS
      }
      function valuesNow() {
        const given = context.props().items
        return given ? given.map((item) => item.value) : context.items()
      }
      function values() {
        return valuesNow()
      }
      // The first value is asked for once per row while drawing; keep the frame's answer.
      let firstGeneration = -1
      let firstCached = ""
      function firstValue() {
        const generation = context.generation()
        if (generation !== firstGeneration) {
          firstGeneration = generation
          const given = context.props().items
          firstCached = given ? (given[0]?.value ?? "") : (context.items()[0] ?? "")
        }
        return firstCached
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
        return state.highlighted.get() || firstValue()
      }
      const selectionOptions: SelectionOptions = {
        mode: selectionMode,
        values: valuesNow,
        selected: selectedValues,
        has: isSelected,
        set: setSelectedValues,
        current,
      }
      const selection = createSelectionState()
      function select(value: string, key: Key | null) {
        state.reveal = true
        state.highlighted.set(value, "item-press", key)
        return selectionSelectOnly(selection, selectionOptions, value, key)
      }
      function toggle(value: string, key: Key | null) {
        state.reveal = true
        state.highlighted.set(value, "item-press", key)
        return selectionToggle(selection, selectionOptions, value, key)
      }
      /** Picks an item as a click or Enter does, with its modifiers. */
      function pick(value: string, key: Key | null) {
        if (context.props().disabled === true) {
          return false
        }
        state.reveal = true
        const extending = selectionMode() === "multiple" && key?.shift === true
        if (!extending) {
          state.highlighted.set(value, "item-press", key)
        }
        const changed = selectionPick(selection, selectionOptions, value, key)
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
        state.reveal = true
        if (automatic() && selectionMode() === "single") {
          setSelectedValues([value], "list-navigation", key)
        }
      }
      function navigate(key: Key) {
        if (context.props().disabled === true) {
          return false
        }
        // Navigation and typeahead read the items themselves, so an edit anywhere
        // in an array changed in place is seen on the next key, without a value list.
        const given = context.props().items
        const drawn = given ? NO_VALUES : context.items()
        const count = given ? given.length : drawn.length
        const at = current()
        const from = given ? hintedIndex(given, at, state.highlightIndex) : drawn.indexOf(at)
        const index = navigationMoveIndex(navigation, count, from, key)
        const moved = index === null ? null : ((given ? given[index]?.value : drawn[index]) ?? null)
        if (moved !== null && index !== null) {
          if (key.shift && selectionMode() === "multiple") {
            selectionExtendTo(selection, selectionOptions, moved, key)
          }
          moveTo(moved, key)
          if (current() === moved) {
            state.highlightIndex = index
          }
          return true
        }
        if (context.props().typeahead !== false) {
          const found = typeaheadFindIndex(
            typeahead,
            count,
            (position) => {
              if (given) {
                const item = given[position]
                return item ? item.label || item.value : ""
              }
              return context.labelOf(drawn[position] ?? "")
            },
            from,
            key,
          )
          if (found !== null) {
            const next = given ? given[found]?.value : drawn[found]
            if (next !== undefined) {
              moveTo(next, key)
              return true
            }
          }
        }
        const space =
          context.props().spaceSelects !== false &&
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
        /** Moves the highlight to an item, and scrolls it into view. */
        highlight: (value: string) => {
          state.reveal = true
          return state.highlighted.set(value, "imperative", null)
        },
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
          const mark = check ? widthOf(check) + 1 : 0
          const line = truncate(item.label, Math.max(0, columns - pad * 2 - mark))
          const rest = " ".repeat(Math.max(0, columns - pad * 2 - mark - widthOf(line)))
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
          const item = content.api.items()[content.state.offset + mouse.y - content.rect.y]
          if (!item) {
            return false
          }
          content.api.pick(item.value, key)
          return true
        },
        wheel: (key, content) => {
          if (content.props.wheelAsArrows) {
            const arrow = wheelKey(key)
            return arrow ? content.api.navigate(arrow) : false
          }
          const ticks = wheelSteps(key)
          if (ticks === 0 || content.rect.rows === 0) {
            return false
          }
          const items = content.api.items()
          const next = wheelOffset(
            content.state.offset,
            ticks,
            content.rect.rows,
            items.length,
            content.frame.wheelRows,
          )
          if (next === content.state.offset) {
            return false
          }
          content.state.offset = next
          return true
        },
        draw: (content) => {
          const items = content.api.items()
          const at = content.api.current()
          const found = hintedIndex(items, at, content.state.highlightIndex)
          content.state.highlightIndex = found
          const index = Math.max(0, found)
          const { x, y, columns, rows } = content.rect
          // Content changes keep the row the anchor names; the view still follows the highlight
          // when the highlight moves, not when the wheel moved the view away from it.
          let offset = anchoredOffset(
            content.state.offset,
            content.state.shownTotal,
            items.length,
            rows,
            content.props.anchor ?? "top",
          )
          content.state.shownTotal = items.length
          offset = Math.min(offset, Math.max(0, items.length - rows))
          if (
            content.state.reveal ||
            index !== content.state.shown ||
            rows !== content.state.shownRows
          ) {
            offset = scrollIntoView(offset, index, rows, items.length)
            content.state.reveal = false
            content.state.shown = index
            content.state.shownRows = rows
          }
          content.state.offset = offset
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
