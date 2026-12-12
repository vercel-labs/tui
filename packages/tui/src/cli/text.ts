// oxlint-disable-next-line no-control-regex -- the control characters are what it removes
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g
// oxlint-disable-next-line no-control-regex -- the DEL and C1 characters are what it escapes
const ESCAPE = /[\u007f-\u009f]/g
// oxlint-disable-next-line no-control-regex -- the escape sequences are what it removes
const ESCAPE_SEQUENCE = /\u001b\][^\u0007]*\u0007|\u001b\[[0-9;]*m/g
// oxlint-disable-next-line no-control-regex -- the control characters are what it removes
const OUTPUT_CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g

/**
 * Removes the characters a terminal acts on, so text a project controls carries no escape
 * sequences into a report.
 * @internal
 */
function printable(text: string) {
  return text.replace(CONTROL, "")
}

/**
 * JSON text with the DEL and C1 characters `JSON.stringify` leaves raw escaped instead, so a
 * project name cannot carry an eight-bit sequence into the output. The value round-trips.
 * @internal
 */
function jsonText(value: unknown) {
  return JSON.stringify(value, null, 2).replace(ESCAPE, (character) => {
    return `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`
  })
}

// oxlint-disable-next-line no-control-regex -- the raw control characters are what it escapes
const JSON_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g

/**
 * A handler that writes a child's JSON on with the raw control characters it carries escaped, so a
 * consumer reads the same values back and no terminal sees them. Tabs and newlines stay, being the
 * whitespace JSON allows.
 * @internal
 */
function jsonWriter(target: { write(text: string): unknown }) {
  return (chunk: string) => {
    const kept = chunk.replace(JSON_CONTROL, (character) => {
      return `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`
    })
    if (kept) {
      target.write(kept)
    }
  }
}

/**
 * A handler that writes a child's output on unchanged except the characters a terminal acts on,
 * so a project path or a diagnostic cannot carry an escape sequence to the terminal. Newlines and
 * tabs stay. Escape sequences go even on a terminal: the child writes to a pipe, so nothing it
 * sends can be told apart from a name in the project.
 * @internal
 */
function outputWriter(target: { write(text: string): unknown }) {
  return (chunk: string) => {
    const kept = chunk.replace(ESCAPE_SEQUENCE, "").replace(OUTPUT_CONTROL, "")
    if (kept) {
      target.write(kept)
    }
  }
}

export { jsonText, jsonWriter, outputWriter, printable }
