import { scrollIntoView } from "../behaviors/scroll.ts"
import {
  indexAtColumn,
  multilineEditing,
  textRowOf,
  type TextRow,
  wrapTextRows,
} from "../behaviors/text-editing.ts"
import type { PrimitiveContext } from "../primitive/primitive.ts"
import type { Key } from "../terminal/keys.ts"
import { widthOf } from "../text/text.ts"
import type { InputProps } from "./input.ts"
import {
  defineTextField,
  drawSuggestion,
  fieldApi,
  fieldState,
  shownSuggestion,
} from "./text-field.ts"
import { drawTextRow } from "./text-selection.ts"

/** @experimental */
interface TextareaProps extends InputProps {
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
}

/** The rows a value last laid out to, for a width, so one frame shares one layout. */
interface LayoutCache {
  value: string
  columns: number
  ambiguousWidth: number
  rows: TextRow[]
  /** Whether a value has been laid out: until then no pair of value and width matches. */
  valid: boolean
}

/** The rows `value` wraps to at `columns`, from the cache when it last laid out there. */
function cachedLayout(
  cache: LayoutCache,
  value: string,
  columns: number,
  ambiguousWidth = cache.ambiguousWidth,
) {
  if (
    !cache.valid ||
    cache.columns !== columns ||
    cache.value !== value ||
    cache.ambiguousWidth !== ambiguousWidth
  ) {
    wrapTextRows(value, columns, cache.rows, ambiguousWidth)
    cache.value = value
    cache.columns = columns
    cache.ambiguousWidth = ambiguousWidth
    cache.valid = true
  }
  return cache.rows
}

function createTextarea() {
  return defineTextField({
    name: "textarea",
    state: (context: PrimitiveContext<TextareaProps>) => ({
      ...fieldState(context),
      /** How wide the text was last drawn, for Up and Down. */
      columns: 80,
      /** The rows the value wrapped to last, for the width it wrapped at. */
      layout: { value: "", columns: 0, ambiguousWidth: 1, rows: [] as TextRow[], valid: false },
    }),
    api: (context, state) => {
      const editing = multilineEditing((value, columns, width) =>
        cachedLayout(state.layout, value, columns, width),
      )
      return {
        ...fieldApi(
          context,
          state,
          (current, key) => editing.edit(current, state.columns, key, state.layout.ambiguousWidth),
          () => context.props().submitShortcut === "mod+enter",
        ),
        /** How many rows the text takes `columns` wide. */
        rows: (columns: number) => cachedLayout(state.layout, state.value.get(), columns).length,
      }
    },
    indexAt: ({ state, frame }, column, row, extend) => {
      const value = state.value.get()
      const width = frame.cells.ambiguousWidth
      const rows = cachedLayout(state.layout, value, state.columns, width)
      const target = rows[Math.max(0, Math.min(rows.length - 1, state.offset + row))]
      return indexAtColumn(value, column, width, target.start, target.end, extend)
    },
    draw: (field, value, style) => {
      const { state, frame, rect } = field
      const { x, y, columns } = rect
      const width = frame.cells.ambiguousWidth
      state.columns = Math.max(1, columns)
      const rows = cachedLayout(state.layout, value, state.columns, width)
      const at = textRowOf(rows, state.cursor)
      const offset = scrollIntoView(state.offset, at, rect.rows, rows.length)
      state.offset = offset
      for (let row = 0; row < rect.rows && offset + row < rows.length; row++) {
        const { start, end } = rows[offset + row]
        drawTextRow(field, y + row, value.slice(start, end), style, start)
      }
      if (field.focused && at >= offset && at < offset + rect.rows) {
        const logical = widthOf(value.slice(rows[at].start, state.cursor), width)
        const column = Math.min(Math.max(0, columns - 1), logical)
        const ghost = shownSuggestion(field)
        if (ghost) {
          drawSuggestion(field, x + logical, y + at - offset, ghost)
        }
        frame.cursor = { x: x + column, y: y + at - offset }
      }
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
