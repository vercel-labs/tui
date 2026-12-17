import { matchesShortcut, type Key } from "../terminal/keys.ts"
import {
  breaksBetweenCodes,
  clusterAt,
  clusterBoundary,
  clusterEnd,
  clusterWidth,
  isBreakingSpaceCode,
  widthOf,
} from "../text/text.ts"

/**
 * A line of text being edited, and where the cursor is in it: a UTF-16 index, always between
 * two characters as people see them.
 * @experimental
 */
interface TextEditingState {
  value: string
  cursor: number
}

/** Why an edit happened. @experimental */
type TextEditReason = "input-change" | "cursor"

function after(text: string, index: number) {
  return index >= text.length ? text.length : clusterEnd(clusterAt(text, index))
}

function before(text: string, index: number) {
  let at = 0
  let previous = 0
  while (at < index && at < text.length) {
    previous = at
    at = clusterEnd(clusterAt(text, at))
  }
  return previous
}

function isWordChar(char: string) {
  return char !== "" && !/\s/.test(char) && !/[.,;:!?'"()[\]{}<>/\\|`~@#$%^&*+=-]/.test(char)
}

function wordAfter(text: string, index: number) {
  let at = index
  while (at < text.length && !isWordChar(text[at] ?? "")) {
    at = after(text, at)
  }
  while (at < text.length && isWordChar(text[at] ?? "")) {
    at = after(text, at)
  }
  return at
}

// One walk of the clusters up to the cursor: the word before it, in time linear in the line.
function wordBefore(text: string, index: number) {
  let at = 0
  let start = 0
  let ended = 0
  let word = false
  while (at < index && at < text.length) {
    const next = isWordChar(text[at] ?? "")
    if (next && !word) {
      start = at
    } else if (!next && word) {
      ended = start
    }
    word = next
    at = clusterEnd(clusterAt(text, at))
  }
  return word ? start : ended
}

function editText(state: TextEditingState, key: Key) {
  const { value } = state
  const cursor = Math.max(0, Math.min(value.length, state.cursor))
  const replace = (start: number, end: number, text: string, reason: TextEditReason) => {
    const edited = value.slice(0, start) + text + value.slice(end)
    return {
      value: edited,
      cursor: clusterBoundary(edited, start + text.length),
      reason,
    }
  }
  const move = (to: number) => ({ value, cursor: to, reason: "cursor" as TextEditReason })
  const ctrl = (letter: string) =>
    key.ctrl && !key.alt && key.name === "char" && key.text === letter
  const alt = (letter: string) => key.alt && !key.ctrl && key.name === "char" && key.text === letter

  if (key.name === "paste") {
    return replace(cursor, cursor, key.text.replace(/\r\n|\r|\n|\t/g, " "), "input-change")
  }
  if (key.name === "char" && !key.ctrl && !key.alt) {
    return replace(cursor, cursor, key.text, "input-change")
  }
  if (key.name === "left") {
    return move(key.alt || key.ctrl ? wordBefore(value, cursor) : before(value, cursor))
  }
  if (key.name === "right") {
    return move(key.alt || key.ctrl ? wordAfter(value, cursor) : after(value, cursor))
  }
  if (key.name === "home" || ctrl("a")) {
    return move(0)
  }
  if (key.name === "end" || ctrl("e")) {
    return move(value.length)
  }
  if (alt("b")) {
    return move(wordBefore(value, cursor))
  }
  if (alt("f")) {
    return move(wordAfter(value, cursor))
  }
  if (key.name === "backspace") {
    const start = key.alt || key.ctrl ? wordBefore(value, cursor) : before(value, cursor)
    return start === cursor ? null : replace(start, cursor, "", "input-change")
  }
  if (ctrl("w")) {
    const start = wordBefore(value, cursor)
    return start === cursor ? null : replace(start, cursor, "", "input-change")
  }
  if (key.name === "delete" || ctrl("d")) {
    const end = after(value, cursor)
    return end === cursor ? null : replace(cursor, end, "", "input-change")
  }
  if (alt("d")) {
    const end = wordAfter(value, cursor)
    return end === cursor ? null : replace(cursor, end, "", "input-change")
  }
  if (ctrl("u")) {
    return cursor === 0 ? null : replace(0, cursor, "", "input-change")
  }
  if (ctrl("k")) {
    return cursor === value.length ? null : replace(cursor, value.length, "", "input-change")
  }
  return null
}

/**
 * Edits a line of text the way a shell does: arrows and Home/End, Alt or Ctrl with the arrows by
 * word, Ctrl+A, Ctrl+E, Ctrl+U, Ctrl+K, Ctrl+W, Alt+Backspace, Alt+D and Ctrl+D. A paste lands
 * whole, with its line breaks as spaces. Null when the key isn't an edit.
 * @experimental
 */
function createTextEditing() {
  return { edit: editText }
}

export { createTextEditing, type TextEditingState, type TextEditReason }

/** One drawn row of multiline text: `value` from `start` to `end`, without its line break. @experimental */
interface TextRow {
  start: number
  end: number
}

/** A multiline edit's text, cursor and the column Up and Down keep to. @experimental */
interface MultilineEditingState {
  value: string
  cursor: number
  /** The column Up and Down keep to, or -1 to take it from the cursor on the next move. */
  goal: number
}

/**
 * The rows `value` takes `columns` wide: one per line, and lines longer than that wrapped after
 * their last space that fits or beside a Chinese or Japanese character, or anywhere in a word
 * longer than a row. A space where a row ends stays on it, past the edge, so every index of the
 * text is on a row. `out`, when given, is the array to fill and return.
 * @experimental
 */
function wrapTextRows(value: string, columns: number, out: TextRow[] = []) {
  out.length = 0
  const room = Math.max(1, columns)
  let start = 0
  while (true) {
    const newline = value.indexOf("\n", start)
    const stop = newline < 0 ? value.length : newline
    // A line of ASCII only breaks at spaces: no CJK letter, glue or joiner is ASCII.
    let plain = true
    for (let index = start; index < stop; index++) {
      if (value.charCodeAt(index) >= 0x80) {
        plain = false
        break
      }
    }
    let rowStart = start
    let used = 0
    let breakAt = -1
    let previousFirst = 0
    let previousLast = 0
    let previousWide = false
    let at = start
    while (at < stop) {
      const packed = clusterAt(value, at)
      const end = clusterEnd(packed)
      const width = clusterWidth(packed)
      const unit = value.charCodeAt(at)
      const space = end === at + 1 && isBreakingSpaceCode(unit)
      let wide = false
      let first = unit
      if (!plain) {
        wide = end > at + 1 || unit >= 0x80
        first = wide ? (value.codePointAt(at) ?? 0) : unit
        if (!space && at > rowStart && used > 0 && (wide || previousWide)) {
          if (breaksBetweenCodes(previousFirst, previousLast, first)) {
            breakAt = at
          }
        }
      }
      // A row keeps one space past its edge, so every index is on a row; the spaces after that
      // one start the next row, so a run of them never draws past the room.
      if (used + width > room && at > rowStart && (!space || used > room)) {
        const cut = breakAt > rowStart ? breakAt : at
        out.push({ start: rowStart, end: cut })
        used = widthOf(value.slice(cut, at))
        rowStart = cut
        breakAt = -1
      }
      used += width
      at = end
      if (space) {
        breakAt = at
        previousWide = false
      } else if (!plain) {
        previousWide = wide
        previousFirst = first
        previousLast = wide ? value.charCodeAt(end - 1) : unit
      }
    }
    out.push({ start: rowStart, end: stop })
    if (newline < 0) {
      return out
    }
    start = newline + 1
  }
}

/** The row the cursor is on: at a wrap, the start of the next. @experimental */
function textRowOf(rows: readonly TextRow[], cursor: number) {
  let found = 0
  for (let index = 0; index < rows.length; index++) {
    if ((rows[index]?.start ?? 0) <= cursor) {
      found = index
    }
  }
  return found
}

/** The index in `row` nearest to `column`, without passing it. @experimental */
function textIndexAt(value: string, row: TextRow, column: number) {
  let used = 0
  let at = row.start
  let previous = at
  while (at < row.end) {
    const packed = clusterAt(value, at)
    const width = clusterWidth(packed)
    if (used + width > column) {
      break
    }
    used += width
    previous = at
    at = clusterEnd(packed)
  }
  // A wrapped row's end is the next row's start, so stop before it. A row that ends at a
  // newline or at the end of the text keeps its end.
  if (at === row.end && row.end < value.length && value.charCodeAt(row.end) !== 10) {
    return previous
  }
  return at
}

/**
 * Edits wrapped multiline text: Up and Down keep a goal column across visual rows and line
 * breaks, the arrows and Backspace and Delete cross line breaks, Enter starts a line, a paste
 * keeps its breaks, and every single-line shell shortcut works inside a line.
 * @experimental
 */
/** Whether the cursor is on the first or last visual row, so history may take the key. */
function isAtEdge(value: string, cursor: number, columns: number, direction: "up" | "down") {
  const rows = wrapTextRows(value, columns)
  const at = textRowOf(rows, Math.max(0, Math.min(value.length, cursor)))
  return direction === "up" ? at === 0 : at === rows.length - 1
}

function createMultilineEditing() {
  const editing = createTextEditing()

  function edit(state: MultilineEditingState, columns: number, key: Key) {
    const value = state.value
    const cursor = Math.max(0, Math.min(value.length, state.cursor))
    const goal = state.goal
    const plain = !key.ctrl && !key.alt && !key.shift
    if ((key.name === "up" || key.name === "down") && plain) {
      const rows = wrapTextRows(value, columns)
      const at = textRowOf(rows, cursor)
      const target = key.name === "up" ? at - 1 : at + 1
      if (target < 0 || target >= rows.length) {
        return null
      }
      const stuck = goal < 0 ? widthOf(value.slice(rows[at]?.start ?? 0, cursor)) : goal
      const row = rows[target]
      if (!row) {
        return null
      }
      return {
        value,
        cursor: textIndexAt(value, row, stuck),
        goal: stuck,
        reason: "cursor" as TextEditReason,
      }
    }
    const replace = (start: number, end: number, text: string, why: TextEditReason) => {
      const edited = value.slice(0, start) + text + value.slice(end)
      return {
        value: edited,
        cursor: clusterBoundary(edited, start + text.length),
        goal: -1,
        reason: why,
      }
    }
    const move = (to: number) => ({
      value,
      cursor: to,
      goal: -1,
      reason: "cursor" as TextEditReason,
    })
    if (key.name === "enter" || key.name === "newline" || matchesShortcut(key, "ctrl+j")) {
      return replace(cursor, cursor, "\n", "input-change")
    }
    if (key.name === "paste") {
      return replace(
        cursor,
        cursor,
        key.text.replace(/\r\n|\r/g, "\n").replace(/\t/g, "  "),
        "input-change",
      )
    }
    const lineStart = cursor === 0 ? 0 : value.lastIndexOf("\n", cursor - 1) + 1
    const found = value.indexOf("\n", cursor)
    const lineEnd = found < 0 ? value.length : found
    const ctrlLetter = (letter: string) =>
      key.ctrl && !key.alt && key.name === "char" && key.text === letter
    if (cursor === lineStart && cursor > 0) {
      if (key.name === "left") {
        return move(cursor - 1)
      }
      if (key.name === "backspace" || ctrlLetter("w")) {
        return replace(cursor - 1, cursor, "", "input-change")
      }
    }
    if (cursor === lineEnd && cursor < value.length) {
      if (key.name === "right") {
        return move(cursor + 1)
      }
      if (key.name === "delete" || ctrlLetter("d")) {
        return replace(cursor, cursor + 1, "", "input-change")
      }
    }
    const next = editing.edit(
      { value: value.slice(lineStart, lineEnd), cursor: cursor - lineStart },
      key,
    )
    if (next === null) {
      return null
    }
    return {
      value: value.slice(0, lineStart) + next.value + value.slice(lineEnd),
      cursor: lineStart + next.cursor,
      goal: -1,
      reason: next.reason,
    }
  }

  return { edit, atEdge: isAtEdge }
}

export {
  createMultilineEditing,
  type MultilineEditingState,
  textIndexAt,
  textRowOf,
  type TextRow,
  wrapTextRows,
}
