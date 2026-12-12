import { text } from "../app/frame.ts"
import { focusStyle, instanceStyle, mergeStyles } from "../app/theme.ts"
import { createNavigationState, navigationMoveIndex } from "../behaviors/list-navigation.ts"
import { scrollIntoView } from "../behaviors/scroll.ts"
import type { ListKeysProps } from "../behaviors/list-keys.ts"
import { createTypeaheadState, typeaheadFindIndex } from "../behaviors/typeahead.ts"
import type { StyleInput } from "../cells/style.ts"
import {
  type ChangeDetails,
  type Controllable,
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

interface SelectState {
  value: Controllable<string>
  open: Controllable<boolean>
  highlighted: Controllable<string>
  offset: number
  lookupGeneration: number
  lookupItems: readonly ListboxItem[]
  lookupLength: number
  lookups: Map<string, number>
}

function itemsOf(props: SelectProps) {
  return props.items ?? NO_ITEMS
}

// Each distinct value is looked up once per frame: Content asks for the chosen and current
// values, and every drawn row asks for both again. Like the tree's row cache, the lookups are
// what the last draw saw: an in-place edit is picked up after a redraw, not between frames.
function indexOfValue(
  state: SelectState,
  items: readonly ListboxItem[],
  value: string,
  generation: number,
) {
  if (
    generation !== state.lookupGeneration ||
    items !== state.lookupItems ||
    items.length !== state.lookupLength
  ) {
    state.lookupGeneration = generation
    state.lookupItems = items
    state.lookupLength = items.length
    state.lookups.clear()
  }
  const cached = state.lookups.get(value)
  if (cached !== undefined) {
    return cached
  }
  const index = items.findIndex((item) => item.value === value)
  state.lookups.set(value, index)
  return index
}

function currentOf(state: SelectState, props: SelectProps, generation: number) {
  const items = itemsOf(props)
  const highlighted = state.highlighted.get()
  if (indexOfValue(state, items, highlighted, generation) >= 0) {
    return highlighted
  }
  const chosen = state.value.get()
  if (indexOfValue(state, items, chosen, generation) >= 0) {
    return chosen
  }
  return items[0]?.value || ""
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
      /** The first row in view while the list is open. */
      offset: 0,
      lookupGeneration: -1,
      lookupItems: NO_ITEMS,
      lookupLength: -1,
      lookups: new Map(),
    }),
    api: (context, state) => {
      const navigation = createNavigationState({
        loop: () => context.props().loop ?? true,
      })
      const typeahead = createTypeaheadState()
      function items() {
        return itemsOf(context.props())
      }
      function current() {
        return currentOf(state, context.props(), context.generation())
      }
      function value() {
        const chosen = state.value.get()
        return indexOfValue(state, items(), chosen, context.generation()) >= 0 ? chosen : ""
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
        const plain = !key.ctrl && !key.alt && !key.shift
        if (!state.open.get()) {
          const space =
            context.props().spaceSelects !== false && key.name === "char" && key.text === " "
          const opens = key.alone && plain && (key.name === "enter" || key.name === "down" || space)
          return opens ? openList(key) : false
        }
        // Navigation and typeahead read the items themselves, so an edit anywhere
        // in an array changed in place is seen on the next key.
        const all = items()
        const highlightedValue = state.highlighted.get()
        const chosenValue = state.value.get()
        const at = all.some((item) => item.value === highlightedValue)
          ? highlightedValue
          : all.some((item) => item.value === chosenValue)
            ? chosenValue
            : all[0]?.value || ""
        const from = all.findIndex((item) => item.value === at)
        const index = navigationMoveIndex(navigation, all.length, from, key)
        const moved = index === null ? null : (all[index]?.value ?? null)
        if (moved !== null) {
          state.highlighted.set(moved, "list-navigation", key)
          return true
        }
        if (context.props().typeahead !== false) {
          const found = typeaheadFindIndex(
            typeahead,
            all.length,
            (position) => {
              const item = all[position]
              return item ? item.label || item.value : ""
            },
            from,
            key,
          )
          if (found !== null) {
            const next = all[found]?.value
            if (next !== undefined) {
              state.highlighted.set(next, "list-navigation", key)
              return true
            }
          }
        }
        if (key.name === "escape") {
          return closeList("escape-key", key)
        }
        const space =
          context.props().spaceSelects !== false && key.name === "char" && key.text === " "
        if ((key.name === "enter" || space) && key.alone && plain && at) {
          return select(at, key)
        }
        return false
      }
      return {
        items,
        /** The chosen value, or "" when there is none. */
        value,
        /** The item the keys are on. */
        current,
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
          if (!root.api.items().some((item) => item.value === value)) {
            return `no item "${value}"`
          }
          root.api.select(value)
          return ""
        },
        highlight: (args) => {
          const value = args[0] ?? ""
          if (!root.api.items().some((item) => item.value === value)) {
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
          const chosen = item.api.value() === item.value ? theme.selected : NONE
          if (item.props.disabled === true) {
            return mergeStyles(chosen, theme.disabled)
          }
          return item.api.current() === item.value && item.focusWithin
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
          const mark = item.api.value() === item.value ? selected : " ".repeat(widthOf(selected))
          const { columns } = item.rect
          const row = truncate(mark + " ".repeat(item.spacing.gap) + item.label, columns)
          const line = item.raised ? row.padEnd(row.length + columns - widthOf(row)) : row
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
          const item = items[part.state.offset + mouse.y - part.rect.y - 1]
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
        const chosenValue = part.state.value.get()
        const chosenIndex = indexOfValue(part.state, items, chosenValue, part.frame.generation)
        const chosen = chosenIndex >= 0 ? chosenValue : ""
        const open = !disabled && part.state.open.get()
        const shown = chosen ? items[chosenIndex]?.label || chosen : (part.props.placeholder ?? "")
        const label = part.props.label ? `${part.props.label}: ` : ""
        const columns = Math.max(0, part.rect.columns)
        const arrow = open ? part.glyphs.selectOpen : part.glyphs.selectClosed
        const gap = " ".repeat(part.spacing.gap)
        const room = Math.max(0, columns - part.spacing.gap - widthOf(arrow))
        const field = truncate(label + shown, room) + gap + arrow
        // On a surface, the field is as wide as its rect.
        const line = part.raised ? field.padEnd(field.length + columns - widthOf(field)) : field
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
        const at = currentOf(part.state, part.props, part.frame.generation)
        const index = Math.max(0, indexOfValue(part.state, items, at, part.frame.generation))
        const offset = scrollIntoView(part.state.offset, index, rows, items.length)
        part.state.offset = offset
        for (let row = 0; row < rows && offset + row < items.length; row++) {
          Item(
            part,
            { x: part.rect.x, y: part.rect.y + 1 + row, columns, rows: 1 },
            null,
            items[offset + row],
          )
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
