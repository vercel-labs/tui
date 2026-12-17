import { text } from "../app/frame.ts"
import { instanceStyle } from "../app/theme.ts"
import { scrollIntoView } from "../behaviors/scroll.ts"
import {
  createMultilineEditing,
  textIndexAt,
  textRowOf,
  type TextEditReason,
  type TextRow,
  wrapTextRows,
} from "../behaviors/text-editing.ts"
import {
  type ChangeDetails,
  controllable,
  definePrimitive,
  type PrimitiveContext,
  type RootProps,
} from "../primitive/primitive.ts"
import type { Key } from "../terminal/keys.ts"
import { clusterBoundary, insertPrefixEnd, prefixEnd, wholeLimit, widthOf } from "../text/text.ts"

/** @experimental */
interface TextareaProps extends RootProps {
  /** The text, controlled. Lines are separated by `\n`. */
  value?: string
  defaultValue?: string
  /** Reasons: `typing`, `paste`, `deletion` or `imperative`. */
  onValueChange?: (value: string, details: ChangeDetails) => void
  /** Drawn dimmed while the textarea is empty. */
  placeholder?: string
  /**
   * Enter, typed on its own; `key` is null when an agent or the program submits. Without it,
   * Enter starts a new line.
   */
  onSubmit?: (value: string, key: Key | null) => void
  /**
   * Which keys submit: `"enter"`, with Shift+Enter for a new line, or `"mod+enter"`, with Enter
   * for a new line. `"enter"` unless set.
   */
  submitShortcut?: "enter" | "mod+enter"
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

/** The rows a value last laid out to, for a width, so one frame shares one layout. */
interface LayoutCache {
  value: string
  columns: number
  rows: TextRow[]
  /** Whether a value has been laid out: until then no pair of value and width matches. */
  valid: boolean
}

/** The rows `value` wraps to at `columns`, from the cache when it last laid out there. */
function cachedLayout(cache: LayoutCache, value: string, columns: number) {
  if (cache.valid && cache.columns === columns && cache.value === value) {
    return cache.rows
  }
  const rows = wrapTextRows(value, columns, cache.rows)
  cache.value = value
  cache.columns = columns
  cache.rows = rows
  cache.valid = true
  return rows
}

function createTextarea() {
  return definePrimitive({
    name: "textarea",
    raised: true,
    state: (context: PrimitiveContext<TextareaProps>) => {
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
        /** The first row in view. */
        offset: 0,
        /** How wide the text was last drawn, for Up and Down. */
        columns: 80,
        /** The column Up and Down keep to, or -1 until one of them is pressed. */
        goal: -1,
        /** The rows the value wrapped to last, for the width it wrapped at. */
        layout: { value: "", columns: 0, rows: [] as TextRow[], valid: false },
      }
    },
    api: (context, state) => {
      const editing = createMultilineEditing()

      function locked() {
        const props = context.props()
        return props.disabled === true || props.readOnly === true
      }

      function limit() {
        const max = context.props().maxLength
        return max === undefined ? undefined : wholeLimit(max)
      }

      function change(
        value: string,
        cursor: number,
        start: number,
        reason: TextEditReason,
        key: Key,
      ) {
        const before = state.value.get()
        const max = limit()
        let edited = value
        let at = Math.min(cursor, value.length)
        if (max !== undefined && value.length > max && value.length > before.length) {
          // Only the inserted text gives way: existing text is never dropped.
          const added = value.length - before.length
          const room = max - before.length
          if (room <= 0) {
            return true
          }
          const keep = insertPrefixEnd(value, start, start + room)
          edited =
            value.slice(0, start) + value.slice(start, start + keep) + value.slice(start + added)
          at = clusterBoundary(edited, start + keep)
        }
        if (edited === before || reason === "cursor" || state.value.set(edited, reason, key)) {
          state.cursor = at
          context.redraw()
        }
        return true
      }

      function edit(key: Key) {
        if (locked()) {
          return false
        }
        const value = state.value.get()
        const cursor = Math.max(0, Math.min(value.length, state.cursor))
        const plain = !key.ctrl && !key.alt && !key.shift
        const submit = context.props().onSubmit
        const shortcut = context.props().submitShortcut ?? "enter"
        const submits =
          shortcut === "mod+enter"
            ? key.name === "enter" && key.ctrl && !key.alt && !key.shift && key.alone
            : key.name === "enter" && plain && key.alone
        // Enter inside a burst of input, like a paste without bracketed paste, starts a line instead.
        if (submits && submit) {
          submit(value, key)
          return true
        }
        const next = editing.edit({ value, cursor, goal: state.goal }, state.columns, key)
        if (next === null) {
          return false
        }
        state.goal = next.goal
        return change(next.value, next.cursor, cursor, next.reason, key)
      }

      return {
        /** Replaces the text and puts the cursor at its end. */
        setValue: (value: string) => {
          if (locked()) {
            return
          }
          const max = limit()
          const next = max !== undefined ? value.slice(0, prefixEnd(value, max)) : value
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
        /** How many rows the text takes `columns` wide. */
        rows: (columns: number) => cachedLayout(state.layout, state.value.get(), columns).length,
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
          const value = field.state.value.get()
          const rows = cachedLayout(field.state.layout, value, Math.max(1, field.rect.columns))
          const row = rows[Math.min(rows.length - 1, field.state.offset + mouse.y - field.rect.y)]
          if (!row) {
            return false
          }
          field.state.cursor = textIndexAt(value, row, mouse.x - field.rect.x)
          field.state.goal = -1
          return true
        },
        draw: (field) => {
          const { x, y, columns } = field.rect
          const value = field.state.value.get()
          const cursor = Math.max(0, Math.min(value.length, field.state.cursor))
          field.state.cursor = cursor
          field.state.columns = Math.max(1, columns)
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
          const rows = cachedLayout(field.state.layout, value, columns)
          const at = textRowOf(rows, cursor)
          const offset = scrollIntoView(field.state.offset, at, field.rect.rows, rows.length)
          field.state.offset = offset
          const theme = field.theme
          const style =
            field.props.disabled === true
              ? instanceStyle(theme.disabled, field.props.style ?? {})
              : field.props.error
                ? theme.destructive
                : field.style
          for (let row = 0; row < field.rect.rows && offset + row < rows.length; row++) {
            const { start, end } = rows[offset + row]
            text(field.frame, x, y + row, value.slice(start, end), style, field.rect)
          }
          if (field.focused && at >= offset && at < offset + field.rect.rows) {
            const column = Math.min(
              Math.max(0, columns - 1),
              widthOf(value.slice(rows[at].start, cursor)),
            )
            field.frame.cursor = { x: x + column, y: y + at - offset }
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

type TextareaComponent = ReturnType<typeof createTextarea>

let textareaInstance: TextareaComponent | undefined

function textareaComponent(): TextareaComponent {
  return (textareaInstance ??= createTextarea())
}

/**
 * Text of several lines to type into. Each line edits the way a shell does, Shift+Enter,
 * Alt+Enter or Ctrl+J start a new line, a paste keeps its lines, and Up and Down move between the
 * rows as they're wrapped. Up on the first row and Down on the last are left to the app, for
 * history. It scrolls to keep the cursor in view; `api.rows(columns)` says how many rows the text
 * takes, for a textarea that grows with it.
 * @experimental
 */
const Textarea: TextareaComponent = {
  Root(...args: Parameters<TextareaComponent["Root"]>) {
    return textareaComponent().Root(...args)
  },
  Field(...args: Parameters<TextareaComponent["Field"]>) {
    return textareaComponent().Field(...args)
  },
  Message(...args: Parameters<TextareaComponent["Message"]>) {
    return textareaComponent().Message(...args)
  },
}

export { Textarea, type TextareaProps }
