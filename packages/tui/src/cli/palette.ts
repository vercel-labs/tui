import type { Color, StyleInput } from "../index.ts"

/** The styles the launcher draws with, by what they're for. @internal */
interface Palette {
  /** Primary text. */
  text: StyleInput
  /** A title, and the selected example's. */
  strong: StyleInput
  /** Secondary text: the words after a title, a description's source. */
  secondary: StyleInput
  /** Placeholders, labels of keys, counts. */
  faint: StyleInput
  /** The preview's box and the list's scroll thumb. */
  border: StyleInput
  /** The selected row's background, or null to leave it as the terminal's. */
  fill: Color | null
  /** The background of the row under the pointer, or null. */
  hover: Color | null
  /** The mark beside the selected row, and the filter's slash once something is typed. */
  marker: StyleInput
  /** The letters of a title that the filter matched. */
  match: StyleInput
  /** A group's name. */
  label: StyleInput
  /** A command to type. */
  command: StyleInput
  /** The light that crosses the wordmark. */
  sheen: StyleInput
}

/**
 * The Geist color tokens the launcher uses, for a dark and a light background: gray for text
 * and borders, blue for the selection, pink for labels.
 */
const GEIST = {
  dark: {
    gray500: "#454545",
    gray600: "#878787",
    gray700: "#8f8f8f",
    gray900: "#a1a1a1",
    gray1000: "#ededed",
    gray200: "#1f1f1f",
    blue300: "#002f62",
    blue700: "#0071f6",
    blue900: "#50a8ff",
    pink900: "#ff518d",
  },
  light: {
    gray500: "#c9c9c9",
    gray600: "#a8a8a8",
    gray700: "#8f8f8f",
    gray900: "#4c4c4c",
    gray1000: "#171717",
    gray200: "#ebebeb",
    blue300: "#e0efff",
    blue700: "#0070f7",
    blue900: "#0064e2",
    pink900: "#c41562",
  },
} as const

/**
 * What the launcher draws with before it knows the terminal's background, or where the terminal
 * shows too few colors: the terminal's own palette and attributes, which follow its theme.
 * @internal
 */
const terminalPalette: Palette = {
  text: {},
  strong: { bold: true },
  secondary: { dim: true },
  faint: { dim: true },
  border: { dim: true },
  fill: null,
  hover: null,
  marker: { fg: 4 },
  match: { fg: 4, bold: true },
  label: { fg: 5 },
  command: { fg: 4 },
  sheen: { fg: 4, bold: true },
}

/** The Geist palette for a dark or a light background. @internal */
function geistPalette(theme: "dark" | "light"): Palette {
  const tokens = GEIST[theme]
  return {
    text: { fg: tokens.gray1000 },
    strong: { fg: tokens.gray1000, bold: true },
    secondary: { fg: tokens.gray900 },
    faint: { fg: tokens.gray700 },
    border: { fg: tokens.gray500 },
    fill: tokens.blue300,
    hover: tokens.gray200,
    marker: { fg: tokens.blue700 },
    match: { fg: tokens.blue900, bold: true },
    label: { fg: tokens.pink900 },
    command: { fg: tokens.blue900 },
    sheen: { fg: tokens.blue900, bold: true },
  }
}

/** A channel of a color as a terminal answers with it, one to four hex digits, as 0 to 1. */
function channel(digits: string) {
  return Number.parseInt(digits, 16) / (16 ** digits.length - 1)
}

/**
 * Whether the terminal's background is dark or light, from its answer about it,
 * `11;rgb:1e1e/1e1e/2e2e`. Null when it isn't that answer.
 * @internal
 */
function backgroundOf(reply: string) {
  const found = /^11;rgba?:([0-9a-f]{1,4})\/([0-9a-f]{1,4})\/([0-9a-f]{1,4})/i.exec(reply)
  if (!found) {
    return null
  }
  const light =
    channel(found[1] ?? "0") * 0.2126 +
    channel(found[2] ?? "0") * 0.7152 +
    channel(found[3] ?? "0") * 0.0722
  return light < 0.5 ? ("dark" as const) : ("light" as const)
}

export { backgroundOf, geistPalette, type Palette, terminalPalette }
