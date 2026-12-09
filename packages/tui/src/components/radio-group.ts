import { text } from "../app/frame.ts"
import { focusStyle, instanceStyle, mergeStyles } from "../app/theme.ts"
import { createListNavigation } from "../behaviors/list-navigation.ts"
import { scrollIntoView } from "../behaviors/scroll.ts"
import type { ListKeysProps } from "../behaviors/list-keys.ts"
import { createTypeahead } from "../behaviors/typeahead.ts"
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
      /** The first row in view. */
      offset: 0,
    }),
    api: (context, state) => {
      const navigation = createListNavigation({ loop: context.props().loop ?? true })
      const typeahead = createTypeahead()
      function items() {
        return context.props().items ?? NO_ITEMS
      }
      function values() {
        return items().map((item) => item.value)
      }
      function labelOf(value: string) {
        const item = items().find((candidate) => candidate.value === value)
        return item ? item.label || item.value : value
      }
      /** The highlighted item, or the chosen one when none is. */
      function current() {
        return state.highlighted.get() || state.value.get() || items()[0]?.value || ""
      }
      function choose(value: string, key: Key | null) {
        if (context.props().disabled === true) {
          return false
        }
        const reason = key ? "item-press" : "imperative"
        state.highlighted.set(value, reason, key)
        return state.value.set(value, reason, key)
      }
      /** Moves the highlight and chooses the item, as a radio group does. */
      function moveTo(value: string, key: Key) {
        if (!state.highlighted.set(value, "list-navigation", key)) {
          return
        }
        state.value.set(value, "list-navigation", key)
      }
      function sideways(key: Key) {
        if (key.ctrl || key.alt || (key.name !== "left" && key.name !== "right")) {
          return false
        }
        const all = values()
        if (!all.length) {
          return false
        }
        const at = Math.max(0, all.indexOf(current()))
        const step = key.name === "left" ? -1 : 1
        let index = at + step
        if (context.props().loop ?? true) {
          index = (index + all.length) % all.length
        } else {
          index = Math.max(0, Math.min(all.length - 1, index))
        }
        const next = all[index]
        if (next === undefined) {
          return false
        }
        moveTo(next, key)
        return true
      }
      function navigate(key: Key) {
        if (context.props().disabled === true) {
          return false
        }
        const all = values()
        const at = current()
        if (sideways(key)) {
          return true
        }
        const moved = navigation.move(all, at, key)
        if (moved !== null) {
          moveTo(moved, key)
          return true
        }
        if (context.props().typeahead !== false) {
          const found = typeahead.find(all, labelOf, at, key)
          if (found !== null) {
            moveTo(found, key)
            return true
          }
        }
        const plain = !key.ctrl && !key.alt && !key.shift
        const space =
          context.props().spaceSelects !== false && key.name === "char" && key.text === " " && plain
        if ((space || (key.name === "enter" && plain)) && key.alone && at) {
          choose(at, key)
          return true
        }
        return false
      }
      return {
        items,
        values,
        current,
        /** Chooses an item. */
        select: (value: string, key: Key | null = null) => choose(value, key),
        /** Moves the highlight to an item. */
        highlight: (value: string) => state.highlighted.set(value, "imperative", null),
        /** What a key does in the group, as `Content` does with it. True when it did something. */
        navigate,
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
          item.api.select(item.value, key)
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
            truncate(item.label, Math.max(0, x + columns - mark)),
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
          const item = part.api.items()[part.state.offset + mouse.y - part.rect.y]
          if (!item) {
            return false
          }
          part.api.select(item.value, key)
          return true
        },
        draw: (part) => drawRadioGroup(part),
      })
      const off = slot("content", { draw: (part) => drawRadioGroup(part) })
      type RadioGroupPart = Parameters<typeof live>[0]
      function drawRadioGroup(part: RadioGroupPart) {
        const items = part.api.items()
        const at = part.api.current()
        const index = Math.max(
          0,
          items.findIndex((item) => item.value === at),
        )
        const { x, y, columns, rows } = part.rect
        const offset = scrollIntoView(part.state.offset, index, rows, items.length)
        part.state.offset = offset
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
