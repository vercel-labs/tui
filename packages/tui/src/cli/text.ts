// oxlint-disable-next-line no-control-regex -- the control characters are what it removes
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g
// oxlint-disable-next-line no-control-regex -- the DEL and C1 characters are what it escapes
const ESCAPE = /[\u007f-\u009f]/g
// oxlint-disable-next-line no-control-regex -- colour sequences and characters a terminal acts on
const OUTPUT_CONTROL = /\u001b\[[0-9;]*m|[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g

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

/**
 * A handler that writes a child's output on unchanged except the characters a terminal acts on,
 * so a project path or a diagnostic cannot carry an escape sequence to the terminal. Newlines and
 * tabs stay, and so do the child's own colour sequences when it writes to a terminal.
 * @internal
 */
function outputWriter(target: { write(text: string): unknown }, color: boolean) {
  return (chunk: string) => {
    const kept = color
      ? chunk.replace(OUTPUT_CONTROL, (match) => (match.length > 1 ? match : ""))
      : chunk.replace(OUTPUT_CONTROL, "")
    if (kept) {
      target.write(kept)
    }
  }
}

export { jsonText, outputWriter, printable }
