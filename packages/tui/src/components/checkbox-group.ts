import { text } from "../app/frame.ts"
import { focusStyle, instanceStyle, mergeStyles } from "../app/theme.ts"
import { createNavigationState, navigationMoveIndex } from "../behaviors/list-navigation.ts"
import { scrollIntoView } from "../behaviors/scroll.ts"
import type { ListKeysProps } from "../behaviors/list-keys.ts"
import {
  createSelectionState,
  selectionToggle,
  type SelectionOptions,
} from "../behaviors/selection.ts"
import { createTypeaheadState, typeaheadFindIndex } from "../behaviors/typeahead.ts"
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
import type { ListboxItem } from "./listbox.ts"

const NONE: StyleInput = {}
const NO_ITEMS: readonly ListboxItem[] = []
const NO_VALUES: readonly string[] = []

/** @experimental */
interface CheckboxGroupProps extends RootProps, ListKeysProps {
  items?: readonly ListboxItem[]
  /** The checked items' values, in the items' order, controlled. */
  value?: readonly string[]
  defaultValue?: readonly string[]
  /** Reasons: `item-press` or `imperative`. */
  onValueChange?: (value: readonly string[], details: ChangeDetails) => void
  /** The item the keys are on, controlled. */
  highlighted?: string
  defaultHighlighted?: string
  /** Reasons: `list-navigation` or `imperative`. */
  onHighlight?: (value: string, details: ChangeDetails) => void
  /** Whether moving past either end goes around. True unless set. */
  loop?: boolean
  /** Enter, typed on its own; `key` is null when an agent or the program submits. Without it, Enter checks too. */
  onSubmit?: (values: readonly string[], key: Key | null) => void
}

function createCheckboxGroup() {
  return definePrimitive({
    name: "checkbox-group",
    state: (context: PrimitiveContext<CheckboxGroupProps>) => ({
      value: controllable(
        context,
        "value",
        (props) => props.value,
        context.props().defaultValue ?? NO_VALUES,
        (props, value, details) => props.onValueChange?.(value, details),
      ),
      highlighted: controllable(
        context,
        "highlighted",
        (props) => props.highlighted,
        context.props().defaultHighlighted ?? "",
        (props, value, details) => props.onHighlight?.(value, details),
      ),
      /** The first row in view. */
      offset: 0,
    }),
    api: (context, state) => {
      const navigation = createNavigationState({ loop: context.props().loop ?? true })
      const typeahead = createTypeaheadState()
      function items() {
        return context.props().items ?? NO_ITEMS
      }
      function values() {
        return items().map((item) => item.value)
      }
      /** An item's label, which typeahead matches, by its index in the items in hand. */
      function labelAt(index: number) {
        const item = items()[index]
        return item ? item.label || item.value : ""
      }
      function current() {
        return state.highlighted.get() || items()[0]?.value || ""
      }
      function checked(value: string) {
        return state.value.get().includes(value)
      }
      const selectionOptions: SelectionOptions = {
        mode: () => "multiple",
        values,
        selected: () => state.value.get(),
        has: checked,
        set: (next, reason, key) => state.value.set(next, reason, key),
        current,
      }
      const selection = createSelectionState()
      /** Checks an unchecked item and unchecks a checked one, keeping the items' order. */
      function toggle(value: string, key: Key | null) {
        if (context.props().disabled === true) {
          return false
        }
        return selectionToggle(selection, selectionOptions, value, key)
      }
      function submit(key: Key | null) {
        if (context.props().disabled === true) {
          return false
        }
        const done = context.props().onSubmit
        if (!done) {
          return false
        }
        done(state.value.get(), key)
        return true
      }
      function navigate(key: Key) {
        if (context.props().disabled === true) {
          return false
        }
        const all = items()
        const at = current()
        // Navigation reads the items themselves, so an edit anywhere in an array
        // changed in place is seen on the next key, however long the group is.
        const index = all.findIndex((item) => item.value === at)
        const moved = navigationMoveIndex(navigation, all.length, index, key)
        if (moved !== null) {
          const movedValue = all[moved]?.value
          if (movedValue !== undefined) {
            state.highlighted.set(movedValue, "list-navigation", key)
            return true
          }
        }
        const space =
          context.props().spaceSelects !== false &&
          key.name === "char" &&
          key.text === " " &&
          !key.ctrl &&
          !key.alt
        if (space && key.alone && at) {
          toggle(at, key)
          return true
        }
        if (key.name === "enter" && key.alone && !key.ctrl && !key.alt && !key.shift) {
          if (!submit(key) && at) {
            toggle(at, key)
          }
          return true
        }
        if (context.props().typeahead !== false) {
          const found = typeaheadFindIndex(typeahead, all.length, labelAt, index, key)
          const foundValue = found === null ? undefined : all[found]?.value
          if (foundValue !== undefined) {
            state.highlighted.set(foundValue, "list-navigation", key)
            return true
          }
        }
        return false
      }
      return {
        items,
        current,
        /** Whether an item is checked. */
        checked,
        /** Checks or unchecks an item. */
        toggle,
        /** Moves the highlight to an item. */
        highlight: (value: string) => state.highlighted.set(value, "imperative", null),
        /** Calls `onSubmit` with what's checked, as Enter does. False when there's no `onSubmit`. */
        submit: () => submit(null),
        /** What a key does in the list, as `Content` does with it. True when it did something. */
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
        toggle: (args) => {
          const value = args[0] ?? ""
          if (root.props.disabled === true) {
            return "it is disabled"
          }
          if (!root.api.items().some((item) => item.value === value)) {
            return `no item "${value}"`
          }
          root.api.toggle(value, null)
          return ""
        },
        submit: () => {
          if (root.props.disabled === true) {
            return "it is disabled"
          }
          return root.api.submit() ? "" : "it has no onSubmit"
        },
      },
    }),
    slots: (slot, Root) => {
      const Item = slot("item", {
        style: (item) => {
          const theme = item.theme
          const chosen = item.api.checked(item.value) ? theme.selected : NONE
          if (item.props.disabled === true) {
            return mergeStyles(chosen, theme.disabled)
          }
          return item.api.current() === item.value && item.focusWithin
            ? focusStyle(chosen, theme.highlight)
            : chosen
        },
        press: (item, key) => {
          if (item.props.disabled === true) {
            return
          }
          item.state.highlighted.set(item.value, key ? "item-press" : "imperative", key)
          item.api.toggle(item.value, key)
        },
        draw: (item) => {
          const theme = item.theme
          const { x, y, columns } = item.rect
          const on = item.api.checked(item.value)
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
            (on ? item.glyphs.checked : item.glyphs.unchecked) + " ".repeat(item.spacing.gap),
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
          content.state.highlighted.set(item.value, "item-press", key)
          content.api.toggle(item.value, key)
          return true
        },
        draw: (content) => {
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
        },
      })
      return { Root, Content, Item }
    },
  })
}

type CheckboxGroupComponent = ReturnType<typeof createCheckboxGroup>

let checkboxGroupInstance: CheckboxGroupComponent | undefined

function checkboxGroupComponent(): CheckboxGroupComponent {
  return (checkboxGroupInstance ??= createCheckboxGroup())
}

/**
 * A list to check any number of items in. The keys move as a `Listbox`'s do; Space checks or
 * unchecks the highlighted item, and Enter submits what's checked.
 * @experimental
 */
const CheckboxGroup: CheckboxGroupComponent = {
  Root(...args: Parameters<CheckboxGroupComponent["Root"]>) {
    return checkboxGroupComponent().Root(...args)
  },
  Content(...args: Parameters<CheckboxGroupComponent["Content"]>) {
    return checkboxGroupComponent().Content(...args)
  },
  Item(...args: Parameters<CheckboxGroupComponent["Item"]>) {
    return checkboxGroupComponent().Item(...args)
  },
}

export { CheckboxGroup, type CheckboxGroupProps }
