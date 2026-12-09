import { text } from "../app/frame.ts"
import { instanceStyle } from "../app/theme.ts"
import { scrollIntoView } from "../behaviors/scroll.ts"
import { createTextEditing } from "../behaviors/text-editing.ts"
import {
  type ChangeDetails,
  controllable,
  definePrimitive,
  type PrimitiveContext,
  type RootProps,
} from "../primitive/primitive.ts"
import type { Key } from "../terminal/keys.ts"
import { clusterAt, clusterEnd, clusterWidth, widthOf } from "../text/text.ts"

/** @experimental */
interface InputProps extends RootProps {
  /** The text, controlled. */
  value?: string
  defaultValue?: string
  /** Reasons: `typing`, `paste`, `deletion` or `imperative`. */
  onValueChange?: (value: string, details: ChangeDetails) => void
  /** Drawn dimmed while the input is empty. */
  placeholder?: string
  /** Enter, typed on its own; `key` is null when an agent or the program submits. */
  onSubmit?: (value: string, key: Key | null) => void
  /** Whether it takes no keys and Tab skips it. Its text is drawn dimmed. */
  disabled?: boolean
  /** Whether it takes no keys and Tab skips it. Its text is drawn as usual. */
  readOnly?: boolean
  /** Why it's invalid, drawn by `Message`. The text is drawn in the theme's `destructive` style. */
  error?: string
  /** Drawn by `Message` under the field while it has no error. */
  description?: string
  /** Whether an empty value is invalid in a `Form`. */
  required?: boolean
  /** The most characters it takes. Later ones are dropped. */
  maxLength?: number
  /** Keys it doesn't take itself, after editing. True when it took one. */
  onKey?: (key: Key) => boolean
}

/** The part of `value` from column `start`, as many columns as fit in `columns`. */
function visible(value: string, start: number, columns: number) {
  let column = 0
  let index = 0
  let from = -1
  let to = value.length
  while (index < value.length) {
    const packed = clusterAt(value, index)
    const width = clusterWidth(packed)
    if (from < 0 && column >= start) {
      from = index
    }
    if (from >= 0 && column + width > start + columns) {
      to = index
      break
    }
    column += width
    index = clusterEnd(packed)
  }
  return from < 0 ? "" : value.slice(from, to)
}

/** The column where the first character at or after `column` starts, so none is cut in half. */
function startAtOrAfter(value: string, column: number) {
  let at = 0
  let index = 0
  while (index < value.length && at < column) {
    const packed = clusterAt(value, index)
    at += clusterWidth(packed)
    index = clusterEnd(packed)
  }
  return Math.max(at, column)
}

function createInput() {
  return definePrimitive({
    name: "input",
    raised: true,
    state: (context: PrimitiveContext<InputProps>) => {
      const initial = context.props().value ?? context.props().defaultValue ?? ""
      return {
        value: controllable(
          context,
          "value",
          (props) => props.value,
          context.props().defaultValue ?? "",
          (props, value, details) => props.onValueChange?.(value, details),
        ),
        /** Where the cursor is: a UTF-16 index into the value. */
        cursor: initial.length,
        /** The first column in view. */
        offset: 0,
      }
    },
    api: (context, state) => {
      const editing = createTextEditing()
      function locked() {
        const props = context.props()
        return props.disabled === true || props.readOnly === true
      }
      function limited(value: string) {
        const max = context.props().maxLength
        return max === undefined ? value : value.slice(0, max)
      }
      function edit(key: Key) {
        if (locked()) {
          return false
        }
        const value = state.value.get()
        if (key.name === "enter" && !key.ctrl && !key.alt && !key.shift) {
          const submit = context.props().onSubmit
          if (!submit || !key.alone) {
            return false
          }
          submit(value, key)
          return true
        }
        const next = editing.edit({ value, cursor: state.cursor }, key)
        if (next === null) {
          return false
        }
        const max = context.props().maxLength
        let edited = next
        if (max !== undefined && next.value.length > max && next.value.length > value.length) {
          // Only the inserted text gives way: existing text is never dropped.
          const added = next.value.length - value.length
          const room = max - value.length
          const start = next.cursor - added
          if (room <= 0 || start < 0) {
            return true
          }
          const keep = Math.min(added, room)
          edited = {
            ...next,
            value:
              next.value.slice(0, start) +
              next.value.slice(start, start + keep) +
              next.value.slice(start + added),
            cursor: start + keep,
          }
        }
        if (edited.value === value || state.value.set(edited.value, edited.reason, key)) {
          state.cursor = edited.cursor
          context.redraw()
        }
        return true
      }
      return {
        /** Replaces the text and puts the cursor at its end. */
        setValue: (value: string) => {
          if (locked()) {
            return
          }
          const next = limited(value)
          if (state.value.set(next, "imperative", null)) {
            state.cursor = next.length
          }
        },
        /** Empties the text. False when it was already empty or the change was canceled. */
        clear: () => {
          if (locked() || state.value.get() === "") {
            return false
          }
          if (state.value.set("", "clear-press", null)) {
            state.cursor = 0
            return true
          }
          return false
        },
        /** Calls `onSubmit` with the text, as Enter does. False when there's no `onSubmit`. */
        submit: () => {
          const submit = context.props().onSubmit
          if (!submit) {
            return false
          }
          submit(state.value.get(), null)
          return true
        },
        /** What a key does to the text, as `Field` does with it. True when it did something. */
        edit,
      }
    },
    agent: (root) => ({
      state: { value: root.state.value.get(), placeholder: root.props.placeholder ?? "" },
      items: [],
      actions: {
        setValue: (args) => {
          root.api.setValue(args[0] ?? "")
          return ""
        },
        submit: () => (root.api.submit() ? "" : "it has no onSubmit"),
      },
    }),
    slots: (slot, Root) => {
      const Field = slot("field", {
        fill: true,
        focusable: (field) => field.props.disabled !== true && field.props.readOnly !== true,
        keys: (key, field) => field.api.edit(key) || (field.props.onKey?.(key) ?? false),
        mouse: (key, field) => {
          const mouse = key.mouse
          if (
            mouse?.action !== "press" ||
            mouse.button !== "left" ||
            field.props.disabled ||
            field.props.readOnly
          ) {
            return false
          }
          // The cursor goes before the character clicked on, or after the text.
          const value = field.state.value.get()
          const target = field.state.offset + mouse.x - field.rect.x
          let column = 0
          let at = 0
          while (at < value.length) {
            const packed = clusterAt(value, at)
            const width = clusterWidth(packed)
            if (column + width > target) {
              break
            }
            column += width
            at = clusterEnd(packed)
          }
          field.state.cursor = at
          return true
        },
        draw: (field) => {
          const { x, y, columns } = field.rect
          const value = field.state.value.get()
          const cursor = Math.max(0, Math.min(value.length, field.state.cursor))
          field.state.cursor = cursor
          const placeholder = field.props.placeholder ?? ""
          if (!value && placeholder) {
            const muted = field.props.disabled === true ? field.theme.disabled : field.theme.muted
            text(
              field.frame,
              x,
              y,
              placeholder,
              field.props.style ? instanceStyle(muted, field.props.style) : muted,
              field.rect,
            )
          }
          const column = widthOf(value.slice(0, cursor))
          // One column past the text is where the cursor sits at its end. The view starts where a
          // character does: one cut in half would shift the text from the cursor and the mouse.
          const offset = startAtOrAfter(
            value,
            scrollIntoView(field.state.offset, column, columns, widthOf(value) + 1),
          )
          field.state.offset = offset
          const theme = field.theme
          const style =
            field.props.disabled === true
              ? instanceStyle(theme.disabled, field.props.style ?? {})
              : field.props.error
                ? theme.destructive
                : field.style
          text(field.frame, x, y, visible(value, offset, columns), style, field.rect)
          if (field.focused) {
            field.frame.cursor = { x: x + column - offset, y }
          }
        },
      })
      const Message = slot("message", {
        draw: (message) => {
          const { x, y } = message.rect
          const theme = message.frame.theme
          if (message.props.error) {
            text(message.frame, x, y, message.props.error, theme.destructive, message.rect)
          } else if (message.props.description) {
            text(message.frame, x, y, message.props.description, theme.muted, message.rect)
          }
        },
      })
      return { Root, Field, Message }
    },
  })
}

type InputComponent = ReturnType<typeof createInput>

let inputInstance: InputComponent | undefined

function inputComponent(): InputComponent {
  return (inputInstance ??= createInput())
}

/**
 * One line of text to type into. It edits the way a shell does, takes a paste whole, and scrolls
 * sideways to keep the cursor in view.
 * @experimental
 */
const Input: InputComponent = {
  Root(...args: Parameters<InputComponent["Root"]>) {
    return inputComponent().Root(...args)
  },
  Field(...args: Parameters<InputComponent["Field"]>) {
    return inputComponent().Field(...args)
  },
  Message(...args: Parameters<InputComponent["Message"]>) {
    return inputComponent().Message(...args)
  },
}

export { Input, type InputProps }
