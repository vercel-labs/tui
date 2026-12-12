// oxlint-disable-next-line no-control-regex -- the control characters are what it removes
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g

/**
 * Removes the characters a terminal acts on, so text a project controls carries no escape
 * sequences into a report.
 * @internal
 */
function printable(text: string) {
  return text.replace(CONTROL, "")
}

export { printable }
