import type { StyleInput } from "../cells/style.ts"
import type { Frame } from "./frame.ts"

/**
 * The styles components, prompts and Markdown draw with, by what they mean. Each is a style, so
 * a role can be a color, bold, or both.
 * @experimental
 */
interface Theme {
  /** What asks or acts now: a prompt's mark, a spinner, a progress bar, a top heading. */
  primary: StyleInput
  /** What's done: an answered prompt, a finished spinner. */
  success: StyleInput
  /** What failed or is wrong: a canceled prompt, an answer that doesn't check out. */
  destructive: StyleInput
  /** What's secondary: placeholders, hints, scroll tracks, rules, list markers. */
  muted: StyleInput
  /** The item the keys are on, in a focused list. */
  highlight: StyleInput
  /** The item that's chosen. */
  selected: StyleInput
  /** Inline code and code blocks. */
  code: StyleInput
  /** Links. */
  link: StyleInput
  /** Headings. */
  heading: StyleInput
  /** A dialog's border. */
  border: StyleInput
  /** Text that matches a search. */
  match: StyleInput
  /** What can't be used now: a disabled control or its label. */
  disabled: StyleInput
  /** What the pointer is over. */
  hover: StyleInput
  /** What's being pressed, or is the current one of a set. */
  active: StyleInput
  /** What needs attention without having failed. */
  warning: StyleInput
  /** What's worth knowing: a hint or a count. */
  info: StyleInput
  /** The background of a chosen row or cell, under its text. */
  selection: StyleInput
  /** The border of the part with the focus. */
  focusBorder: StyleInput
  /**
   * The background of what's raised: a field, a button, the row a list will come back to.
   * `"auto"`, as `defaultTheme` has it, is a tint of the terminal's background once the terminal
   * says what that is, and nothing until then. A style is the app's own, on any terminal. Left
   * out, there is none.
   */
  surface?: StyleInput | "auto"
}

/**
 * The theme an app draws with unless it's given one. Its colors are the terminal's own palette,
 * so they follow the terminal's light or dark theme. Spread it to change a role:
 * `{ ...defaultTheme, primary: { fg: "#ff5f00", bold: true } }`.
 * @experimental
 */
const defaultTheme: Theme = {
  primary: { fg: 6, bold: true },
  success: { fg: 2, bold: true },
  destructive: { fg: 1, bold: true },
  muted: { dim: true },
  // Inverse, so the text takes the terminal's own background: readable on light and dark.
  highlight: { fg: 6, inverse: true },
  selected: { bold: true },
  code: { fg: 3 },
  link: { fg: 4, underline: true },
  heading: { bold: true },
  border: {},
  match: { fg: 0, bg: 3 },
  disabled: { dim: true },
  hover: { underline: true },
  active: { fg: 6, bold: true, underline: true },
  warning: { fg: 3, bold: true },
  info: { fg: 4 },
  selection: { bg: 8 },
  focusBorder: { fg: 6, bold: true },
  surface: "auto",
}

/**
 * The theme apps drew with before this look: an inverse highlight and a bold open tab. Pass it as
 * `theme`, or the whole look with `classic`.
 * @experimental
 */
const classicTheme: Theme = {
  // The roles both looks share, kept as one object each: only the three below differ.
  primary: defaultTheme.primary,
  success: defaultTheme.success,
  destructive: defaultTheme.destructive,
  muted: defaultTheme.muted,
  highlight: { inverse: true },
  selected: defaultTheme.selected,
  code: defaultTheme.code,
  link: defaultTheme.link,
  heading: defaultTheme.heading,
  border: defaultTheme.border,
  match: defaultTheme.match,
  disabled: defaultTheme.disabled,
  hover: defaultTheme.hover,
  active: { bold: true },
  warning: defaultTheme.warning,
  info: defaultTheme.info,
  selection: defaultTheme.selection,
  focusBorder: defaultTheme.focusBorder,
}

/**
 * One style over another: each of `over`'s settings takes the place of `under`'s.
 * @experimental
 */
function mergeStyles(under: StyleInput, over: StyleInput) {
  return {
    fg: over.fg ?? under.fg,
    bg: over.bg ?? under.bg,
    bold: over.bold ?? under.bold,
    dim: over.dim ?? under.dim,
    italic: over.italic ?? under.italic,
    underline: over.underline ?? under.underline,
    inverse: over.inverse ?? under.inverse,
    strikethrough: over.strikethrough ?? under.strikethrough,
    link: over.link ?? under.link,
  }
}

/**
 * An instance's `style` over what a part draws with. Its settings take the place of the part's,
 * except a background the part sets itself, such as a highlight's or a selection's: that stays,
 * so a list on a colored surface still shows where it is.
 */
/**
 * A role under the focus highlight: the highlight's settings win, and the result is never dim
 * unless the highlight itself is, so a dim role such as `muted` cannot dim the highlight's own
 * background and text.
 * @internal
 */
function focusStyle(role: StyleInput, highlight: StyleInput): StyleInput {
  return {
    fg: highlight.fg ?? role.fg,
    bg: highlight.bg ?? role.bg,
    bold: highlight.bold ?? role.bold,
    dim: highlight.dim ?? false,
    italic: highlight.italic ?? role.italic,
    underline: highlight.underline ?? role.underline,
    inverse: highlight.inverse ?? role.inverse,
    strikethrough: highlight.strikethrough ?? role.strikethrough,
    link: highlight.link ?? role.link,
  }
}

function instanceStyle(part: StyleInput, instance: StyleInput) {
  // One literal in one key order: the background is the part's when it sets one, and every
  // other setting is the instance's. Never create the style and then change a field.
  return {
    fg: instance.fg ?? part.fg,
    bg: part.bg ?? instance.bg,
    bold: instance.bold ?? part.bold,
    dim: instance.dim ?? part.dim,
    italic: instance.italic ?? part.italic,
    underline: instance.underline ?? part.underline,
    inverse: instance.inverse ?? part.inverse,
    strikethrough: instance.strikethrough ?? part.strikethrough,
    link: instance.link ?? part.link,
  }
}

// The most a channel's hex digits can hold, by how many there are: 15, 255, 4095 or 65535.
const CHANNEL_MOST = [15, 255, 4095, 65535]

/** A channel as two hex digits. Written by hand so a binary needs no padding runtime. */
function hexByte(value: number) {
  const hex = Math.round(value).toString(16)
  return hex.length < 2 ? `0${hex}` : hex
}

/** A hex digit's value, in either case, or -1 when the character isn't one. */
function hexDigit(code: number) {
  if (code >= 48 && code <= 57) {
    return code - 48
  }
  if (code >= 97 && code <= 102) {
    return code - 87
  }
  if (code >= 65 && code <= 70) {
    return code - 55
  }
  return -1
}

/** A channel as one to four hex digits, as 0 to 255, or -1 when the digits aren't that. */
function channel(reply: string, from: number, to: number) {
  const digits = to - from
  if (digits < 1 || digits > 4) {
    return -1
  }
  let value = 0
  for (let index = from; index < to; index++) {
    const digit = hexDigit(reply.charCodeAt(index))
    if (digit < 0) {
      return -1
    }
    value = value * 16 + digit
  }
  const most = CHANNEL_MOST[digits - 1]!
  return Math.round((value / most) * 255)
}

/**
 * A terminal's background as `#rrggbb`, from its answer about it, `11;rgb:1e1e/1e1e/2e2e`. Null
 * when it isn't that answer.
 */
function backgroundFrom(reply: string) {
  // "11;rgb:" or "11;rgba:", the keyword's letters in either case.
  if (
    reply.length < 8 ||
    reply.charCodeAt(0) !== 49 ||
    reply.charCodeAt(1) !== 49 ||
    reply.charCodeAt(2) !== 59 ||
    (reply.charCodeAt(3) | 32) !== 114 ||
    (reply.charCodeAt(4) | 32) !== 103 ||
    (reply.charCodeAt(5) | 32) !== 98
  ) {
    return null
  }
  let at: number
  if ((reply.charCodeAt(6) | 32) === 97) {
    // "a" of "rgba:": the colon follows it.
    if (reply.charCodeAt(7) !== 58) {
      return null
    }
    at = 8
  } else if (reply.charCodeAt(6) === 58) {
    at = 7
  } else {
    return null
  }
  const first = reply.indexOf("/", at)
  const second = first < 0 ? -1 : reply.indexOf("/", first + 1)
  if (first < 0 || second < 0) {
    return null
  }
  // The last channel ends at the first character that isn't a hex digit, or after four.
  let end = second + 1
  while (end < reply.length && end < second + 5 && hexDigit(reply.charCodeAt(end)) >= 0) {
    end++
  }
  const red = channel(reply, at, first)
  const green = channel(reply, first + 1, second)
  const blue = channel(reply, second + 1, end)
  if (red < 0 || green < 0 || blue < 0) {
    return null
  }
  return `#${hexByte(red)}${hexByte(green)}${hexByte(blue)}`
}

/**
 * The surface for a background given as `#rrggbb`: the background a step toward white when it's
 * dark, and toward black when it's light, so text that reads on one reads on the other.
 */
function surfaceFor(background: string): StyleInput {
  const red = Number.parseInt(background.slice(1, 3), 16)
  const green = Number.parseInt(background.slice(3, 5), 16)
  const blue = Number.parseInt(background.slice(5, 7), 16)
  const light = (red * 0.2126 + green * 0.7152 + blue * 0.0722) / 255
  const toward = light < 0.5 ? 255 : 0
  const amount = light < 0.5 ? 0.08 : 0.06
  return {
    bg: `#${hexByte(red + (toward - red) * amount)}${hexByte(green + (toward - green) * amount)}${hexByte(blue + (toward - blue) * amount)}`,
  }
}

/**
 * A row's style while its list doesn't have the focus: on the surface when it's the row the
 * keys will come back to, in a theme with a surface and an instance with no background. The
 * row's own style stays over the surface's.
 */
function resting(frame: Frame, theme: Theme, style: StyleInput, instance: StyleInput | undefined) {
  const surface = surfaceOfTint(theme, frame.tint)
  if (instance?.bg === undefined && (surface !== null || typeof theme.surface === "string")) {
    // The row's look changes when the terminal says what its background is.
    frame.surfaceUsed = true
  }
  return surface !== null && instance?.bg === undefined ? mergeStyles(surface, style) : style
}

/**
 * The surface a theme draws raised things on, or null when it has none: its own, or for
 * `"auto"` the tint of the terminal's background, which is `frame.tint`.
 */
// The frame being drawn, so a view that asks for the surface itself counts as one that uses it.
let drawing: Frame | null = null

/** @internal */
function beginDraw(frame: Frame) {
  drawing = frame
}

/** @internal */
function endDraw() {
  drawing = null
}

function surfaceOf(theme: Theme, tint: StyleInput | null) {
  if (drawing !== null) {
    // The view asked for the surface: the answer changes its look, so it has to be drawn.
    drawing.surfaceUsed = true
  }
  return surfaceOfTint(theme, tint)
}

function surfaceOfTint(theme: Theme, tint: StyleInput | null) {
  const surface = theme.surface
  if (typeof surface === "string") {
    return tint
  }
  return surface !== undefined && surface.bg !== undefined ? surface : null
}

/**
 * A theme over another: each role in `over` keeps its settings from `theme` that it doesn't set.
 * The theme itself when it's given no overrides.
 * @experimental
 */
function mergeThemes(theme: Theme, over: Partial<Theme> | undefined): Theme {
  if (!over) {
    return theme
  }
  // Written out, so the result has one shape: spreading and indexing by role at run time builds
  // it a key at a time, and the code for that is large.
  const under = theme.surface
  const surface = over.surface
  return {
    primary: over.primary ? mergeStyles(theme.primary, over.primary) : theme.primary,
    success: over.success ? mergeStyles(theme.success, over.success) : theme.success,
    destructive: over.destructive
      ? mergeStyles(theme.destructive, over.destructive)
      : theme.destructive,
    muted: over.muted ? mergeStyles(theme.muted, over.muted) : theme.muted,
    highlight: over.highlight ? mergeStyles(theme.highlight, over.highlight) : theme.highlight,
    selected: over.selected ? mergeStyles(theme.selected, over.selected) : theme.selected,
    code: over.code ? mergeStyles(theme.code, over.code) : theme.code,
    link: over.link ? mergeStyles(theme.link, over.link) : theme.link,
    heading: over.heading ? mergeStyles(theme.heading, over.heading) : theme.heading,
    border: over.border ? mergeStyles(theme.border, over.border) : theme.border,
    match: over.match ? mergeStyles(theme.match, over.match) : theme.match,
    disabled: over.disabled ? mergeStyles(theme.disabled, over.disabled) : theme.disabled,
    hover: over.hover ? mergeStyles(theme.hover, over.hover) : theme.hover,
    active: over.active ? mergeStyles(theme.active, over.active) : theme.active,
    warning: over.warning ? mergeStyles(theme.warning, over.warning) : theme.warning,
    info: over.info ? mergeStyles(theme.info, over.info) : theme.info,
    selection: over.selection ? mergeStyles(theme.selection, over.selection) : theme.selection,
    focusBorder: over.focusBorder
      ? mergeStyles(theme.focusBorder, over.focusBorder)
      : theme.focusBorder,
    surface:
      surface === undefined
        ? under
        : typeof surface === "string" || under === undefined || typeof under === "string"
          ? surface
          : mergeStyles(under, surface),
  }
}

export {
  backgroundFrom,
  focusStyle,
  beginDraw,
  classicTheme,
  defaultTheme,
  endDraw,
  instanceStyle,
  resting,
  surfaceFor,
  surfaceOf,
  surfaceOfTint,
  mergeStyles,
  mergeThemes,
  type Theme,
}
