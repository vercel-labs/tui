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
  /** The frame the items below were read in, and the items themselves. */
  frame: number
  items: readonly ListboxItem[] | undefined
  /** Where each value sits in those items: read once a frame, not once a row. */
  places: Map<string, number>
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

/**
 * The value of the first item `items` holds, or "": a hole in the array is no item, and neither
 * is an entry that holds nothing.
 */
function firstOf(items: readonly ListboxItem[]) {
  for (let index = 0; index < items.length; index++) {
    const item = items[index]
    if (item) {
      return item.value
    }
  }
  return ""
}

// Where `value` sits in the frame's items, or -1: each value is looked for once a frame rather
// than once a row, and the answers are dropped when the frame or the items change.
function indexOf(state: SelectState, items: readonly ListboxItem[], value: string, frame: number) {
  if (state.frame !== frame || state.items !== items) {
    state.frame = frame
    state.items = items
    state.places.clear()
  }
  const known = state.places.get(value)
  if (known !== undefined) {
    return known
  }
  const at = positionOf(items, value)
  state.places.set(value, at)
  return at
}

function isValid(state: SelectState, items: readonly ListboxItem[], value: string, frame: number) {
  return indexOf(state, items, value, frame) >= 0
}

function labelOf(state: SelectState, items: readonly ListboxItem[], value: string, frame: number) {
  const at = indexOf(state, items, value, frame)
  const item = at < 0 ? undefined : items[at]
  return item ? item.label || item.value : ""
}

function currentOf(state: SelectState, props: SelectProps, frame: number) {
  const items = itemsOf(props)
  const highlighted = state.highlighted.get()
  if (isValid(state, items, highlighted, frame)) {
    return highlighted
  }
  const chosen = state.value.get()
  if (isValid(state, items, chosen, frame)) {
    return chosen
  }
  return firstOf(items)
}

/** The item the keys are on, read from the items as they are now: keys see an edit in place. */
function currentNow(state: SelectState, items: readonly ListboxItem[]) {
  const highlighted = state.highlighted.get()
  if (positionOf(items, highlighted) >= 0) {
    return highlighted
  }
  const chosen = state.value.get()
  if (positionOf(items, chosen) >= 0) {
    return chosen
  }
  return firstOf(items)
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
      frame: -1,
      items: undefined as readonly ListboxItem[] | undefined,
      places: new Map<string, number>(),
    }),
    api: (context, state) => {
      // The items one move of the keys is walking, for `isMissing`: held for the length of that
      // move, so the key path builds no closure and reads an entry the way `positionOf` does.
      let navigating: readonly ListboxItem[] = NO_ITEMS
      const isMissing = (position: number) => !navigating[position]
      const navigation = createNavigationState({
        loop: () => context.props().loop ?? true,
      })
      const typeahead = createTypeaheadState()
      function items() {
        return itemsOf(context.props())
      }
      function current() {
        return currentNow(state, items())
      }
      function value() {
        const chosen = state.value.get()
        return positionOf(items(), chosen) >= 0 ? chosen : ""
      }
      /** The chosen value the frame drew, and the item its keys were on: one lookup a frame. */
      function drawnValue() {
        const chosen = state.value.get()
        return isValid(state, items(), chosen, context.generation()) ? chosen : ""
      }
      function drawnCurrent() {
        return currentOf(state, context.props(), context.generation())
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
        // in an array changed in place is seen on the next key. A hole in the array is no item,
        // so the keys move past it rather than stop on it.
        const all = items()
        const at = current()
        const from = positionOf(all, at)
        navigating = all
        const index = navigationMoveIndex(navigation, all.length, from, key, isMissing)
        navigating = NO_ITEMS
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
          const mark =
            item.api.drawnValue() === item.value ? selected : " ".repeat(widthOf(selected))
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
        const frame = part.frame.generation
        const chosen = part.api.drawnValue()
        const open = !disabled && part.state.open.get()
        const shown = chosen
          ? labelOf(part.state, items, chosen, frame)
          : (part.props.placeholder ?? "")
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
        const at = part.api.drawnCurrent()
        const index = Math.max(0, indexOf(part.state, items, at, frame))
        const offset = scrollIntoView(part.state.offset, index, rows, items.length)
        part.state.offset = offset
        for (let row = 0; row < rows && offset + row < items.length; row++) {
          const item = items[offset + row]
          // A hole is no item: drawing one would put the chosen mark on an empty row.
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
