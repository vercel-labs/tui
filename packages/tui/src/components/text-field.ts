import { text } from "../app/frame.ts"
import { instanceStyle } from "../app/theme.ts"
import {
  indexAtColumn,
  textBoundary,
  type TextEditReason,
  type MultilineEditingState,
} from "../behaviors/text-editing.ts"
import type { StyleInput } from "../cells/style.ts"
import {
  controllable,
  definePrimitive,
  type Part,
  type PrimitiveContext,
} from "../primitive/primitive.ts"
import type { Key } from "../terminal/keys.ts"
import {
  clusterAt,
  clusterBoundary,
  clusterEnd,
  insertPrefixEnd,
  prefixEnd,
  wholeLimit,
} from "../text/text.ts"
import type { InputProps } from "./input.ts"
import {
  activeSelection,
  moveCursor,
  prepareSelection,
  selectedText,
  selectionKey,
  startSelection,
  textCursor,
  type TextCursor,
} from "./text-selection.ts"

function fieldState<Props extends InputProps>(context: PrimitiveContext<Props>) {
  const value = controllable(
    context,
    "value",
    (props) => props.value,
    context.props().defaultValue ?? "",
    (props, next, details) => props.onValueChange?.(next, details),
  )
  return { value, ...textCursor(value.get()), offset: 0 }
}

function takesFieldKeys(props: InputProps) {
  return !props.disabled && (!props.readOnly || props.selectable === true)
}

/** Whether a key is the Tab or Shift+Tab the focus moves on: a field takes it only for a suggestion. */
function focusTab(key: Key) {
  return key.name === "tab" && !key.ctrl && !key.alt
}

/** Whether the field can take its `suggestion`: it's editable, and there is one. */
function takesSuggestion(props: InputProps) {
  return !props.disabled && !props.readOnly && (props.suggestion ?? "") !== ""
}

/** A suggestion as a field that takes its lines as they are keeps it. */
function unchanged(value: string) {
  return value
}

/** A suggestion as an `Input` takes it: line breaks and tabs become spaces, as a paste's do. */
function singleLineSuggestion(value: string) {
  return value.replace(/\r\n|\r|\n|\t/g, " ")
}

/**
 * The suggestion a field would add: taken as the field takes its text, and cut to the room
 * `maxLength` leaves without splitting a character the value's last one joins with.
 */
function fittedSuggestion(props: InputProps, value: string, normalize: (text: string) => string) {
  const suggestion = normalize(props.suggestion ?? "")
  if (props.maxLength === undefined) {
    return suggestion
  }
  const limit = wholeLimit(props.maxLength)
  if (limit <= value.length) {
    return ""
  }
  const count = insertPrefixEnd(value + suggestion, value.length, limit)
  return count === 0 ? "" : suggestion.slice(0, count)
}

/**
 * The suggestion to draw after the caret: one is set, the field can take it, it has the focus, the
 * caret sits at the end of the text, and nothing is selected.
 */
function shownSuggestion<
  Props extends InputProps,
  State extends TextCursor & { value: { get: () => string } },
  Api,
>(part: Part<State, Api, Props>, normalize: (text: string) => string = unchanged) {
  const suggestion = part.props.suggestion
  if (
    !suggestion ||
    !part.focused ||
    !takesSuggestion(part.props) ||
    part.state.cursor !== part.state.value.get().length ||
    activeSelection(part.state)
  ) {
    return ""
  }
  return fittedSuggestion(part.props, part.state.value.get(), normalize)
}

/**
 * Draws a suggestion dimmed from `x`, `y`, wrapping at the field's edge and stopping at its last
 * row unless `wrap` is false. Only its first line draws.
 */
function drawSuggestion<
  Props extends InputProps,
  State extends TextCursor & { value: { get: () => string } },
  Api,
>(part: Part<State, Api, Props>, x: number, y: number, suggestion: string, wrap = true) {
  const { frame, rect, props } = part
  const style = props.style ? instanceStyle(part.theme.muted, props.style) : part.theme.muted
  const right = Math.min(frame.cells.columns, rect.x + rect.columns)
  const bottom = wrap
    ? Math.min(frame.cells.rows, rect.y + rect.rows)
    : Math.min(frame.cells.rows, y + 1)
  const newline = suggestion.indexOf("\n")
  const end = newline < 0 ? suggestion.length : newline
  let column = x
  let row = y
  let at = 0
  while (at < end && row < bottom) {
    if (column >= right) {
      column = rect.x
      row++
      continue
    }
    const fit = indexAtColumn(suggestion, right - column, frame.cells.ambiguousWidth, at, end)
    if (fit <= at) {
      if (wrap && column > rect.x) {
        // A character wider than the room left starts the next row instead of being cut.
        column = rect.x
        row++
        continue
      }
      // A character wider than the whole row draws in the room left, which blanks the cells it
      // can't fill, and the rest goes on below.
      const next = clusterEnd(clusterAt(suggestion, at, frame.cells.ambiguousWidth))
      column = text(frame, column, row, suggestion.slice(at, next), style, rect)
      at = next
      column = rect.x
      row++
      continue
    }
    column = text(frame, column, row, suggestion.slice(at, fit), style, rect)
    at = fit
  }
}

function limitedText(value: string, max: number | undefined) {
  if (max === undefined) {
    return value
  }
  const limit = wholeLimit(max)
  return value.length <= limit ? value : value.slice(0, prefixEnd(value, limit))
}

interface FieldEdit {
  value: string
  cursor: number
  reason: TextEditReason
  goal?: number
}

function fieldApi<
  Props extends InputProps,
  State extends ReturnType<typeof fieldState>,
  Edit extends FieldEdit,
>(
  context: PrimitiveContext<Props>,
  state: State,
  apply: (state: MultilineEditingState, key: Key) => Edit | null,
  modEnter?: () => boolean,
  normalize: (text: string) => string = unchanged,
) {
  function afterChange(value: string, cursor: number) {
    if (state.selection) {
      state.selection.source = value
    }
    moveCursor(state, textBoundary(value, cursor), false)
  }

  function set(value: string, reason: string) {
    const props = context.props()
    if (props.disabled || props.readOnly || !state.value.set(value, reason, null)) {
      return false
    }
    afterChange(value, value.length)
    return true
  }

  function accept(key: Key, value: string, cursor: number) {
    const props = context.props()
    const add = fittedSuggestion(props, value, normalize)
    if (
      add === "" ||
      cursor !== value.length ||
      !takesSuggestion(props) ||
      key.ctrl ||
      key.alt ||
      key.shift ||
      (key.name !== "tab" && key.name !== "right") ||
      activeSelection(state)
    ) {
      return false
    }
    const next = value + add
    if (next !== value && state.value.set(next, "suggestion-accept", key)) {
      afterChange(next, next.length)
      context.redraw()
    }
    return true
  }

  function edit(key: Key) {
    const props = context.props()
    if (!takesFieldKeys(props)) {
      return false
    }
    if (props.selectable && selectionKey(state, key)) {
      context.redraw()
      return true
    }
    const value = state.value.get()
    const enter = key.name === "enter" && key.alone && !key.alt && !key.shift
    if (enter && props.onSubmit && !props.readOnly && key.ctrl === (modEnter?.() === true)) {
      props.onSubmit(value, key)
      return true
    }
    const cursor = Math.max(0, Math.min(value.length, state.cursor))
    if (accept(key, value, cursor)) {
      return true
    }
    const anchor = props.selectable ? (activeSelection(state)?.anchor.cursor ?? cursor) : undefined
    const next = apply({ value, cursor, anchor, goal: state.goal }, key)
    if (!next) {
      return false
    }
    if (next.reason === "cursor") {
      moveCursor(state, next.cursor, key.shift && props.selectable === true, 0, next.goal)
      context.redraw()
      return true
    }
    if (props.readOnly) {
      return false
    }
    const max = props.maxLength === undefined ? undefined : wholeLimit(props.maxLength)
    const start = Math.min(cursor, anchor ?? cursor)
    const kept = value.length - Math.abs(cursor - (anchor ?? cursor))
    const added = next.value.length - kept
    if (max !== undefined && next.value.length > max && added > 0) {
      const room = max - kept
      if (room <= 0) {
        return true
      }
      const keep = insertPrefixEnd(next.value, start, start + room)
      if (keep === 0) {
        return true
      }
      const clamped =
        next.value.slice(0, start) +
        next.value.slice(start, start + keep) +
        next.value.slice(start + added)
      next.value = clamped
      next.cursor = clusterBoundary(clamped, start + keep)
    }
    if (next.value === value || state.value.set(next.value, next.reason, key)) {
      afterChange(next.value, next.cursor)
      context.redraw()
    }
    return true
  }

  return {
    /** Replaces the text and puts the cursor at its end. */
    setValue: (value: string) => {
      set(limitedText(value, context.props().maxLength), "imperative")
    },
    /** Empties the text. False when it was already empty or the change was canceled. */
    clear: () => state.value.get() !== "" && set("", "clear-press"),
    /** Calls `onSubmit` with the text, as Enter does. False when there's no `onSubmit`. */
    submit: () => {
      const submit = context.props().onSubmit
      if (!submit) {
        return false
      }
      submit(state.value.get(), null)
      return true
    },
    /** Whether there's text to copy, without reading it. */
    hasSelection: () => activeSelection(state) !== null,
    /** The selected text, or an empty string when there's no selection. */
    selectedText: () => selectedText(state),
    /** What a key does to the text, as `Field` does with it. True when it did something. */
    edit,
  }
}

function defineTextField<
  Props extends InputProps,
  State extends ReturnType<typeof fieldState>,
  Api extends ReturnType<typeof fieldApi>,
>(definition: {
  name: string
  state: (context: PrimitiveContext<Props>) => State
  api: (context: PrimitiveContext<Props>, state: State) => Api
  indexAt: (field: Part<State, Api, Props>, column: number, row: number, extend: boolean) => number
  draw: (field: Part<State, Api, Props>, value: string, style: number | StyleInput) => void
}) {
  return definePrimitive({
    name: definition.name,
    raised: true,
    state: definition.state,
    api: definition.api,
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
        focusable: (field) => takesFieldKeys(field.props),
        acceptsTab: (field) => takesSuggestion(field.props),
        keys: (key, field) =>
          field.api.edit(key) || (!focusTab(key) && (field.props.onKey?.(key) ?? false)),
        mouse: (key, field) =>
          takesFieldKeys(field.props) &&
          startSelection(field, key, (column, row, extend) => {
            moveCursor(field.state, definition.indexAt(field, column, row, extend), extend)
          }),
        draw: (field) => {
          const { frame, state, rect, props, theme } = field
          const value = state.value.get()
          const error = props.error ? theme.destructive : undefined
          prepareSelection(field, value, error ?? props.style)
          state.cursor = Math.max(0, Math.min(value.length, state.cursor))
          if (!value && props.placeholder && !shownSuggestion(field)) {
            const muted = props.disabled ? theme.disabled : theme.muted
            const style = props.style ? instanceStyle(muted, props.style) : muted
            text(frame, rect.x, rect.y, props.placeholder, style, rect)
          }
          const style = props.disabled
            ? instanceStyle(theme.disabled, props.style ?? {})
            : (error ?? field.style)
          definition.draw(field, value, style)
        },
      })
      const Message = slot("message", {
        draw: ({ frame, props, rect }) => {
          if (props.error) {
            text(frame, rect.x, rect.y, props.error, frame.theme.destructive, rect)
          } else if (props.description) {
            text(frame, rect.x, rect.y, props.description, frame.theme.muted, rect)
          }
        },
      })
      return { Root, Field, Message }
    },
  })
}

export {
  defineTextField,
  drawSuggestion,
  fieldApi,
  fieldState,
  limitedText,
  shownSuggestion,
  singleLineSuggestion,
  takesFieldKeys,
}
