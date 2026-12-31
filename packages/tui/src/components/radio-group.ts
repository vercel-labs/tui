import { text } from "../app/frame.ts"
import { focusStyle, instanceStyle, mergeStyles } from "../app/theme.ts"
import { createList, createListSource } from "../behaviors/list.ts"
import type { ListKeysProps } from "../behaviors/list-keys.ts"
import { createSelection } from "../behaviors/selection.ts"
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
import { truncate } from "../text/text.ts"
import { skippable } from "./control.ts"
import type { ListboxItem } from "./listbox.ts"

const NONE: StyleInput = {}
const NO_ITEMS: readonly ListboxItem[] = []

/** @experimental */
interface RadioGroupProps extends RootProps, ListKeysProps {
  /** The choices, drawn by `Content` when it is given no body. */
  items?: readonly ListboxItem[]
  /** The chosen item's value, controlled. */
  value?: string
  defaultValue?: string
  /** Reasons: `list-navigation`, `item-press` or `imperative`. */
  onValueChange?: (value: string, details: ChangeDetails) => void
  /** The item the keys are on, controlled. */
  highlighted?: string
  defaultHighlighted?: string
  /** Reasons: `list-navigation`, `item-press` or `imperative`. */
  onHighlight?: (value: string, details: ChangeDetails) => void
  /** Whether moving past either end goes around. True unless set. */
  loop?: boolean
  /** Whether it takes keys and clicks. A disabled group draws with the `disabled` role and Tab skips it. */
  disabled?: boolean
}

function createRadioGroup() {
  return definePrimitive({
    name: "radio-group",
    state: (context: PrimitiveContext<RadioGroupProps>) => ({
      value: controllable(
        context,
        "value",
        (props) => props.value,
        context.props().defaultValue ?? "",
        (props, value, details) => props.onValueChange?.(value, details),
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
        return context.props().items ?? NO_ITEMS
      }
      // The chosen value as the list behaviors read a selection, filled in place: a draw that
      // asks for the row the keys are on allocates nothing.
      const chosen: string[] = []
      function selectedValues() {
        const value = state.value.get()
        if (value) {
          chosen.length = 1
          chosen[0] = value
        } else {
          chosen.length = 0
        }
        return chosen
      }
      const list = createList({
        source: createListSource(() => context.props().items ?? NO_ITEMS),
        highlighted: state.highlighted,
        selected: selectedValues,
        hasSelected: (value) => state.value.get() === value,
        setSelected: (next, reason, key) => {
          const value = next[0] ?? ""
          const was = state.value.get()
          return value === was ? false : state.value.set(value, reason, key)
        },
        selectionMode: () => "single",
        activation: () => "automatic",
        selection: (options) => createSelection(options),
        orientation: () => "both",
        typeahead: () => typeahead,
        typeaheadEnabled: () => context.props().typeahead !== false,
        loop: () => context.props().loop ?? true,
        spaceSelects: () => context.props().spaceSelects !== false,
        generation: () => context.generation(),
        disabled: () => context.props().disabled === true,
      })
      return {
        items,
        list,
        /** The values of its items, in drawing order. */
        values: () => list.source.values(),
        /** The item the keys are on: the highlighted one, the chosen one, or the first. */
        current: () => list.current(),
        /** Chooses an item. */
        select: (value: string, key: Key | null = null) => list.select(value, key),
        /** Moves the highlight to an item. */
        highlight: (value: string) => list.highlight(value),
        /** What a key does in the group, as `Content` does with it. True when it did something. */
        navigate: (key: Key) =>
          // Ctrl and an arrow move by a word or the app's own binding, not the group's highlight.
          key.ctrl && (key.name === "left" || key.name === "right") ? false : list.keys(key),
      }
    },
    agent: (root) => ({
      state: {
        value: root.state.value.get(),
        highlighted: root.api.current(),
        disabled: root.props.disabled === true,
      },
      items: root.api.items(),
      actions: {
        select: (args) => {
          const value = args[0] ?? ""
          if (root.props.disabled === true) {
            return "it is disabled"
          }
          if (!root.api.values().includes(value)) {
            return `no item "${value}"`
          }
          root.api.select(value)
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
          const chosen = item.state.value.get() === item.value ? theme.selected : NONE
          if (item.props.disabled === true) {
            return mergeStyles(chosen, theme.disabled)
          }
          return item.api.current() === item.value && item.focusWithin
            ? focusStyle(chosen, theme.highlight)
            : chosen
        },
        press: (item, key) => {
          item.api.list.pick(item.value, key)
        },
        draw: (item) => {
          const theme = item.theme
          const { x, y, columns } = item.rect
          const on = item.state.value.get() === item.value
          const role =
            item.props.disabled === true ? theme.disabled : on ? theme.primary : theme.muted
          // The mark takes the focus highlight too, so off or muted text is never drawn dim on it.
          const markRole =
            item.api.current() === item.value && item.focusWithin
              ? focusStyle(role, theme.highlight)
              : role
          const mark = text(
            item.frame,
            x,
            y,
            (on ? item.glyphs.radioOn : item.glyphs.radioOff) + " ".repeat(item.spacing.gap),
            item.props.style ? instanceStyle(markRole, item.props.style) : markRole,
            item.rect,
          )
          text(
            item.frame,
            mark,
            y,
            truncate(
              item.label,
              Math.max(0, x + columns - mark),
              "…",
              item.frame.cells.ambiguousWidth,
            ),
            item.style,
            item.rect,
          )
        },
      })
      const live = slot("content", {
        focusable: true,
        keys: (key, part) => part.api.navigate(key),
        mouse: (key, part) => {
          const mouse = key.mouse
          if (
            mouse?.action !== "press" ||
            mouse.button !== "left" ||
            part.props.disabled === true ||
            part.drew.indexOf("item") >= 0
          ) {
            return false
          }
          // A body that draws no Items keeps the old click on a row by its position.
          const item = part.api.items()[part.api.list.offset() + mouse.y - part.rect.y]
          if (!item) {
            return false
          }
          part.api.list.pick(item.value, key)
          return true
        },
        draw: (part) => drawRadioGroup(part),
      })
      const off = slot("content", { draw: (part) => drawRadioGroup(part) })
      type RadioGroupPart = Parameters<typeof live>[0]
      function drawRadioGroup(part: RadioGroupPart) {
        const items = part.api.items()
        const { x, y, columns, rows } = part.rect
        const offset = part.api.list.settle(rows)
        for (let row = 0; row < rows && offset + row < items.length; row++) {
          Item(part, { x, y: y + row, columns, rows: 1 }, null, items[offset + row])
        }
      }
      return { Root, Content: skippable(live, off), Item }
    },
  })
}

type RadioGroupComponent = ReturnType<typeof createRadioGroup>

let radioGroupInstance: RadioGroupComponent | undefined

function radioGroupComponent(): RadioGroupComponent {
  return (radioGroupInstance ??= createRadioGroup())
}

/**
 * One choice among several. Up and Down, Left and Right, Home and End, the page keys and
 * typeahead move the highlight and choose as they go; Space chooses the highlighted item.
 * @experimental
 */
const RadioGroup: RadioGroupComponent = {
  Root(...args: Parameters<RadioGroupComponent["Root"]>) {
    return radioGroupComponent().Root(...args)
  },
  Content(...args: Parameters<RadioGroupComponent["Content"]>) {
    return radioGroupComponent().Content(...args)
  },
  Item(...args: Parameters<RadioGroupComponent["Item"]>) {
    return radioGroupComponent().Item(...args)
  },
}

export { RadioGroup, type RadioGroupProps }
