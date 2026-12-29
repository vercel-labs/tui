import { type Frame, text } from "../app/frame.ts"
import type { Rect } from "../cells/cells.ts"
import type { StyleInput, Styles } from "../cells/style.ts"
import { defaultTheme, mergeStyles, type Theme } from "../app/theme.ts"
import {
  breaksBetween,
  clusterAt,
  clusterEnd,
  clusterWidth,
  isBreakingSpace,
  widthOf,
} from "../text/text.ts"

/**
 * A run of text in one style, from `styles.style`.
 * @experimental
 */
interface Span {
  text: string
  style: number
}

/**
 * One row of drawn text, its spans left to right.
 * @experimental
 */
type Line = Span[]

/**
 * How `createMarkdown` draws tables: `"box"` puts a border around the table and a rule between
 * body rows; `"open"` keeps the header rule and the ` │ ` separators only.
 * @experimental
 */
interface MarkdownTableOptions {
  border?: "box" | "open"
}

/** Options for `createMarkdown`. @experimental */
interface MarkdownOptions {
  /** How tables are drawn. `"box"` unless set. */
  tables?: MarkdownTableOptions
}

// What a run of text is, as flags: a style is made once for each mix of them.
const STRONG = 1
const EMPHASIS = 2
const CODE = 4
const STRIKE = 8
const LINK = 16
const HEADING = 32
const MUTED = 64
const ACCENT = 128

/** A run of text and its flags, before it's wrapped. */
interface Piece {
  text: string
  flags: number
  /** Where a link goes. */
  url?: string
}

let HTML_RAW: RegExp | null = null
let HTML_BLOCK: RegExp | null = null
const MAX_INLINE_DEPTH = 32
// Deeper quotes and list items are laid out as text: hostile input must not exhaust the stack.
const MAX_NESTING = 16

/** Adds `items` to the end of `list`, one at a time. */
function append<T>(list: T[], items: readonly T[]) {
  for (const item of items) {
    list.push(item)
  }
}

/** A list's kind: its bullet, or `.` or `)` after a number. Another kind starts a new list. */
function kindOf(marker: string) {
  return /\d/.test(marker) ? marker.slice(-1) : marker
}

/** Splits a table row into its cells, at the pipes that aren't escaped. */
function cellsOf(line: string) {
  let row = line.trim()
  if (row.startsWith("|")) {
    row = row.slice(1)
  }
  if (row.endsWith("|") && !row.endsWith("\\|")) {
    row = row.slice(0, -1)
  }
  const cells: string[] = []
  let cell = ""
  for (let index = 0; index < row.length; index++) {
    const char = row[index]
    if (char === "\\" && row[index + 1] === "|") {
      cell += "|"
      index++
    } else if (char === "|") {
      cells.push(cell.trim())
      cell = ""
    } else {
      cell += char
    }
  }
  cells.push(cell.trim())
  return cells
}

/**
 * An ATX heading's level and content, or `null`. Hand-written so a whitespace-heavy line is
 * scanned once, and a closing `#` sequence is stripped only when a space or tab precedes it.
 */
function headingOf(line: string) {
  let at = 0
  while (at < 3 && line[at] === " ") {
    at++
  }
  const hashes = at
  while (at < line.length && at - hashes <= 6 && line[at] === "#") {
    at++
  }
  const level = at - hashes
  if (level < 1 || level > 6) {
    return null
  }
  if (at < line.length && line[at] !== " " && line[at] !== "\t") {
    return null
  }
  while (at < line.length && (line[at] === " " || line[at] === "\t")) {
    at++
  }
  let end = line.length
  while (end > at && (line[end - 1] === " " || line[end - 1] === "\t")) {
    end--
  }
  let close = end
  while (close > at && line[close - 1] === "#") {
    close--
  }
  if (close < end && (close === at || line[close - 1] === " " || line[close - 1] === "\t")) {
    end = close
    while (end > at && (line[end - 1] === " " || line[end - 1] === "\t")) {
      end--
    }
  }
  return { level, text: line.slice(at, end) }
}

/**
 * Whether a line is one complete HTML open or closing tag, with nothing else on it: CommonMark's
 * seventh HTML block kind. Hand-written so a malformed, whitespace-heavy tag is scanned once.
 */
function completeTag(line: string) {
  let at = 0
  while (at < 3 && line[at] === " ") {
    at++
  }
  if (line[at] !== "<") {
    return false
  }
  at++
  if (line[at] === "/") {
    at++
  }
  const nameAt = at
  while (at < line.length && /[A-Za-z0-9-]/.test(line[at] ?? "")) {
    at++
  }
  if (at === nameAt || !/[A-Za-z]/.test(line[nameAt] ?? "")) {
    return false
  }
  while (true) {
    const before = at
    while (at < line.length && (line[at] === " " || line[at] === "\t" || line[at] === "\n")) {
      at++
    }
    if (line[at] === ">") {
      at++
      break
    }
    if (line[at] === "/" && line[at + 1] === ">") {
      at += 2
      break
    }
    if (at === before) {
      return false
    }
    const attrAt = at
    while (at < line.length && /[A-Za-z0-9_.:-]/.test(line[at] ?? "")) {
      at++
    }
    if (at === attrAt || !/[A-Za-z_:]/.test(line[attrAt] ?? "")) {
      return false
    }
    let equals = at
    while (
      equals < line.length &&
      (line[equals] === " " || line[equals] === "\t" || line[equals] === "\n")
    ) {
      equals++
    }
    if (line[equals] === "=") {
      at = equals + 1
      while (at < line.length && (line[at] === " " || line[at] === "\t" || line[at] === "\n")) {
        at++
      }
      const quote = line[at]
      if (quote === '"' || quote === "'") {
        at++
        while (at < line.length && line[at] !== quote) {
          at++
        }
        if (at >= line.length) {
          return false
        }
        at++
      } else {
        const valueAt = at
        while (at < line.length && !/[ \t\n"'=<>`]/.test(line[at] ?? "")) {
          at++
        }
        if (at === valueAt) {
          return false
        }
      }
    }
  }
  while (at < line.length && (line[at] === " " || line[at] === "\t")) {
    at++
  }
  return at === line.length
}

/**
 * How a line starts an HTML block, and what ends it: a closing marker, or `""` for a block the
 * CommonMark rules end at a blank line.
 */
function htmlKind(line: string) {
  const raw = HTML_RAW ?? (HTML_RAW = /^ {0,3}<(script|pre|style|textarea)(?:\s|>|$)/i)
  const rawMatch = raw.exec(line)
  if (rawMatch) {
    return {
      end: `</${(rawMatch[1] ?? "").toLowerCase()}>`,
      insensitive: true,
      interrupt: true,
    }
  }
  if (/^ {0,3}<!--/.test(line)) {
    return { end: "-->", insensitive: false, interrupt: true }
  }
  if (/^ {0,3}<\?/.test(line)) {
    return { end: "?>", insensitive: false, interrupt: true }
  }
  if (/^ {0,3}<!\[CDATA\[/.test(line)) {
    return { end: "]]>", insensitive: false, interrupt: true }
  }
  if (/^ {0,3}<![A-Za-z]/.test(line)) {
    return { end: ">", insensitive: false, interrupt: true }
  }
  const block =
    HTML_BLOCK ??
    (HTML_BLOCK =
      /^ {0,3}<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?:\s|\/?>|$)/i)
  if (block.test(line)) {
    return { end: "", insensitive: false, interrupt: true }
  }
  if (completeTag(line)) {
    // A complete tag on its own line starts a block, but cannot interrupt a paragraph.
    return { end: "", insensitive: false, interrupt: false }
  }
  return null
}

/**
 * The index of the `>` that closes the tag starting at `index`, or -1. A `>` inside quotes is
 * part of an attribute value, not the end of the tag.
 */
interface ScanTable {
  /** The next `>` at or after each index. */
  greater: Int32Array
  /** The `>` that closes a tag scanned from each index, or -1 when it has no unquoted close. */
  tagEnd: Int32Array
  /** The next `-->` at or after each index, or -1. */
  comment: Int32Array
}

/** The longest run of backticks at or after each index, so a fence that closes nowhere is skipped. */
function fencesFrom(source: string) {
  const widest = new Int32Array(source.length + 1)
  let run = 0
  for (let at = source.length - 1; at >= 0; at--) {
    run = source[at] === "`" ? run + 1 : 0
    const next = widest[at + 1] ?? 0
    widest[at] = run > next ? run : next
  }
  return widest
}

/** One pass over a source, so no `<` ever rescans the text after it. */
function scanTableOf(source: string) {
  const length = source.length
  const greater = new Int32Array(length + 1)
  const double = new Int32Array(length + 1)
  const single = new Int32Array(length + 1)
  const comment = new Int32Array(length + 1)
  greater[length] = -1
  double[length] = -1
  single[length] = -1
  comment[length] = -1
  for (let at = length - 1; at >= 0; at--) {
    const char = source[at] ?? ""
    greater[at] = char === ">" ? at : (greater[at + 1] ?? -1)
    double[at] = char === '"' ? at : (double[at + 1] ?? -1)
    single[at] = char === "'" ? at : (single[at + 1] ?? -1)
    comment[at] = source.startsWith("-->", at) ? at : (comment[at + 1] ?? -1)
  }
  // A tag's close from each index: the first `>` outside quotes, or -1 when a quote has no
  // partner. Jumping to a quote's partner makes the recurrence O(1) per position.
  const tagEnd = new Int32Array(length + 1)
  tagEnd[length] = -1
  for (let at = length - 1; at >= 0; at--) {
    const greaterHere = greater[at] ?? -1
    if (greaterHere < 0) {
      tagEnd[at] = -1
      continue
    }
    const doubleHere = double[at] ?? -1
    const singleHere = single[at] ?? -1
    let quote = -1
    let next: Int32Array | null = null
    if (
      doubleHere >= 0 &&
      doubleHere < greaterHere &&
      (singleHere < 0 || doubleHere < singleHere)
    ) {
      quote = doubleHere
      next = double
    } else if (singleHere >= 0 && singleHere < greaterHere) {
      quote = singleHere
      next = single
    }
    if (quote < 0 || next === null) {
      tagEnd[at] = greaterHere
      continue
    }
    const close = next[quote + 1] ?? -1
    tagEnd[at] = close < 0 ? -1 : (tagEnd[close + 1] ?? -1)
  }
  return { greater, tagEnd, comment }
}

/** The lowercased name of a tag's inside, or "" for a declaration, a comment or text. */
function tagName(inner: string) {
  const match = /^\/?([A-Za-z][A-Za-z0-9-]*)/.exec(inner)
  return match ? (match[1] ?? "").toLowerCase() : ""
}

/** Whether a tag's inside is a closing tag. */
function isClosingTag(inner: string) {
  return inner.startsWith("/")
}

/** HTML elements that have no closing tag. */
function isVoidTag(name: string) {
  return /^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/.test(name)
}

/** The names that have a closing tag somewhere in `source`, so an opening tag pairs with one. */
function closingNames(source: string) {
  const names = new Set<string>()
  let at = 0
  while (true) {
    const found = source.indexOf("</", at)
    if (found < 0) {
      return names
    }
    const name = tagName(source.slice(found + 1, Math.min(source.length, found + 34)))
    if (name) {
      names.add(name)
    }
    at = found + 2
  }
}

/** Whether `<` at `index` can start a tag, a comment, a declaration or a processing instruction. */
function startsTag(source: string, index: number) {
  const next = source[index + 1] ?? ""
  if (next === "!" || next === "?") {
    return true
  }
  if (/[A-Za-z]/.test(next)) {
    return true
  }
  return next === "/" && /[A-Za-z]/.test(source[index + 2] ?? "")
}

/** Whether a tag's inside starts with a tag name, a declaration, or a processing instruction. */
function isTag(inner: string) {
  return tagName(inner) !== "" || inner.startsWith("!") || inner.startsWith("?")
}

/** The text of a run of HTML: its tags dropped, and each `<br>` a line break. */
function plainHtml(source: string) {
  const closers = closingNames(source)
  let table: ScanTable | null = null
  let out = ""
  let index = 0
  while (index < source.length) {
    const char = source[index] ?? ""
    if (char !== "<") {
      out += char
      index++
      continue
    }
    table ??= scanTableOf(source)
    if (source.startsWith("<!--", index)) {
      const close = table.comment[index + 4] ?? -1
      if (close < 0) {
        // An unterminated comment: the rest is comment text, as before.
        index = source.length
        continue
      }
      index = close + 3
      continue
    }
    if (!startsTag(source, index)) {
      out += char
      index++
      continue
    }
    const close = table.tagEnd[index + 1] ?? -1
    if (close < 0) {
      out += char
      index++
      continue
    }
    const inner = source.slice(index + 1, close)
    if (!isTag(inner)) {
      out += char
      index++
      continue
    }
    const name = tagName(inner)
    if (name === "br" && !isClosingTag(inner)) {
      out += "\n"
    } else if (
      isClosingTag(inner) ||
      inner.startsWith("!") ||
      inner.startsWith("?") ||
      isVoidTag(name) ||
      inner.trimEnd().endsWith("/") ||
      closers.has(name)
    ) {
      // A tag this text pairs with, or one that needs no pair: drop it.
    } else {
      // An unpaired opening tag is literal text, as in `a <b> c` or `a<b>c`.
      out += source.slice(index, close + 1)
    }
    index = close + 1
  }
  return out
}

function isAlphanumeric(char: string) {
  return /[\p{L}\p{N}]/u.test(char)
}

// How deep a link address's parentheses may nest, and how long a title's quote may run.
const MAX_LINK_DEPTH = 32
const MAX_TITLE = 4096

/** Whether a backslash escapes `char`: ASCII punctuation only. */
function isEscapable(char: string) {
  return /[!-/:-@[-`{-~]/.test(char)
}

function isLineSpace(char: string) {
  return char === " " || char === "\t"
}

/** `raw` with each backslash before ASCII punctuation removed. */
function unescaped(raw: string) {
  return raw.includes("\\") ? raw.replace(/\\([!-/:-@[-`{-~])/g, "$1") : raw
}

/**
 * `raw` without a title quoted at its end, which an address whose parentheses don't balance can
 * carry after its whitespace. Scanned back from the end, so a run of whitespace costs its own
 * length once instead of once per position in it.
 */
function untitled(raw: string) {
  if (!raw.endsWith('"')) {
    return raw
  }
  const open = raw.lastIndexOf('"', raw.length - 2)
  if (open < 1) {
    return raw
  }
  let cut = open
  while (cut > 0 && /\s/.test(raw[cut - 1] ?? "")) {
    cut--
  }
  return cut < open ? raw.slice(0, cut) : raw
}

/** Whether a backslash at `floor` or later escapes the character at `at`. */
function escapedAt(source: string, at: number, floor: number) {
  let slashes = 0
  let before = at - 1
  while (before > floor && source[before] === "\\") {
    slashes++
    before--
  }
  return slashes % 2 === 1
}

/**
 * The index of the `)` that ends a link whose title starts at the whitespace at `at`, or -1.
 * A quoted title stops at its quote, so parentheses in it don't nest, and a quote that runs
 * past `MAX_TITLE` characters isn't a title. The search for each closer is cached on `ahead`,
 * so `source` is scanned at most once per closer however many openers carry a title.
 */
function titleEndAt(source: string, at: number, ahead: Ahead) {
  let open = at
  while (isLineSpace(source[open] ?? "")) {
    open++
  }
  const kind = source[open] ?? ""
  if (kind !== '"' && kind !== "'" && kind !== "(") {
    return -1
  }
  const spot = titleSpot(ahead, kind)
  const limit = open + MAX_TITLE
  let from = open + 1
  while (from < limit) {
    const end = spotAt(spot, source, from)
    if (end < 0 || end >= limit) {
      return -1
    }
    if (!escapedAt(source, end, open)) {
      let after = end + 1
      while (isLineSpace(source[after] ?? "")) {
        after++
      }
      return source[after] === ")" ? after : -1
    }
    from = end + 1
  }
  return -1
}

interface LinkParts {
  text: string
  url: string
  end: number
}

/**
 * The `>` closing an address in `<...>` at `start`, or -1. An angle destination ends at the
 * first `>`; an escaped `>` isn't the close, and a newline or an unescaped `<` ends it without
 * a close, so the scan never runs past the link.
 */
function angleCloseAt(source: string, start: number) {
  for (let at = start + 1; at < source.length; at++) {
    const char = source[at] ?? ""
    if (char === "\\" && isEscapable(source[at + 1] ?? "")) {
      at++
      continue
    }
    if (char === ">") {
      return at
    }
    if (char === "<" || char === "\n") {
      return -1
    }
  }
  return -1
}

/**
 * A link's address from `start`: balanced parentheses nest, an escaped punctuation character is
 * literal, and a title after whitespace is dropped. An address whose parentheses don't balance
 * ends at the first `)`. An address in `<...>` loses its brackets when only a title or nothing
 * follows its `>`; its parentheses are text. An address with no `)` at or after it ends nothing,
 * so it stops there.
 */
function addressAt(source: string, start: number, ahead: Ahead) {
  if (start === ahead.failedAddress) {
    return null
  }
  ahead.paren ??= spotOf(")")
  const paren = spotAt(ahead.paren, source, start)
  if (paren < 0) {
    ahead.failedAddress = start
    return null
  }
  if (source[start] === "<") {
    const close = angleCloseAt(source, start)
    if (close >= 0) {
      let after = close + 1
      while (isLineSpace(source[after] ?? "")) {
        after++
      }
      let end = source[after] === ")" ? after : -1
      if (end < 0 && after > close + 1) {
        end = titleEndAt(source, close + 1, ahead)
      }
      if (end >= 0) {
        return { url: unescaped(source.slice(start + 1, close).trim()), end }
      }
    }
  }
  let depth = 0
  let title = -1
  let end = -1
  for (let at = start; at < source.length; at++) {
    const char = source[at] ?? ""
    if (char === "\\" && isEscapable(source[at + 1] ?? "")) {
      at++
      continue
    }
    if (char === "(") {
      depth++
      if (depth > MAX_LINK_DEPTH) {
        break
      }
      continue
    }
    if (char === ")") {
      if (depth === 0) {
        end = at
        break
      }
      depth--
      continue
    }
    // A title opens at the start of a run of whitespace outside the address's parentheses.
    if (depth === 0 && isLineSpace(char) && (at === start || !isLineSpace(source[at - 1] ?? ""))) {
      const titled = titleEndAt(source, at, ahead)
      if (titled >= 0) {
        title = at
        end = titled
        break
      }
    }
  }
  let value: string
  if (end < 0) {
    end = paren
    value = untitled(source.slice(start, end).trim())
  } else {
    value = source.slice(start, title < 0 ? end : title).trim()
  }
  return { url: unescaped(value), end }
}

/**
 * A search for one character, remembered between calls: no `char` lies in `[from, at)`, and `at`
 * is the first one at or after `from`, or the end of the text when it has none.
 */
interface Spot {
  char: string
  from: number
  at: number
}

/**
 * The searches the openers of one text share: the `]` that ends a label, the `)` that ends an
 * address, the two quotes a title can close with, and the address that found no link. A text
 * with no address behind its brackets never makes the searches for them.
 */
interface Ahead {
  label: Spot
  paren: Spot | null
  quote: Spot | null
  apostrophe: Spot | null
  failedAddress: number
}

/** A fresh search for `char`, which has read nothing yet. */
function spotOf(char: string) {
  return { char, from: -1, at: -1 }
}

/** Fresh searches for the openers of a text, the labels' one already made. */
function aheads() {
  const ahead: Ahead = {
    label: spotOf("]"),
    paren: null,
    quote: null,
    apostrophe: null,
    failedAddress: -1,
  }
  return ahead
}

/** The search for the closer of a title that opens with `kind`, made the first time it's asked. */
function titleSpot(ahead: Ahead, kind: string) {
  if (kind === "(") {
    ahead.paren ??= spotOf(")")
    return ahead.paren
  }
  if (kind === '"') {
    ahead.quote ??= spotOf('"')
    return ahead.quote
  }
  ahead.apostrophe ??= spotOf("'")
  return ahead.apostrophe
}

/**
 * The first `spot.char` at or after `at`, or -1. A place the window covers is answered at once,
 * and one before it only reads the text in between, so the text is searched once in all however
 * many openers ask.
 */
function spotAt(spot: Spot, source: string, at: number) {
  if (spot.from >= 0 && at >= spot.from && at <= spot.at) {
    return spot.at < source.length ? spot.at : -1
  }
  if (spot.from >= 0 && at < spot.from) {
    const floor = spot.from
    let found = at
    while (found < floor && source[found] !== spot.char) {
      found++
    }
    spot.from = at
    if (found < floor) {
      spot.at = found
    }
    return spot.at < source.length ? spot.at : -1
  }
  spot.from = at
  spot.at = source.indexOf(spot.char, at)
  if (spot.at >= 0) {
    return spot.at
  }
  spot.at = source.length
  return -1
}

/**
 * A link at `open`, a `[`, whose text runs to the `]` at `label`: its text, its address, and the
 * index of the `)` that ends it. Only a `(` right after that `]` makes the link.
 */
function linkAt(source: string, open: number, label: number, ahead: Ahead) {
  if (source[label + 1] !== "(") {
    return null
  }
  const address = addressAt(source, label + 2, ahead)
  return address
    ? { text: source.slice(open + 1, label), url: address.url, end: address.end }
    : null
}

/**
 * Draws a link or image: its text links to the address, and the address follows in muted text.
 * With no text, the address is the linked text. A `#fragment` has no target.
 */
function emitLink(link: LinkParts, flags: number, out: Piece[], depth: number) {
  const { text: label, url } = link
  const linked = url !== "" && !url.startsWith("#")
  if (label === "") {
    if (url) {
      out.push(
        linked ? { text: url, flags: flags | LINK, url } : { text: url, flags: flags | LINK },
      )
    }
    return
  }
  const first = out.length
  inline(label, flags | LINK, out, depth + 1)
  if (!linked) {
    return
  }
  for (let at = first; at < out.length; at++) {
    const piece = out[at]
    if (piece) {
      piece.url = url
    }
  }
  if (url !== label) {
    out.push({ text: ` (${url})`, flags: flags | MUTED })
  }
}

/**
 * The inline parts of a paragraph: code spans, strong and emphasis with `*` or `_`, `~~`
 * strikethrough, links and autolinks, and backslash escapes. What doesn't close is text.
 * Nesting is capped: deeper text shows as it is, so hostile input cannot exhaust the stack.
 */
function inline(source: string, flags: number, out: Piece[], depth = 0) {
  if (depth >= MAX_INLINE_DEPTH) {
    if (source) {
      out.push({ text: source, flags })
    }
    return
  }
  const ahead = aheads()
  let closers: Set<string> | null = null
  let table: ScanTable | null = null
  let plain = ""
  let fences: Int32Array | null = null
  const flush = () => {
    if (plain) {
      out.push({ text: plain, flags })
      plain = ""
    }
  }
  // Where the search for each marker's closer stopped: `*`, `_` and `~`, with a run of one,
  // two or three. Openers come in order, so a search resumes at its cursor instead of
  // retesting the candidates that couldn't close; an opener that can't close leaves its
  // cursor at the end, where every opener after it looks and stops. Without this, an unclosed
  // opener rescans the rest of the text, and many of them take squared time.
  let starOne = 0
  let starTwo = 0
  let starThree = 0
  let underOne = 0
  let underTwo = 0
  let underThree = 0
  let tildeTwo = 0

  /**
   * Where `char` repeated `run` times closes first at or after `from`, or -1: a closer follows
   * text, not a space, and for `_` doesn't follow a letter or digit. The search resumes at the
   * cursor for that marker, so no character is tested for the same marker twice.
   */
  function closerOf(char: string, run: number, from: number) {
    let found = 0
    if (char === "*") {
      found = run === 1 ? starOne : run === 2 ? starTwo : starThree
    } else if (char === "_") {
      found = run === 1 ? underOne : run === 2 ? underTwo : underThree
    } else {
      found = tildeTwo
    }
    let scan = found > from ? found : from
    const code = char.charCodeAt(0)
    const last = source.length - run
    let close = -1
    for (; scan <= last; scan++) {
      let matched = 0
      while (matched < run && source.charCodeAt(scan + matched) === code) {
        matched++
      }
      if (matched < run || (source[scan - 1] ?? "").trim() === "") {
        continue
      }
      if (
        (char === "_" && isAlphanumeric(source[scan + run] ?? " ")) ||
        source[scan + run] === char
      ) {
        continue
      }
      close = scan
      break
    }
    const at = close < 0 ? source.length : close + 1
    if (char === "*") {
      if (run === 1) {
        starOne = at
      } else if (run === 2) {
        starTwo = at
      } else {
        starThree = at
      }
    } else if (char === "_") {
      if (run === 1) {
        underOne = at
      } else if (run === 2) {
        underTwo = at
      } else {
        underThree = at
      }
    } else {
      tildeTwo = at
    }
    return close
  }

  let index = 0
  while (index < source.length) {
    const char = source[index] ?? ""
    if (char === "\\" && index + 1 < source.length && /[!-/:-@[-`{-~]/.test(source[index + 1])) {
      plain += source[index + 1]
      index += 2
      continue
    }
    if (char === "`") {
      let run = 1
      while (source[index + run] === "`") {
        run++
      }
      const from = index + run
      let close = -1
      if (fences === null || (fences[from] ?? 0) >= run) {
        let at = source.indexOf("`", from)
        while (at >= 0) {
          let length = 1
          while (source[at + length] === "`") {
            length++
          }
          if (length >= run) {
            close = at
            break
          }
          at = source.indexOf("`", at + length)
        }
      }
      if (close > 0) {
        flush()
        let code = source.slice(from, close)
        if (code.length > 2 && code.startsWith(" ") && code.endsWith(" ")) {
          code = code.slice(1, -1)
        }
        out.push({ text: code, flags: flags | CODE })
        index = close + run
        continue
      }
      fences ??= fencesFrom(source)
      plain += source.slice(index, from)
      index += run
      continue
    }
    if (char === "*" || char === "_" || char === "~") {
      let run = 1
      while (source[index + run] === char && run < 3) {
        run++
      }
      const before = index > 0 ? source[index - 1] : " "
      const after = source[index + run] ?? " "
      // `_` inside a word, like snake_case, is text; so is a marker before a space.
      const opens =
        after.trim() !== "" &&
        !(char === "_" && isAlphanumeric(before)) &&
        !(char === "~" && run !== 2)
      if (opens) {
        const close = closerOf(char, run, index + run)
        if (close > 0) {
          flush()
          const added =
            char === "~" ? STRIKE : run === 1 ? EMPHASIS : run === 2 ? STRONG : STRONG | EMPHASIS
          inline(source.slice(index + run, close), flags | added, out, depth + 1)
          index = close + run
          continue
        }
      }
      plain += char.repeat(run)
      index += run
      continue
    }
    if (char === "[" || (char === "!" && source[index + 1] === "[")) {
      const open = char === "[" ? index : index + 1
      const label = spotAt(ahead.label, source, open + 1)
      const link = label >= 0 ? linkAt(source, open, label, ahead) : null
      if (link) {
        flush()
        emitLink(link, flags, out, depth)
        index = link.end + 1
        continue
      }
    }
    if (char === "<") {
      table ??= scanTableOf(source)
      if (source.startsWith("<!--", index)) {
        const close = table.comment[index + 4] ?? -1
        if (close >= 0) {
          index = close + 3
          continue
        }
      }
      if (!startsTag(source, index)) {
        plain += char
        index++
        continue
      }
      // An autolink runs to the first `>`, so an apostrophe in its URL is not a quote.
      const plainEnd = table.greater[index + 1] ?? -1
      const candidate = plainEnd > 0 ? source.slice(index + 1, plainEnd) : ""
      if (/^[a-z][a-z0-9+.-]*:[^\s<>]+$/i.test(candidate)) {
        flush()
        out.push({ text: candidate, flags: flags | LINK, url: candidate })
        index = plainEnd + 1
        continue
      }
      const end = table.tagEnd[index + 1] ?? -1
      if (end >= 0) {
        const inner = source.slice(index + 1, end)
        if (isTag(inner)) {
          const name = tagName(inner)
          closers ??= closingNames(source)
          if (name === "br" && !isClosingTag(inner)) {
            flush()
            out.push({ text: "\n", flags })
          } else if (
            isClosingTag(inner) ||
            inner.startsWith("!") ||
            inner.startsWith("?") ||
            isVoidTag(name) ||
            inner.trimEnd().endsWith("/") ||
            closers.has(name)
          ) {
            // A tag this text pairs with, or one that needs no pair: drop it.
          } else {
            // An unpaired opening tag is literal text, as in `a <b> c` or `a<b>c`.
            plain += source.slice(index, end + 1)
          }
          index = end + 1
          continue
        }
      }
    }
    plain += char
    index++
  }
  flush()
}

/** A paragraph's lines as one text: soft breaks are spaces, a hard break is a line of its own. */
function paragraphs(lines: readonly string[]) {
  const parts: string[] = []
  let current: string[] = []
  for (const line of lines) {
    const hard = line.endsWith("  ") || line.endsWith("\\")
    const content = line.trim().replace(/\\$/, "")
    if (current.length > 0 || content !== "") {
      current.push(content)
    }
    if (hard) {
      parts.push(current.join(" "))
      current = []
    }
  }
  if (current.length > 0) {
    parts.push(current.join(" "))
  }
  return parts
}

/**
 * Turns Markdown into rows of styled text that fit a width, for a chat's messages or a document.
 * It reads what agents write: paragraphs, headings, lists and task lists, quotes, code blocks,
 * tables, rules, and the inline code, strong, emphasis, strikethrough and links in them. A link
 * shows its address after its text. Each source is laid out once for each width it's drawn at.
 * Its styles come from `theme`: pass the frame's, `frame.theme`, to match the app.
 * @experimental
 */
/**
 * Shrinks columns until their sum fits `room`, keeping every column at or above its floor.
 * The old one-cell-at-a-time loop is equivalent to a water level `cap` plus a partial row of
 * the highest indices, computed here in O(columns * log(widest)) instead of O(columns^2).
 */
function fitWidths(widths: readonly number[], floors: readonly number[], room: number) {
  const totalAt = (cap: number) => {
    let total = 0
    for (let column = 0; column < widths.length; column++) {
      total += Math.max(floors[column], Math.min(widths[column], cap))
    }
    return total
  }
  let widest = 0
  for (const width of widths) {
    if (width > widest) {
      widest = width
    }
  }
  let cap = widest
  if (totalAt(widest) > room) {
    let low = 0
    let high = widest
    while (low < high) {
      const middle = Math.ceil((low + high) / 2)
      if (totalAt(middle) <= room) {
        low = middle
      } else {
        high = middle - 1
      }
    }
    cap = low
  }
  const out = widths.map((width, column) => Math.max(floors[column], Math.min(width, cap)))
  let raised = Math.max(0, room - totalAt(cap))
  for (let column = out.length - 1; column >= 0 && raised > 0; column--) {
    if (widths[column] >= cap + 1 && floors[column] <= cap) {
      out[column] = cap + 1
      raised--
    }
  }
  return out
}

function createMarkdown(
  styles: Styles,
  theme: Theme = defaultTheme,
  options: MarkdownOptions = {},
) {
  const tableBorder = options.tables?.border ?? "box"
  const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/
  const RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/
  const QUOTE_LINE = /^ {0,3}> ?(.*)$/
  const ITEM = /^( {0,12})([-*+]|\d{1,9}[.)])(\s+(.*))?$/
  const TABLE_DIVIDER = /^\s*(?:\|\s*)?:?-+:?(?:\s*\|\s*:?-+:?)*(?:\s*\|\s*|\s*)$/
  const BULLETS = ["•", "◦", "▪"]

  const ids: number[] = []
  const inputs: StyleInput[] = []
  const cache = new Map<string, Line[]>()
  // The generation of the style tables the ids and the laid-out lines came from: tables that fill
  // start over, and every id from before the start is a style of another table.
  let styledGeneration = -1

  /** Drops the ids and the laid-out lines, which are of the tables that were there before. */
  function forgetStyles() {
    styledGeneration = styles.generation()
    ids.length = 0
    inputs.length = 0
    cache.clear()
  }

  /** Drops them when the style tables started over since they were read. */
  function readStyles() {
    if (styles.generation() !== styledGeneration) {
      forgetStyles()
    }
  }

  /** A piece's style: its flags', and its link, clickable where the terminal can. */
  function styleOf(flags: number, url: string | undefined = undefined) {
    readStyles()
    const known = ids[flags]
    if (known !== undefined) {
      return url ? styles.style(mergeStyles(inputs[flags] ?? {}, { link: url })) : known
    }
    let style: StyleInput = {
      bold: (flags & STRONG) !== 0,
      italic: (flags & EMPHASIS) !== 0,
      strikethrough: (flags & STRIKE) !== 0,
    }
    // The theme's roles over what the text is, the most specific last.
    if (flags & HEADING) {
      style = mergeStyles(style, theme.heading)
    }
    if (flags & ACCENT) {
      style = mergeStyles(style, theme.primary)
    }
    if (flags & CODE) {
      style = mergeStyles(style, theme.code)
    }
    if (flags & LINK) {
      style = mergeStyles(style, theme.link)
    }
    if (flags & MUTED) {
      style = mergeStyles(style, theme.muted)
    }
    const id = styles.style(style)
    ids[flags] = id
    inputs[flags] = style
    return url ? styles.style(mergeStyles(style, { link: url })) : id
  }

  /**
   * Lays pieces out in rows `columns` wide, breaking at spaces, beside Chinese and Japanese
   * characters, or in a word wider than a row.
   */
  function flow(pieces: readonly Piece[], columns: number) {
    const room = Math.max(1, columns)
    const lines: Line[] = []
    let line: Line = []
    let used = 0
    const add = (value: string, flags: number, url: string | undefined) => {
      const style = styleOf(flags, url)
      const last = line[line.length - 1]
      if (last && last.style === style) {
        last.text += value
      } else {
        line.push({ text: value, style })
      }
    }
    const next = () => {
      const last = line[line.length - 1]
      if (last) {
        last.text = last.text.trimEnd()
      }
      lines.push(line.filter((span) => span.text !== ""))
      line = []
      used = 0
    }
    const place = (value: string, flags: number, url: string | undefined) => {
      const width = widthOf(value)
      if (used + width > room && used > 0) {
        next()
      }
      if (width <= room) {
        add(value, flags, url)
        used += width
        return
      }
      // Wider than a row: broken between its characters, one row's slice at a time.
      const style = styleOf(flags, url)
      let at = 0
      let chunk = 0
      while (at < value.length) {
        const packed = clusterAt(value, at)
        const end = clusterEnd(packed)
        const cluster = clusterWidth(packed)
        if (used + cluster > room && used > 0) {
          if (at > chunk) {
            line.push({ text: value.slice(chunk, at), style })
          }
          next()
          chunk = at
        }
        used += cluster
        at = end
      }
      if (at > chunk) {
        line.push({ text: value.slice(chunk, at), style })
      }
    }
    for (const piece of pieces) {
      // A line break from an inline <br> is a hard break; within a segment, only a space, a
      // tab or a carriage return breaks a line, so a no-break space stays in its word.
      const segments = piece.text.split("\n")
      for (let segment = 0; segment < segments.length; segment++) {
        if (segment > 0) {
          next()
        }
        for (const word of (segments[segment] ?? "").split(/([ \t\r]+)/)) {
          if (!word) {
            continue
          }
          if (isBreakingSpace(word[0] ?? "")) {
            // A space where a row ends is dropped, and none starts a row.
            if (used > 0 && used + 1 <= room) {
              add(" ", piece.flags, piece.url)
              used += 1
            }
            continue
          }
          // A Chinese or Japanese word may break beside its characters; any other stays whole.
          let start = 0
          let at = 0
          let previous = ""
          while (at < word.length) {
            const packed = clusterAt(word, at)
            const end = clusterEnd(packed)
            const cluster = word.slice(at, end)
            if (start < at && breaksBetween(previous, cluster)) {
              place(word.slice(start, at), piece.flags, piece.url)
              start = at
            }
            previous = cluster
            at = end
          }
          if (start < at) {
            place(word.slice(start, at), piece.flags, piece.url)
          }
        }
      }
    }
    if (line.length || lines.length === 0) {
      next()
    }
    return lines
  }

  /** Puts `first` before the first row and `rest` before the others. */
  function prefixed(lines: Line[], first: Span, rest: Span) {
    const out: Line[] = []
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index]
      const row: Line = [index === 0 ? first : rest]
      for (let span = 0; span < line.length; span++) {
        row.push(line[span])
      }
      out.push(row)
    }
    return out
  }

  function table(rows: string[][], columns: number) {
    let count = 0
    for (const row of rows) {
      count = Math.max(count, row.length)
    }
    const pieces = rows.map((row, at) =>
      Array.from({ length: count }, (_, column) => {
        const out: Piece[] = []
        inline(row[column] ?? "", at === 0 ? STRONG : 0, out)
        return out
      }),
    )
    const widths: number[] = []
    for (let column = 0; column < count; column++) {
      let widest = 1
      for (const row of pieces) {
        const width = widthOf(row[column].map((piece) => piece.text).join(""))
        if (width > widest) {
          widest = width
        }
      }
      widths.push(widest)
    }
    const boxed = tableBorder === "box"
    // A wide cluster (CJK, emoji) cannot be narrower than its own columns: a column below that
    // would break the border alignment and let a wrapped row run past the table.
    const minimums = Array.from({ length: count }, (_, column) => {
      let minimum = 1
      for (const row of pieces) {
        const cellText = row[column].map((piece) => piece.text).join("")
        let at = 0
        while (at < cellText.length) {
          const packed = clusterAt(cellText, at)
          minimum = Math.max(minimum, clusterWidth(packed))
          at = clusterEnd(packed)
        }
      }
      return minimum
    })
    // A boxed cell gets one space on each side when the table has room for it, and the border
    // takes one column per column plus one. Open tables keep the ` │ ` separators only.
    let padding = boxed && columns >= 4 * count + 1 ? 1 : 0
    let room = boxed ? columns - (count + 1 + 2 * count * padding) : columns - 3 * (count - 1)
    const minimumTotal = minimums.reduce((sum, width) => sum + width, 0)
    if (boxed && padding > 0 && minimumTotal > room) {
      padding = 0
      room = columns - (count + 1)
    }
    // Too wide: shrink to a water level, keeping every column above its floor.
    const floors = boxed ? minimums : widths.map((width) => Math.min(3, width))
    const fitted = fitWidths(widths, floors, room)
    for (let column = 0; column < count; column++) {
      widths[column] = fitted[column] ?? widths[column]
    }
    const muted = styleOf(MUTED)
    const lines: Line[] = []
    const wrappedOf = (row: readonly (readonly Piece[])[]) =>
      row.map((cell, column) => flow(cell, widths[column]))
    if (!boxed) {
      pieces.forEach((row, at) => {
        const wrapped = wrappedOf(row)
        let height = 0
        for (const cell of wrapped) {
          if (cell.length > height) {
            height = cell.length
          }
        }
        for (let y = 0; y < height; y++) {
          const line: Line = []
          wrapped.forEach((cell, column) => {
            if (column > 0) {
              line.push({ text: " │ ", style: muted })
            }
            const spans = cell[y] ?? []
            append(line, spans)
            const used = widthOf(spans.map((span) => span.text).join(""))
            if (column < count - 1) {
              line.push({ text: " ".repeat(Math.max(0, widths[column] - used)), style: 0 })
            }
          })
          lines.push(line)
        }
        if (at === 0) {
          lines.push([{ text: widths.map((width) => "─".repeat(width)).join("─┼─"), style: muted }])
        }
      })
      return lines
    }
    const rule = (left: string, join: string, right: string) => {
      const line: Line = [{ text: left, style: muted }]
      widths.forEach((width, column) => {
        line.push({ text: "─".repeat(width + 2 * padding), style: muted })
        line.push({ text: column === count - 1 ? right : join, style: muted })
      })
      return line
    }
    const body = (row: readonly (readonly Piece[])[]) => {
      const wrapped = wrappedOf(row)
      let height = 1
      for (const cell of wrapped) {
        if (cell.length > height) {
          height = cell.length
        }
      }
      for (let y = 0; y < height; y++) {
        const line: Line = [{ text: "│", style: muted }]
        wrapped.forEach((cell, column) => {
          if (padding) {
            line.push({ text: " ", style: 0 })
          }
          const spans = cell[y] ?? []
          append(line, spans)
          const used = widthOf(spans.map((span) => span.text).join(""))
          line.push({ text: " ".repeat(Math.max(0, widths[column] - used + padding)), style: 0 })
          line.push({ text: "│", style: muted })
        })
        lines.push(line)
      }
    }
    lines.push(rule("┌", "┬", "┐"))
    body(pieces[0] ?? [])
    lines.push(rule("├", "┼", "┤"))
    for (let at = 1; at < pieces.length; at++) {
      body(pieces[at] ?? [])
      if (at < pieces.length - 1) {
        lines.push(rule("├", "┼", "┤"))
      }
    }
    lines.push(rule("└", "┴", "┘"))
    return lines
  }

  function code(lines: readonly string[], columns: number) {
    const out: Line[] = []
    const style = styleOf(CODE)
    for (const line of lines) {
      const expanded = line.replace(/\t/g, "  ")
      if (!expanded) {
        out.push([])
        continue
      }
      // Code keeps its spaces: it's broken between characters, never at them.
      let start = 0
      let used = 0
      let at = 0
      while (at < expanded.length) {
        const packed = clusterAt(expanded, at)
        const width = clusterWidth(packed)
        if (used + width > Math.max(1, columns) && used > 0) {
          out.push([{ text: expanded.slice(start, at), style }])
          start = at
          used = 0
        }
        used += width
        at = clusterEnd(packed)
      }
      out.push([{ text: expanded.slice(start), style }])
    }
    return out
  }

  function blocks(
    source: readonly string[],
    columns: number,
    depth: number,
    nesting = depth,
  ): Line[] {
    const out: Line[] = []
    if (nesting >= MAX_NESTING) {
      // Lay the rest out as text, markers and all, so the words still show.
      for (const part of paragraphs(source)) {
        const pieces: Piece[] = []
        inline(part, 0, pieces)
        append(out, flow(pieces, columns))
      }
      return out
    }
    // Blocks are a blank row apart; inside a list item, only where the source had a blank line.
    let blank = false
    const gap = () => {
      if (out.length && (depth === 0 || blank)) {
        out.push([])
      }
      blank = false
    }
    let index = 0
    while (index < source.length) {
      const line = source[index] ?? ""
      if (!line.trim()) {
        blank = true
        index++
        continue
      }
      const fence = FENCE.exec(line)
      if (fence) {
        const marker = fence[1] ?? ""
        const body: string[] = []
        index++
        while (index < source.length && !(source[index] ?? "").trim().startsWith(marker)) {
          body.push(source[index] ?? "")
          index++
        }
        index++
        gap()
        append(
          out,
          prefixed(code(body, columns - 2), { text: "  ", style: 0 }, { text: "  ", style: 0 }),
        )
        continue
      }
      const html = htmlKind(line)
      if (html) {
        gap()
        const parts = [line]
        index++
        const end = html.insensitive ? html.end.toLowerCase() : html.end
        const ends = (value: string) =>
          html.end !== "" &&
          (html.insensitive ? value.toLowerCase().includes(end) : value.includes(end))
        if (html.end) {
          // Each line is checked once, never the whole block again, so a long block stays linear.
          let closed = ends(line)
          while (!closed && index < source.length) {
            const next = source[index] ?? ""
            parts.push(next)
            index++
            closed = ends(next)
          }
        } else {
          while (index < source.length && (source[index] ?? "").trim()) {
            parts.push(source[index] ?? "")
            index++
          }
        }
        const plain = plainHtml(parts.join(" ")).trim()
        if (plain) {
          // An HTML block is raw: its text is not Markdown, so it is laid out as it is.
          append(out, flow([{ text: plain, flags: 0 }], columns))
        }
        continue
      }
      const heading = headingOf(line)
      if (heading) {
        gap()
        const pieces: Piece[] = []
        inline(heading.text, HEADING | (heading.level === 1 ? ACCENT : 0), pieces)
        append(out, flow(pieces, columns))
        index++
        continue
      }
      if (RULE.test(line)) {
        gap()
        out.push([{ text: "─".repeat(Math.max(1, columns)), style: styleOf(MUTED) }])
        index++
        continue
      }
      if (QUOTE_LINE.test(line)) {
        const body: string[] = []
        while (index < source.length && (source[index] ?? "").trim()) {
          const quoted = QUOTE_LINE.exec(source[index] ?? "")
          body.push(quoted ? (quoted[1] ?? "") : (source[index] ?? ""))
          index++
        }
        gap()
        const bar = { text: "│ ", style: styleOf(MUTED) }
        const inner = blocks(body, columns - 2, depth, nesting + 1).map((row) =>
          row.map((span) => ({
            text: span.text,
            style: span.style === 0 ? styleOf(MUTED) : span.style,
          })),
        )
        append(out, prefixed(inner, bar, bar))
        continue
      }
      const item = ITEM.exec(line)
      if (item) {
        gap()
        const indent = (item[1] ?? "").length
        const kind = kindOf(item[2] ?? "")
        const same = (found: RegExpExecArray | null) =>
          found !== null && (found[1] ?? "").length === indent && kindOf(found[2] ?? "") === kind
        // The items of one list, each with the lines indented under it.
        while (index < source.length) {
          const current = ITEM.exec(source[index] ?? "")
          if (!current || !same(current)) {
            break
          }
          const ordered = /\d/.test(current[2] ?? "")
          let content = current[4] ?? ""
          let marker = ordered ? (current[2] ?? "") : (BULLETS[depth % BULLETS.length] ?? "•")
          const task = /^\[([ xX])\]\s+/.exec(content)
          if (task) {
            marker = (task[1] ?? "") === " " ? "☐" : "☑"
            content = content.slice((task[0] ?? "").length)
          }
          const body = [content]
          const under = indent + (current[2] ?? "").length + 1
          index++
          while (index < source.length) {
            const next = source[index] ?? ""
            const spaces = next.length - next.trimStart().length
            if (next.trim() && spaces < under && (ITEM.test(next) || spaces <= indent)) {
              break
            }
            if (!next.trim()) {
              // A blank line ends the list unless an indented line comes after it.
              const after = source[index + 1] ?? ""
              if (!after.trim() || after.length - after.trimStart().length < under) {
                break
              }
            }
            body.push(next.slice(Math.min(spaces, under)))
            index++
          }
          const width = widthOf(marker) + 1
          const inner = blocks(body, columns - width, depth + 1, nesting + 1)
          append(
            out,
            prefixed(
              inner,
              { text: `${marker} `, style: styleOf(MUTED) },
              { text: " ".repeat(width), style: 0 },
            ),
          )
          while (index < source.length && !(source[index] ?? "").trim()) {
            if (!same(ITEM.exec(source[index + 1] ?? ""))) {
              break
            }
            index++
          }
        }
        continue
      }
      if (line.includes("|") && TABLE_DIVIDER.test(source[index + 1] ?? "")) {
        const rows = [cellsOf(line)]
        index += 2
        while (
          index < source.length &&
          (source[index] ?? "").includes("|") &&
          (source[index] ?? "").trim()
        ) {
          rows.push(cellsOf(source[index] ?? ""))
          index++
        }
        gap()
        append(out, table(rows, columns))
        continue
      }
      // A paragraph: up to a blank line, or a line that starts another block.
      const body = [line]
      index++
      while (index < source.length) {
        const next = source[index] ?? ""
        if (
          !next.trim() ||
          FENCE.test(next) ||
          headingOf(next) !== null ||
          QUOTE_LINE.test(next) ||
          RULE.test(next) ||
          ITEM.test(next) ||
          htmlKind(next)?.interrupt === true
        ) {
          break
        }
        body.push(next)
        index++
      }
      gap()
      for (const part of paragraphs(body)) {
        const pieces: Piece[] = []
        inline(part, 0, pieces)
        append(out, flow(pieces, columns))
      }
    }
    return out
  }

  /** One layout of `source`, `columns` wide. */
  function layoutOf(source: string, columns: number) {
    return blocks(source.replace(/\r\n?/g, "\n").split("\n"), Math.max(4, columns), 0)
  }

  return {
    /** The rows `source` takes `columns` wide. Laid out once for each source and width. */
    lines: (source: string, columns: number) => {
      readStyles()
      const key = `${columns}\n${source}`
      const known = cache.get(key)
      if (known) {
        return known
      }
      const started = styles.generation()
      let lines = layoutOf(source, columns)
      // Text that fills the table while it is laid out holds ids from before the start for its
      // first spans: laid out again, against the table that's there now, so no row mixes two.
      if (styles.generation() !== started) {
        forgetStyles()
        lines = layoutOf(source, columns)
      }
      // Old layouts go once there are many: after a resize, every message is laid out again.
      if (cache.size >= 2000) {
        cache.clear()
      }
      cache.set(key, lines)
      return lines
    },
  }
}

/**
 * Draws rows of styled text in a rect, from row `offset` of them: what `createMarkdown` lays out.
 * @experimental
 */
function drawLines(frame: Frame, rect: Rect, lines: readonly Line[], offset = 0) {
  for (let row = 0; row < rect.rows && offset + row < lines.length; row++) {
    let x = rect.x
    for (const span of lines[offset + row]) {
      x = text(frame, x, rect.y + row, span.text, span.style, rect)
    }
  }
}

export {
  createMarkdown,
  drawLines,
  type Line,
  type MarkdownOptions,
  type MarkdownTableOptions,
  type Span,
}
