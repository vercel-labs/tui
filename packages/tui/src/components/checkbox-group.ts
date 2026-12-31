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
    }),
    api: (context, state) => {
      const typeahead = createTypeaheadState()
      function items() {
        return context.props().items ?? NO_ITEMS
      }
      function checked(value: string) {
        return state.value.get().includes(value)
      }
      function submit(key: Key | null) {
        const done = context.props().onSubmit
        if (context.props().disabled === true || !done) {
          return false
        }
        done(state.value.get(), key)
        return true
      }
      const list = createList({
        source: createListSource(() => context.props().items ?? NO_ITEMS),
        highlighted: state.highlighted,
        selected: () => state.value.get(),
        hasSelected: checked,
        setSelected: (next, reason, key) => state.value.set(next, reason, key),
        selectionMode: () => "multiple",
        // A click checks or unchecks that item and leaves the rest as they are.
        multipleClick: () => "toggle",
        selection: (options) => createSelection(options),
        typeahead: () => typeahead,
        typeaheadEnabled: () => context.props().typeahead !== false,
        loop: () => context.props().loop ?? true,
        spaceSelects: () => context.props().spaceSelects !== false,
        generation: () => context.generation(),
        disabled: () => context.props().disabled === true,
        // The keys start on the first item, whether or not one is checked.
        current: () => state.highlighted.get() || list.source.valueAt?.(0) || "",
        // Enter on its own submits what is checked, even with nothing to pick; Ctrl, Alt and
        // Shift with it are the app's shortcuts.
        onKey: (key) => {
          if (key.name !== "enter" || !key.alone || key.ctrl || key.alt || key.shift) {
            return false
          }
          return submit(key)
        },
      })
      return {
        items,
        list,
        /** The item the keys are on. */
        current: () => list.current(),
        /** Whether an item is checked. */
        checked,
        /** Checks or unchecks an item. */
        toggle: (value: string, key: Key | null) => list.toggle(value, key),
        /** Moves the highlight to an item. */
        highlight: (value: string) => list.highlight(value),
        /** Calls `onSubmit` with what's checked, as Enter does. False when there's no `onSubmit`. */
        submit: () => submit(null),
        /** What a key does in the list, as `Content` does with it. True when it did something. */
        navigate: (key: Key) => list.keys(key),
      }
    },
    agent: (root) => ({
      state: {
        value: root.state.value.get(),
        highlighted: root.api.list.current(),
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
          return item.api.list.current() === item.value && item.focusWithin
            ? focusStyle(chosen, theme.highlight)
            : chosen
        },
        press: (item, key) => {
          if (item.props.disabled === true) {
            return
          }
          item.api.list.pick(item.value, key)
        },
        draw: (item) => {
          const theme = item.theme
          const { x, y, columns } = item.rect
          const on = item.api.checked(item.value)
          const role =
            item.props.disabled === true ? theme.disabled : on ? theme.primary : theme.muted
          // The mark takes the focus highlight too, so off or muted text is never drawn dim on it.
          const markRole =
            item.api.list.current() === item.value && item.focusWithin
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
          content.api.list.pick(item.value, key)
          return true
        },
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
