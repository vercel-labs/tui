/**
 * A color: `"default"`, a palette index from 0 to 255, or `#rrggbb`. Truecolor is reduced to
 * what the terminal shows.
 * @experimental
 */
type Color = "default" | number | `#${string}`

/** @experimental */
interface StyleInput {
  /** The text's color. */
  fg?: Color
  /** The cell's background. */
  bg?: Color
  bold?: boolean
  dim?: boolean
  italic?: boolean
  underline?: boolean
  inverse?: boolean
  strikethrough?: boolean
  /**
   * A URL the text links to: a terminal that supports links (OSC 8) opens it on a click, often
   * with Cmd or Ctrl held. Others show the text as it is.
   */
  link?: string
}

const BOLD = 1
const DIM = 2
const ITALIC = 4
const UNDERLINE = 8
const INVERSE = 16
const STRIKETHROUGH = 32

const DEFAULT_COLOR = -1
const RGB = 0x1000000
// A style id with this bit has its two colors in it, 5 bits a channel: see `rgb`.
const PACKED = 0x80000000
// The most styles a table keeps: an app that draws content in ever-new colors, like truecolor
// text that never repeats, would otherwise grow it for as long as it runs.
const MOST_STYLES = 1 << 16
// The most aliases a table keeps: a raw URL that cleans up to another one's text, held only so
// the next ask for it is cheap. A page of control-character variants of one URL would otherwise
// grow the map for as long as it draws, without ever asking for a style.
const MOST_ALIASES = 1 << 13

/** A color of 5 bits a channel, `0bRRRRRGGGGGBBBBB`, as `0xrrggbb`. */
function unpack(value: number) {
  const red = (value >> 10) & 0x1f
  const green = (value >> 5) & 0x1f
  const blue = value & 0x1f
  return (
    (((red << 3) | (red >> 2)) << 16) |
    (((green << 3) | (green >> 2)) << 8) |
    (blue << 3) |
    (blue >> 2)
  )
}

/** A packed style id's color, `0xrrggbb`: its text's, or its background's. */
function packedColor(id: number, background: boolean) {
  return unpack(background ? id & 0x7fff : (id >>> 15) & 0x7fff)
}

/** A hex digit's value, or -1. */
function hexDigit(code: number) {
  if (code >= 0x30 && code <= 0x39) {
    return code - 0x30
  }
  if (code >= 0x61 && code <= 0x66) {
    return code - 0x57
  }
  if (code >= 0x41 && code <= 0x46) {
    return code - 0x37
  }
  return -1
}

/** A color as a number: -1 for the default, a palette index, or `RGB` with the color in it. */
function colorOf(color: Color | undefined) {
  if (color === undefined || color === "default") {
    return DEFAULT_COLOR
  }
  if (typeof color === "number") {
    return Math.max(0, Math.min(255, color | 0))
  }
  if (color.length !== 7 || color.charCodeAt(0) !== 0x23) {
    return DEFAULT_COLOR
  }
  let value = 0
  for (let index = 1; index < 7; index++) {
    const digit = hexDigit(color.charCodeAt(index))
    if (digit < 0) {
      return DEFAULT_COLOR
    }
    value = value * 16 + digit
  }
  return RGB | value
}

/**
 * A channel's 8 bits as one of 32 levels. A channel or a threshold off its own range is held to
 * it, a threshold that isn't a number raising the level by nothing, so neither end can spill
 * into another channel.
 */
function level(value: number, threshold: number) {
  const channel = value >= 0 ? Math.min(value, 255) : 0
  const raise = threshold >= 0 ? Math.min(threshold, 1) : 0
  const raised = Math.floor((channel * 31) / 255 + raise)
  return raised > 31 ? 31 : raised
}

/**
 * The style of two colors, each `0xrrggbb`, kept in the id itself at 32 levels a channel: for
 * colors that change every frame, like a shader's, since it never adds a style. Each color's
 * channels round up from its threshold, 0 to 1, of the way between two levels: 0.5, the
 * default, rounds to the nearest, and a dither varies it from cell to cell.
 */
function rgb(fg: number, bg: number, fgThreshold: number = 0.5, bgThreshold: number = 0.5) {
  return (
    (PACKED |
      (level((fg >> 16) & 0xff, fgThreshold) << 25) |
      (level((fg >> 8) & 0xff, fgThreshold) << 20) |
      (level(fg & 0xff, fgThreshold) << 15) |
      (level((bg >> 16) & 0xff, bgThreshold) << 10) |
      (level((bg >> 8) & 0xff, bgThreshold) << 5) |
      level(bg & 0xff, bgThreshold)) >>>
    0
  )
}

/**
 * Every style a program draws with, each kept once: cells hold a style's id, and the renderer
 * writes a style only where it changes. Style 0 is the terminal's default. Asking for a style it
 * has allocates nothing, so a view can ask for its styles every frame.
 * @experimental
 */
function createStyles() {
  const foregrounds: number[] = [DEFAULT_COLOR]
  const backgrounds: number[] = [DEFAULT_COLOR]
  const attributes: number[] = [0]
  /** Each style's link, or "". */
  const links: string[] = [""]
  // The links styles have, by their URL: a link's number picks its styles' table. A URL that
  // cleans up to another one's text is in it too, an alias, so the next ask for it is cheap.
  const linkIds = new Map<string, number>([["", 0]])
  const linkUrls: string[] = [""]
  // How many of the map's URLs are aliases: they hold no link of their own.
  let aliasCount = 0
  // The ids, in a table for each set of attributes, by the two colors.
  const tables: Map<number, number>[] = [new Map([[0, 0]])]
  // Counts the tables started over: every id from before one is a style of another table.
  let generation = 0

  /** Drops the aliases, which a link's URL and its id don't need: their own URLs stay. */
  function dropAliases() {
    linkIds.clear()
    linkIds.set("", 0)
    for (let id = 1; id < linkUrls.length; id++) {
      linkIds.set(linkUrls[id] ?? "", id)
    }
    aliasCount = 0
  }

  /** Starts the tables over, with only the terminal's default style in them. */
  function reset() {
    foregrounds.length = 1
    backgrounds.length = 1
    attributes.length = 1
    links.length = 1
    linkIds.clear()
    linkIds.set("", 0)
    linkUrls.length = 1
    aliasCount = 0
    tables.length = 0
    tables.push(new Map([[0, 0]]))
    generation++
  }

  /** A URL's link number: URLs that clean up to the same text share one. */
  function linkOf(url: string | undefined) {
    if (!url) {
      return 0
    }
    const known = linkIds.get(url)
    if (known !== undefined) {
      return known
    }
    // Control characters would end the link's escape sequence early: they're left out.
    let clean = ""
    for (let index = 0; index < url.length; index++) {
      const code = url.charCodeAt(index)
      if (code >= 0x20 && code !== 0x7f && !(code >= 0x80 && code < 0xa0)) {
        clean += url[index] ?? ""
      }
    }
    const shared = linkIds.get(clean)
    if (shared !== undefined) {
      // The aliases start over when they fill, and only they do: a page of ever-new variants of
      // one URL is held to this many, and it never starts the tables over, which would hand an
      // id a drawn cell holds to another style, whose link the terminal would then open.
      if (aliasCount >= MOST_ALIASES) {
        dropAliases()
      }
      linkIds.set(url, shared)
      aliasCount++
      return shared
    }
    const id = linkUrls.length
    linkIds.set(clean, id)
    linkUrls.push(clean)
    return id
  }

  function idOf(fg: number, bg: number, attrs: number, link: number = 0) {
    const slot = attrs + link * 64
    let table = tables[slot]
    if (!table) {
      table = new Map()
      tables[slot] = table
    }
    // Each color is below 2^25 once one is added: the two fit in a number exactly.
    const key = (fg + 1) * 0x4000000 + (bg + 1)
    const known = table.get(key)
    if (known !== undefined) {
      return known
    }
    const id = foregrounds.length
    foregrounds.push(fg)
    backgrounds.push(bg)
    attributes.push(attrs)
    links.push(linkUrls[link] ?? "")
    table.set(key, id)
    return id
  }

  function style(input: StyleInput) {
    // A full table starts over: an app that asks for a style for every color it shows would grow
    // it without end. Every id from before the start is gone, and `generation` says so. The
    // start comes first, so the link this style is given is one of the table it lands in.
    if (foregrounds.length >= MOST_STYLES) {
      reset()
    }
    const attrs =
      (input.bold ? BOLD : 0) |
      (input.dim ? DIM : 0) |
      (input.italic ? ITALIC : 0) |
      (input.underline ? UNDERLINE : 0) |
      (input.inverse ? INVERSE : 0) |
      (input.strikethrough ? STRIKETHROUGH : 0)
    return idOf(colorOf(input.fg), colorOf(input.bg), attrs, linkOf(input.link))
  }

  /**
   * The style of two colors and nothing else, each `0xrrggbb` or -1 for the terminal's default:
   * what a canvas draws each cell with, without a style to read.
   */
  function colors(fg: number, bg: number) {
    if (foregrounds.length >= MOST_STYLES) {
      reset()
    }
    return idOf(
      fg < 0 ? DEFAULT_COLOR : RGB | (fg & 0xffffff),
      bg < 0 ? DEFAULT_COLOR : RGB | (bg & 0xffffff),
      0,
    )
  }

  return {
    // How many URLs the map holds that are aliases of a link's, kept for the next ask.
    aliases: () => aliasCount,
    attributes,
    backgrounds,
    colors,
    foregrounds,
    // Counts the times the tables started over, as they do when they fill: ids from before a
    // start are gone.
    generation: () => generation,
    links,
    rgb,
    style,
  }
}

/** @experimental */
type Styles = ReturnType<typeof createStyles>

export {
  BOLD,
  type Color,
  createStyles,
  DEFAULT_COLOR,
  DIM,
  INVERSE,
  ITALIC,
  PACKED,
  packedColor,
  RGB,
  STRIKETHROUGH,
  type StyleInput,
  type Styles,
  UNDERLINE,
}
