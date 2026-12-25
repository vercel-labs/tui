import { text } from "../app/frame.ts"
import { instanceStyle } from "../app/theme.ts"
import {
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
import { clusterBoundary, insertPrefixEnd, prefixEnd, wholeLimit } from "../text/text.ts"
import type { InputProps } from "./input.ts"
import {
  activeSelection,
  moveCursor,
  prepareSelection,
  selectedText,
  selectionKey,
  startSelection,
  textCursor,
} from "./text-selection.ts"

/** A caret move the `cursor` prop may adopt: where it goes, and whether it extends a selection. */
interface CursorProposal {
  cursor: number
  extend: boolean
  goal: number
}

function fieldState<Props extends InputProps>(context: PrimitiveContext<Props>) {
  const value = controllable(
    context,
    "value",
    (props) => props.value,
    context.props().defaultValue ?? "",
    (props, next, details) => props.onValueChange?.(next, details),
  )
  const start = value.get()
  const cursor = fieldCursor(start, context.props().defaultCursor ?? start.length)
  return {
    value,
    caret: controllable(
      context,
      "cursor",
      (props) => props.cursor,
      cursor,
      (props, next, details) => props.onCursorChange?.(next, details),
    ),
    ...textCursor(start),
    cursor,
    /** The move the `cursor` prop hasn't adopted yet, or null. */
    proposal: null as CursorProposal | null,
    /** The caret being reported to `onCursorChange`, so its callback can move it without looping. */
    notifying: null as number | null,
    /** Whether a move made while `onCursorChange` ran has already been placed. */
    reentered: false,
    offset: 0,
  }
}

function takesFieldKeys(props: InputProps) {
  return !props.disabled && (!props.readOnly || props.selectable === true)
}

/** Where a caret index falls in `value`, kept to a whole character. NaN is the end. */
function fieldCursor(value: string, cursor: number) {
  return textBoundary(value, Number.isNaN(cursor) ? value.length : Math.trunc(cursor))
}

/**
 * Puts the caret at `cursor` in `value`, kept to a whole character, and tells `onCursorChange`.
 * False when the callback canceled it. A `cursor` prop keeps the move as a proposal until the
 * owner adopts it, and a move that changes the caret or the selection draws again.
 */
function placeCursor<State extends ReturnType<typeof fieldState>>(
  state: State,
  props: InputProps,
  value: string,
  cursor: number,
  extend: boolean,
  goal: number,
  reason: string,
  key: Key | null,
  redraw: () => void,
) {
  const nested = state.notifying !== null
  if (nested) {
    state.reentered = true
  }
  const next = fieldCursor(value, cursor)
  if (next !== state.cursor && props.onCursorChange && !nested) {
    state.notifying = next
    state.reentered = false
    let accepted = false
    try {
      accepted = state.caret.set(next, reason, key)
    } finally {
      state.notifying = null
    }
    if (!accepted) {
      return false
    }
    if (state.reentered) {
      state.reentered = false
      return true
    }
  }
  if (props.cursor !== undefined) {
    state.proposal = { cursor: next, extend, goal }
    redraw()
    return true
  }
  const before = state.cursor
  const selection = state.selection
  const anchor = selection?.anchor.cursor ?? -1
  const line = selection?.anchor.line ?? 0
  moveCursor(state, next, extend, 0, goal)
  if (
    state.cursor !== before ||
    (state.selection?.anchor.cursor ?? -1) !== anchor ||
    (state.selection?.anchor.line ?? 0) !== line
  ) {
    redraw()
  }
  return true
}

/**
 * Puts the caret where the `cursor` prop says, and keeps it on a whole character after the value
 * changed. A proposal the prop adopts moves the caret and the selection; one it doesn't is
 * discarded, so a controlled caret never takes a move its owner refused.
 */
function syncCursor<State extends ReturnType<typeof fieldState>>(state: State, props: InputProps) {
  const value = state.value.get()
  const given = props.cursor
  if (given === undefined) {
    state.proposal = null
    state.cursor = fieldCursor(value, state.cursor)
    return
  }
  const next = fieldCursor(value, given)
  const proposal = state.proposal
  state.proposal = null
  if (proposal && proposal.cursor === next) {
    // A click's capture drives the drag that follows it, so adopting its move keeps it.
    moveCursor(state, next, proposal.extend, 0, proposal.goal, true)
    return
  }
  if (next !== state.cursor) {
    moveCursor(state, next, false, 0, -1)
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
) {
  function afterChange(value: string, cursor: number, reason: string, key: Key | null = null) {
    if (state.selection) {
      state.selection.source = value
    }
    placeCursor(state, context.props(), value, cursor, false, -1, reason, key, () =>
      context.redraw(),
    )
  }

  function set(value: string, reason: string, cursor?: number) {
    const props = context.props()
    if (props.disabled || props.readOnly || !state.value.set(value, reason, null)) {
      return false
    }
    afterChange(value, cursor ?? value.length, reason)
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
    const anchor = props.selectable ? (activeSelection(state)?.anchor.cursor ?? cursor) : undefined
    const next = apply({ value, cursor, anchor, goal: state.goal }, key)
    if (!next) {
      return false
    }
    if (next.reason === "cursor") {
      placeCursor(
        state,
        props,
        value,
        next.cursor,
        key.shift && props.selectable === true,
        next.goal ?? -1,
        "cursor",
        key,
        () => context.redraw(),
      )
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
      afterChange(next.value, next.cursor, "input-change", key)
      context.redraw()
    }
    return true
  }

  return {
    /**
     * Replaces the text and puts the caret at its end, or at `cursor` when given, in one change.
     */
    setValue: (value: string, cursor?: number) => {
      set(limitedText(value, context.props().maxLength), "imperative", cursor)
    },
    /** Empties the text. False when it was already empty or the change was canceled. */
    clear: () => state.value.get() !== "" && set("", "clear-press"),
    /**
     * Moves the caret to an index in the value, kept to a whole character. With a `cursor` prop,
     * the caret moves when the prop follows it. False in a disabled or read-only field that isn't
     * `selectable`, or when `onCursorChange` canceled it.
     */
    setCursor: (cursor: number) =>
      takesFieldKeys(context.props()) &&
      placeCursor(
        state,
        context.props(),
        state.value.get(),
        cursor,
        false,
        -1,
        "imperative",
        null,
        () => context.redraw(),
      ),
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
        keys: (key, field) =>
          (field.props.onKeyFirst?.(key) ?? false) ||
          field.api.edit(key) ||
          (field.props.onKey?.(key) ?? false),
        mouse: (key, field) =>
          takesFieldKeys(field.props) &&
          startSelection(field, key, (column, row, extend) => {
            placeCursor(
              field.state,
              field.props,
              field.state.value.get(),
              definition.indexAt(field, column, row, extend),
              extend,
              -1,
              "cursor",
              key,
              () => field.frame.redraw(),
            )
          }),
        draw: (field) => {
          const { frame, state, rect, props, theme } = field
          const value = state.value.get()
          const error = props.error ? theme.destructive : undefined
          syncCursor(state, props)
          prepareSelection(field, value, error ?? props.style)
          if (!value && props.placeholder) {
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

export { type CursorProposal, defineTextField, fieldApi, fieldState, limitedText, takesFieldKeys }
