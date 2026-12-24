import { type Frame, text } from "../app/frame.ts"
import { mergeStylesInto } from "../app/theme.ts"
import { capturePointer, releasePointer } from "../behaviors/capture.ts"
import { textBoundary } from "../behaviors/text-editing.ts"
import type { Rect } from "../cells/cells.ts"
import type { StyleInput } from "../cells/style.ts"
import type { Part, RootProps } from "../primitive/primitive.ts"
import type { Key } from "../terminal/keys.ts"
import { clusterAt, clusterEnd, clusterWidth } from "../text/text.ts"
import { createMarkStyles, paintMarks, type TextMark } from "./text-marks.ts"

type TextSource = string | readonly string[]

function createTextSelection(frame: Frame, source: TextSource) {
  return {
    frame,
    source,
    generation: frame.generation,
    capture: null as Frame["captureKey"],
    anchor: { line: 0, cursor: -1, text: "" },
    cursorText: "",
    highlight: {} as StyleInput,
    style: 0,
  }
}

type TextSelection = ReturnType<typeof createTextSelection>

function textCursor(initial = "") {
  return {
    cursor: initial.length,
    line: 0,
    goal: -1,
    selection: null as TextSelection | null,
    /** What the field's `marks` were last drawn with. */
    marks: createMarkStyles(),
  }
}

type TextCursor = ReturnType<typeof textCursor>

function lineAt(source: TextSource, line: number) {
  return typeof source === "string" ? source : (source[line] ?? "")
}

function clearSelection(selection: TextSelection) {
  if (selection.capture && selection.frame.captureKey === selection.capture) {
    releasePointer(selection.frame)
  }
  selection.capture = null
  selection.anchor.cursor = -1
  selection.anchor.text = ""
}

function moveCursor<State extends TextCursor>(
  state: State,
  cursor: number,
  extend: boolean,
  line = 0,
  goal = -1,
) {
  const selection = state.selection
  if (selection) {
    if (!extend) {
      clearSelection(selection)
    } else if (selection.anchor.cursor < 0) {
      selection.anchor.cursor = state.cursor
      selection.anchor.line = state.line
      selection.anchor.text = lineAt(selection.source, state.line)
    }
    selection.cursorText = lineAt(selection.source, line)
  }
  state.line = line
  state.cursor = cursor
  state.goal = goal
}

function liveSelection<State extends TextCursor>(state: State) {
  const selection = state.selection
  return selection && selection.generation === selection.frame.generation ? selection : null
}

function activeSelection<State extends TextCursor>(state: State) {
  const selection = liveSelection(state)
  if (!selection || selection.anchor.cursor < 0) {
    return null
  }
  const { line, cursor } = selection.anchor
  return line === state.line && cursor === state.cursor ? null : selection
}

function before<State extends TextCursor>(a: TextSelection["anchor"], b: State) {
  return a.line < b.line || (a.line === b.line && a.cursor < b.cursor)
}

function selectedText<State extends TextCursor>(state: State) {
  const selection = activeSelection(state)
  if (!selection) {
    return ""
  }
  const { source, anchor } = selection
  const forward = before(anchor, state)
  const first = forward ? anchor : state
  const last = forward ? state : anchor
  if (first.line === last.line) {
    return lineAt(source, first.line).slice(first.cursor, last.cursor)
  }
  const lines = [lineAt(source, first.line).slice(first.cursor)]
  for (let line = first.line + 1; line < last.line; line++) {
    lines.push(lineAt(source, line))
  }
  lines.push(lineAt(source, last.line).slice(0, last.cursor))
  return lines.join("\n")
}

function selectionKey<State extends TextCursor>(state: State, key: Key) {
  const selection = liveSelection(state)
  if (!selection || key.alt) {
    return false
  }
  if (key.name === "escape" && !key.ctrl) {
    const dragging = selection.capture && selection.capture === selection.frame.captureKey
    if (dragging || activeSelection(state)) {
      clearSelection(selection)
      return true
    }
  }
  const copy = key.name === "copy" || (key.name === "insert" && key.ctrl)
  if (copy && !key.shift && activeSelection(state)) {
    if (!selection.frame.keysFirstAllowed) {
      selection.frame.copy(selectedText(state))
    }
    return true
  }
  return false
}

function prepareSelection<
  State extends TextCursor,
  Api,
  Props extends RootProps & { selectable?: boolean },
>(
  part: Part<State, Api, Props>,
  source: TextSource,
  style: StyleInput | undefined = part.props.style,
) {
  const { state, frame, rect, props } = part
  if (
    !props.selectable ||
    props.disabled ||
    props.focusable === false ||
    rect.columns <= 0 ||
    rect.rows <= 0 ||
    (typeof source !== "string" && !source.length)
  ) {
    if (state.selection) {
      clearSelection(state.selection)
      state.selection = null
    }
    return
  }
  const current = lineAt(source, state.line)
  const changed = state.selection?.cursorText !== current
  if (changed) {
    state.cursor = textBoundary(current, state.cursor)
    state.goal = -1
  }
  const selection = (state.selection ??= createTextSelection(frame, source))
  const anchor = selection.anchor
  if (
    !part.focused ||
    changed ||
    selection.generation < frame.generation - 1 ||
    (anchor.cursor >= 0 &&
      ((typeof source !== "string" && Math.max(state.line, anchor.line) >= source.length) ||
        anchor.text !== lineAt(source, anchor.line)))
  ) {
    clearSelection(selection)
  }
  selection.generation = frame.generation
  if (selection.capture && selection.capture === frame.captureKey) {
    frame.dragBounds = rect
  }
  selection.source = source
  selection.cursorText = current
  if (activeSelection(state)) {
    const highlight = part.theme.selection
    selection.style = frame.styles.style(
      style ? mergeStylesInto(selection.highlight, style, highlight) : highlight,
    )
  }
}

function startSelection<State extends TextCursor, Api, Props>(
  part: Part<State, Api, Props>,
  key: Key,
  place: (column: number, row: number, extend: boolean, rect: Rect) => void,
) {
  const { frame, rect, state } = part
  const press = key.mouse
  if (press?.action !== "press" || press.button !== "left" || press.x >= rect.x + rect.columns) {
    return false
  }
  const selection = liveSelection(state)
  place(press.x - rect.x, press.y - rect.y, key.shift && part.focused && !!selection, rect)
  if (!selection) {
    return true
  }
  let last: Key["mouse"]
  capturePointer(
    frame,
    ({ mouse }) => {
      if (!mouse || selection.generation !== frame.generation) {
        clearSelection(selection)
        return false
      }
      if (mouse.action === "move" || mouse.button !== "left") {
        return false
      }
      if (mouse.action === "release") {
        selection.capture = null
        if (!last) {
          return true
        }
      }
      if (!last || mouse.x !== last.x || mouse.y !== last.y) {
        last = mouse
        const view = frame.dragBounds ?? rect
        place(mouse.x - view.x, mouse.y - view.y, true, view)
      }
      return true
    },
    {
      button: "left",
      onCancel: () => {
        clearSelection(selection)
        frame.redraw()
      },
    },
  )
  selection.capture = frame.captureKey
  return true
}

function drawTextRow<State extends TextCursor, Api, Props>(
  part: Part<State, Api, Props>,
  y: number,
  row: string,
  style: number | StyleInput,
  start = 0,
  line = 0,
  marks?: readonly TextMark[],
) {
  const { state, frame, rect } = part
  const after = text(frame, rect.x, y, row, style, rect)
  if (marks && marks.length) {
    paintMarks(state.marks, frame, rect, y, row, start, style, marks)
  }
  const selection = activeSelection(state)
  if (!selection || y < 0 || y >= frame.cells.rows) {
    return
  }
  const { anchor } = selection
  const forward = before(anchor, state)
  const first = forward ? anchor : state
  const last = forward ? state : anchor
  if (line < first.line || line > last.line) {
    return
  }
  const end = start + row.length
  const from = line === first.line ? Math.max(start, first.cursor) : start
  const to = line === last.line ? Math.min(end, last.cursor) : end
  const value = lineAt(selection.source, line)
  const newline = line < last.line || (last.cursor > end && value.charCodeAt(end) === 10)
  if (from > to || (from === to && !newline)) {
    return
  }
  const cells = frame.cells
  const right = Math.min(cells.columns, rect.x + rect.columns)
  let x = rect.x
  let left = -1
  let at = start
  if (from === start && to === end && x >= 0 && after < right) {
    left = x
    x = after
    at = end
  }
  while (at < to && x < right) {
    const packed = clusterAt(value, at, cells.ambiguousWidth)
    const width = clusterWidth(packed)
    if (x + width > right) {
      break
    }
    if (at >= from && x >= 0 && left < 0) {
      left = x
    }
    x += width
    at = clusterEnd(packed)
  }
  if (newline && at === end && x < right) {
    text(frame, x, y, " ", selection.style, rect)
  }
  if (left >= 0) {
    const offset = y * cells.columns
    cells.styles.fill(selection.style, offset + left, offset + x)
  }
}

export {
  activeSelection,
  drawTextRow,
  liveSelection,
  moveCursor,
  prepareSelection,
  selectedText,
  selectionKey,
  startSelection,
  textCursor,
  type TextCursor,
}
