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
import {
  clusterAt,
  clusterBoundary,
  clusterEnd,
  clusterWidth,
  insertPrefixEnd,
  prefixEnd,
  wholeLimit,
  widthOf,
} from "../text/text.ts"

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
      function limit() {
        const max = context.props().maxLength
        return max === undefined ? undefined : wholeLimit(max)
      }
      function limited(value: string) {
        const max = limit()
        return max === undefined ? value : value.slice(0, prefixEnd(value, max))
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
        const cursor = Math.max(0, Math.min(value.length, state.cursor))
        const next = editing.edit({ value, cursor }, key)
        if (next === null) {
          return false
        }
        const max = limit()
        let edited = next
        if (max !== undefined && next.value.length > max && next.value.length > value.length) {
          // Only the inserted text gives way: existing text is never dropped.
          const added = next.value.length - value.length
          const room = max - value.length
          const start = cursor
          if (room <= 0) {
            return true
          }
          const keep = insertPrefixEnd(next.value, start, start + room)
          const clamped =
            next.value.slice(0, start) +
            next.value.slice(start, start + keep) +
            next.value.slice(start + added)
          edited = {
            ...next,
            value: clamped,
            cursor: clusterBoundary(clamped, start + keep),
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
          // One column past the text is where the cursor sits at its end.
          const scrolled = scrollIntoView(field.state.offset, column, columns, widthOf(value) + 1)
          // A wide character can't be cut in half: the view starts where the next character
          // starts, so the text, the cursor and the mouse count columns from the same place.
          // The first walk finds that place; the second draws from it.
          let at = 0
          let shown = 0
          while (at < value.length && shown < scrolled) {
            const packed = clusterAt(value, at)
            shown += clusterWidth(packed)
            at = clusterEnd(packed)
          }
          const from = at
          const offset = Math.min(column, shown)
          const end = offset + columns
          let to = value.length
          while (at < value.length) {
            const packed = clusterAt(value, at)
            const width = clusterWidth(packed)
            if (shown + width > end) {
              to = at
              break
            }
            shown += width
            at = clusterEnd(packed)
          }
          field.state.offset = offset
          const theme = field.theme
          const style =
            field.props.disabled === true
              ? instanceStyle(theme.disabled, field.props.style ?? {})
              : field.props.error
                ? theme.destructive
                : field.style
          text(field.frame, x, y, value.slice(from, to), style, field.rect)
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
