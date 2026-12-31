import { text } from "../app/frame.ts"
import { focusStyle, instanceStyle, mergeStyles } from "../app/theme.ts"
import { createList, type ListSource } from "../behaviors/list.ts"
import type { ListKeysProps } from "../behaviors/list-keys.ts"
import { createTypeaheadState } from "../behaviors/typeahead.ts"
import type { StyleInput } from "../cells/style.ts"
import {
  type ChangeDetails,
  controllable,
  definePrimitive,
  type PrimitiveContext,
  type RootProps,
} from "../primitive/primitive.ts"
import type { Key } from "../terminal/keys.ts"
import { truncate, widthOf } from "../text/text.ts"
import { skippable } from "./control.ts"
import type { ListboxItem } from "./listbox.ts"

const NONE: StyleInput = {}
const NO_ITEMS: readonly ListboxItem[] = []
const NO_VALUES: readonly string[] = []

/** @experimental */
interface SelectProps extends RootProps, ListKeysProps {
  /** The choices, drawn by `Content` when it is given no body. */
  items?: readonly ListboxItem[]
  /** The chosen item's value, controlled. */
  value?: string
  defaultValue?: string
  /** Reasons: `item-press` or `imperative`. */
  onValueChange?: (value: string, details: ChangeDetails) => void
  /** Whether the list is open, controlled. */
  open?: boolean
  defaultOpen?: boolean
  /** Reasons: `item-press`, `escape-key` or `imperative`. */
  onOpenChange?: (open: boolean, details: ChangeDetails) => void
  /** The item the keys are on while the list is open, controlled. */
  highlighted?: string
  defaultHighlighted?: string
  /** Reasons: `list-navigation`, `item-press` or `imperative`. */
  onHighlight?: (value: string, details: ChangeDetails) => void
  /** Drawn dimmed when nothing is chosen. */
  placeholder?: string
  /** Whether moving past either end goes around. True unless set. */
  loop?: boolean
  /** Whether it takes keys and clicks. A disabled select draws with the `disabled` role and Tab skips it. */
  disabled?: boolean
}

function itemsOf(props: SelectProps) {
  return props.items ?? NO_ITEMS
}

/**
 * Where `value` sits among `items`, or -1. A hole in the array is no item, not an error, and it
 * allocates nothing, so the keys can read it.
 */
function positionOf(items: readonly ListboxItem[], value: string) {
  for (let index = 0; index < items.length; index++) {
    if (items[index]?.value === value) {
      return index
    }
  }
  return -1
}

function createSelect() {
  return definePrimitive({
    name: "select",
    raised: true,
    state: (context: PrimitiveContext<SelectProps>) => ({
      value: controllable(
        context,
        "value",
        (props) => props.value,
        context.props().defaultValue ?? "",
        (props, value, details) => props.onValueChange?.(value, details),
      ),
      open: controllable(
        context,
        "open",
        (props) => props.open,
        context.props().defaultOpen ?? false,
        (props, open, details) => props.onOpenChange?.(open, details),
      ),
      highlighted: controllable(
        context,
        "highlighted",
        (props) => props.highlighted,
        context.props().defaultHighlighted ?? context.props().defaultValue ?? "",
        (props, value, details) => props.onHighlight?.(value, details),
      ),
    }),
    api: (context, state) => {
      const typeahead = createTypeaheadState()
      function items() {
        return itemsOf(context.props())
      }
      // A hole in the items is no item: the keys move past it, and drawing one would put the chosen
      // mark on an empty row. Its label is empty, which no typed query matches.
      function entryAt(index: number) {
        return items()[index]
      }
      // Where the values a frame asks about sit, worked out once each: a frame asks for the chosen
      // value and the item the keys are on, not once per row. One frame's answers, dropped when
      // the frame or the items change, so an edit made in place is seen.
      let placesAt = -1
      const placeValues: string[] = []
      const placeIndexes: number[] = []
      function position(entry: string) {
        const generation = context.generation()
        if (generation !== placesAt) {
          placesAt = generation
          placeValues.length = 0
          placeIndexes.length = 0
        }
        for (let index = 0; index < placeValues.length; index++) {
          if (placeValues[index] === entry) {
            return placeIndexes[index] ?? -1
          }
        }
        const at = positionOf(items(), entry)
        if (placeValues.length < 8) {
          placeValues.push(entry)
          placeIndexes.push(at)
        }
        return at
      }
      // The values in hand, filled in place: a key over a long list allocates nothing.
      const valueList: string[] = []
      function values() {
        const list = items()
        if (valueList.length !== list.length) {
          valueList.length = list.length
        }
        for (let index = 0; index < list.length; index++) {
          valueList[index] = list[index]?.value ?? ""
        }
        return valueList
      }
      const source: ListSource = {
        rowCount: () => items().length,
        values,
        has: (entry) => position(entry) >= 0,
        isDisabled: () => false,
        labelOf: (label) => {
          const at = position(label)
          return at < 0 ? label : items()[at]?.label || label
        },
        rowIndexOf: (row) => position(row),
        valueAt: (index) => entryAt(index)?.value ?? "",
        labelAt: (index) => {
          const entry = entryAt(index)
          return entry ? entry.label || entry.value : ""
        },
        rowDisabled: (index) => !entryAt(index),
      }
      const list = createList({
        source,
        highlighted: state.highlighted,
        selected: () => {
          const chosen = state.value.get()
          return chosen ? [chosen] : NO_VALUES
        },
        hasSelected: (chosen) => state.value.get() === chosen,
        selectionMode: () => "single",
        typeahead: () => typeahead,
        typeaheadEnabled: () => context.props().typeahead !== false,
        loop: () => context.props().loop ?? true,
        spaceSelects: () => context.props().spaceSelects !== false,
        disabled: () => context.props().disabled === true,
        // Enter or Space on an item the list has, on its own: Escape closes before navigation.
        onKey: (key) =>
          key.name === "escape" && !key.ctrl && !key.alt ? closeList("escape-key", key) : false,
        onItemPress: (next, key) =>
          key !== null && (key.ctrl || key.alt || key.shift) ? false : select(next, key),
        generation: () => context.generation(),
      })
      function value() {
        const chosen = state.value.get()
        return positionOf(items(), chosen) >= 0 ? chosen : ""
      }
      /** The chosen value the frame drew, and the item its keys were on: one lookup a frame. */
      function drawnValue() {
        const chosen = state.value.get()
        return chosen && source.has(chosen) ? chosen : ""
      }
      function drawnCurrent() {
        return list.current()
      }
      function openList(key: Key | null = null) {
        if (context.props().disabled === true) {
          return false
        }
        return state.open.set(true, key ? "item-press" : "imperative", key)
      }
      function closeList(reason: string, key: Key | null = null) {
        return state.open.set(false, reason, key)
      }
      function select(next: string, key: Key | null = null) {
        if (context.props().disabled === true) {
          return false
        }
        const reason = key ? "item-press" : "imperative"
        state.highlighted.set(next, reason, key)
        state.value.set(next, reason, key)
        if (state.open.get()) {
          state.open.set(false, reason, key)
        }
        return true
      }
      function navigate(key: Key) {
        if (context.props().disabled === true) {
          return false
        }
        // A key reads the items as they are now, even one edited in place since the last draw.
        placesAt = -1
        const plain = !key.ctrl && !key.alt && !key.shift
        if (!state.open.get()) {
          const space =
            context.props().spaceSelects !== false && key.name === "char" && key.text === " "
          const opens = key.alone && plain && (key.name === "enter" || key.name === "down" || space)
          return opens ? openList(key) : false
        }
        return list.keys(key)
      }
      return {
        items,
        list,
        /** The chosen value, or "" when there is none. */
        value,
        /** The item the keys are on. */
        current: () => list.current(),
        /** The chosen value and the current item as the frame drew them, one lookup a frame. */
        drawnValue,
        drawnCurrent,
        /** Opens the list. */
        open: (key: Key | null = null) => openList(key),
        /** Closes the list. */
        close: (key: Key | null = null) => closeList(key ? "item-press" : "imperative", key),
        /** Chooses an item and closes the list. */
        select,
        /** Moves the highlight to an item. */
        highlight: (next: string) => state.highlighted.set(next, "imperative", null),
        /** What a key does to the select, as `Content` does with it. True when it did something. */
        navigate,
      }
    },
    agent: (root) => ({
      state: {
        value: root.api.value(),
        open: root.state.open.get(),
        highlighted: root.api.current(),
        disabled: root.props.disabled === true,
      },
      items: root.api.items(),
      actions: {
        open: () => {
          if (root.props.disabled === true) {
            return "it is disabled"
          }
          root.api.open()
          return ""
        },
        close: () => {
          root.api.close()
          return ""
        },
        select: (args) => {
          const value = args[0] ?? ""
          if (root.props.disabled === true) {
            return "it is disabled"
          }
          if (positionOf(root.api.items(), value) < 0) {
            return `no item "${value}"`
          }
          root.api.select(value)
          return ""
        },
        highlight: (args) => {
          const value = args[0] ?? ""
          if (positionOf(root.api.items(), value) < 0) {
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
          const chosen = item.api.drawnValue() === item.value ? theme.selected : NONE
          if (item.props.disabled === true) {
            return mergeStyles(chosen, theme.disabled)
          }
          return item.api.drawnCurrent() === item.value && item.focusWithin
            ? focusStyle(chosen, theme.highlight)
            : chosen
        },
        press: (item, key) => {
          if (item.props.disabled !== true) {
            item.api.select(item.value, key)
          }
        },
        draw: (item) => {
          const { selected } = item.glyphs
          const ambiguous = item.frame.cells.ambiguousWidth
          const mark =
            item.api.drawnValue() === item.value
              ? selected
              : " ".repeat(widthOf(selected, ambiguous))
          const { columns } = item.rect
          const row = truncate(
            mark + " ".repeat(item.spacing.gap) + item.label,
            columns,
            "…",
            ambiguous,
          )
          const line = item.raised
            ? row.padEnd(row.length + columns - widthOf(row, ambiguous))
            : row
          text(item.frame, item.rect.x, item.rect.y, line, item.style, item.rect)
        },
      })
      const live = slot("content", {
        focusable: true,
        keys: (key, part) => part.api.navigate(key),
        mouse: (key, part) => {
          const mouse = key.mouse
          if (mouse?.action !== "press" || mouse.button !== "left") {
            return false
          }
          if (mouse.y === part.rect.y) {
            if (part.state.open.get()) {
              part.api.close(key)
            } else {
              part.api.open(key)
            }
            return true
          }
          if (!part.state.open.get() || part.drew.indexOf("item") >= 0) {
            return false
          }
          // A body that draws no Items keeps the old click on a row by its position.
          const items = itemsOf(part.props)
          const item = items[part.api.list.offset() + mouse.y - part.rect.y - 1]
          if (!item) {
            return false
          }
          part.api.select(item.value, key)
          return true
        },
        draw: (part) => drawSelect(part),
      })
      const off = slot("content", { draw: (part) => drawSelect(part) })
      type SelectPart = Parameters<typeof live>[0]
      function drawSelect(part: SelectPart) {
        const theme = part.theme
        const disabled = part.props.disabled === true
        const items = itemsOf(part.props)
        const chosen = part.api.drawnValue()
        const open = !disabled && part.state.open.get()
        const shown = chosen
          ? (part.api.list.source.labelOf(chosen) ?? "")
          : (part.props.placeholder ?? "")
        const label = part.props.label ? `${part.props.label}: ` : ""
        const columns = Math.max(0, part.rect.columns)
        const arrow = open ? part.glyphs.selectOpen : part.glyphs.selectClosed
        const gap = " ".repeat(part.spacing.gap)
        const ambiguous = part.frame.cells.ambiguousWidth
        const room = Math.max(0, columns - part.spacing.gap - widthOf(arrow, ambiguous))
        const field = truncate(label + shown, room, "…", ambiguous) + gap + arrow
        // On a surface, the field is as wide as its rect.
        const line = part.raised
          ? field.padEnd(field.length + columns - widthOf(field, ambiguous))
          : field
        const base = disabled
          ? theme.disabled
          : part.focused
            ? focusStyle(chosen ? theme.selected : theme.muted, theme.highlight)
            : chosen
              ? theme.selected
              : theme.muted
        const style = part.props.style ? instanceStyle(base, part.props.style) : base
        text(part.frame, part.rect.x, part.rect.y, line, style, part.rect)
        if (!open) {
          return
        }
        const rows = Math.max(0, part.rect.rows - 1)
        const offset = part.api.list.settle(rows)
        for (let row = 0; row < rows && offset + row < items.length; row++) {
          const item = items[offset + row]
          if (!item) {
            continue
          }
          Item(part, { x: part.rect.x, y: part.rect.y + 1 + row, columns, rows: 1 }, null, item)
        }
      }
      return { Root, Content: skippable(live, off), Item }
    },
  })
}

type SelectComponent = ReturnType<typeof createSelect>

let selectInstance: SelectComponent | undefined

function selectComponent(): SelectComponent {
  return (selectInstance ??= createSelect())
}

/**
 * One item from a list, shown in a field that opens the list below it when it has the focus.
 * Enter or Space opens it, the arrows and typeahead move the highlight, and Enter or Space
 * chooses. Escape closes it.
 * @experimental
 */
const Select: SelectComponent = {
  Root(...args: Parameters<SelectComponent["Root"]>) {
    return selectComponent().Root(...args)
  },
  Content(...args: Parameters<SelectComponent["Content"]>) {
    return selectComponent().Content(...args)
  },
  Item(...args: Parameters<SelectComponent["Item"]>) {
    return selectComponent().Item(...args)
  },
}

export { Select, type SelectProps }
