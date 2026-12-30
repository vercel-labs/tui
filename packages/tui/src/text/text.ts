import type { NoThrow } from "@scriptc/types"
import { isPictographic, isRegionalIndicator, pointWidth } from "./width.ts"

const ZWJ = 0x200d
const VS15 = 0xfe0e
const VS16 = 0xfe0f
const KEYCAP = 0x20e3

function isControl(codePoint: number) {
  return codePoint < 0x20 || (codePoint >= 0x7f && codePoint <= 0x9f)
}

function isSkinTone(codePoint: number) {
  return codePoint >= 0x1f3fb && codePoint <= 0x1f3ff
}

function isKeycapBase(codePoint: number) {
  return (codePoint >= 0x30 && codePoint <= 0x39) || codePoint === 0x23 || codePoint === 0x2a
}

function sizeOf(codePoint: number) {
  return codePoint > 0xffff ? 2 : 1
}

/**
 * The grapheme cluster that starts at `index`: where it ends, and how many columns it takes,
 * packed as `end * 4 + width`. Read them with `clusterEnd` and `clusterWidth`. Every cluster
 * consumes at least one code unit, so a loop over them always finishes.
 * @experimental
 */
function clusterAt(text: string, index: number, ambiguousWidth: number = 1): NoThrow<number> {
  return scan(text, index, ambiguousWidth)
}

function scan(text: string, index: number, ambiguousWidth: number): NoThrow<number> {
  const first = text.charCodeAt(index)
  // Printable ASCII is one column, and only a combining mark or a selector (all at U+0300 and
  // above) could join it: most text never reaches the full rules.
  if (first >= 0x20 && first < 0x7f) {
    const next = index + 1 < text.length ? text.charCodeAt(index + 1) : 0
    if (next < 0x300) {
      return (index + 1) * 4 + 1
    }
  }
  // Any other character outside the surrogates ends where it starts when the next one takes
  // columns of its own: CJK runs and box drawing never reach the full rules either.
  if (first >= 0xa0 && (first < 0xd800 || first > 0xdfff)) {
    const following = index + 1 < text.length ? text.charCodeAt(index + 1) : 0x20
    if ((following < 0xd800 || following > 0xdfff) && pointWidth(following, 1) !== 0) {
      return (index + 1) * 4 + pointWidth(first, ambiguousWidth)
    }
  }
  return scanCluster(text, index, ambiguousWidth)
}

/** The full rules: emoji sequences, flags, keycaps, joiners and combining marks. */
function scanCluster(text: string, index: number, ambiguousWidth: number): NoThrow<number> {
  const base = text.codePointAt(index) ?? 0
  let end = index + sizeOf(base)
  if (isControl(base)) {
    return end * 4 + 1
  }
  let width = pointWidth(base, ambiguousWidth)
  const emoji = isPictographic(base)
  if (isRegionalIndicator(base)) {
    const next = text.codePointAt(end) ?? 0
    if (isRegionalIndicator(next)) {
      return (end + 2) * 4 + 2
    }
    return end * 4 + width
  }
  while (end < text.length) {
    const next = text.codePointAt(end) ?? 0
    if (next === VS16) {
      if (emoji) {
        width = 2
      }
    } else if (next === VS15) {
      if (emoji) {
        width = 1
      }
    } else if (next === KEYCAP) {
      if (isKeycapBase(base)) {
        width = 2
      }
    } else if (next === ZWJ) {
      const joined = text.codePointAt(end + 1) ?? 0
      if (emoji && isPictographic(joined)) {
        // A joined emoji is one two-column glyph, even when neither part widened alone.
        width = 2
        end += 1 + sizeOf(joined)
        continue
      }
    } else if (isSkinTone(next)) {
      if (!emoji) {
        break
      }
      width = 2
    } else if (pointWidth(next, 1) !== 0 || isControl(next)) {
      break
    }
    end += sizeOf(next)
  }
  return end * 4 + width
}

/** @experimental */
function clusterEnd(packed: number): NoThrow<number> {
  return packed >> 2
}

/** @experimental */
function clusterWidth(packed: number): NoThrow<number> {
  return packed & 3
}

function isClusterStart(text: string, at: number) {
  if (at <= 0) {
    return true
  }
  const code = text.charCodeAt(at)
  if (code < 0x80) {
    return true
  }
  if (code >= 0xd800 && code <= 0xdfff) {
    return false
  }
  if (code === ZWJ || code === VS15 || code === VS16 || code === KEYCAP) {
    return false
  }
  if (text.charCodeAt(at - 1) === ZWJ) {
    return false
  }
  return isControl(code) || pointWidth(code, 1) !== 0
}

/**
 * `index` moved to the end of the cluster it falls in, so a cursor never sits inside a character.
 * @internal
 */
function clusterBoundary(text: string, index: number) {
  if (index <= 0) {
    return 0
  }
  if (index >= text.length) {
    return text.length
  }
  if (isClusterStart(text, index)) {
    return index
  }
  let at = index - 1
  while (at > 0 && !isClusterStart(text, at)) {
    at--
  }
  while (at < text.length) {
    const end = clusterEnd(clusterAt(text, at))
    if (index <= at) {
      return at
    }
    if (index < end) {
      return end
    }
    at = end
  }
  return text.length
}

/**
 * `limit` as whole code units: fractions round down, and a value that isn't a number counts as 0,
 * so a `maxLength` that makes no sense still cuts cleanly.
 * @internal
 */
function wholeLimit(limit: number) {
  return Number.isNaN(limit) ? 0 : Math.max(0, Math.floor(limit))
}

/**
 * The end of the longest prefix of `text`, cut at a cluster boundary, that takes at most `limit`
 * code units: a cluster that would cross `limit` is left out rather than halved.
 * @internal
 */
function prefixEnd(text: string, limit: number) {
  let end = 0
  while (end < text.length) {
    const next = clusterEnd(clusterAt(text, end))
    if (next > limit) {
      break
    }
    end = next
  }
  return end
}

/**
 * How many code units an insertion at `start` keeps before `limit`: it counts from the end of the
 * cluster `start` falls in, so a cluster that crosses `limit` keeps nothing rather than half.
 * @internal
 */
function insertPrefixEnd(text: string, start: number, limit: number) {
  if (!(limit >= start)) {
    return 0
  }
  const from = clusterBoundary(text, start)
  return from > limit ? 0 : prefixEnd(text, limit) - start
}

/**
 * Whether a line may break at this character: a space, a tab, or a line break. A no-break space
 * (U+00A0), a narrow no-break space (U+202F) and a word joiner (U+2060) are not.
 * @internal
 */
function isBreakingSpace(char: string) {
  return char === " " || char === "\t" || char === "\n" || char === "\r"
}

/**
 * `line` without the ASCII spaces at its end. A no-break space stays: it is part of the word it
 * holds together, so a wrapped line keeps it.
 * @internal
 */
function trimTrailingSpaces(line: string) {
  let end = line.length
  while (end > 0 && line.charCodeAt(end - 1) === 0x20) {
    end--
  }
  return end === line.length ? line : line.slice(0, end)
}

/** Whether `codePoint` is a Chinese or Japanese character: kana, ideographs, and their blocks. */
function isCjkLetter(codePoint: number) {
  return (
    (codePoint >= 0x3041 && codePoint <= 0x309f) ||
    (codePoint >= 0x30a1 && codePoint <= 0x30ff) ||
    (codePoint >= 0x31f0 && codePoint <= 0x31ff) ||
    (codePoint >= 0x3400 && codePoint <= 0x4dbf) ||
    (codePoint >= 0x4e00 && codePoint <= 0x9fff) ||
    (codePoint >= 0xf900 && codePoint <= 0xfaff) ||
    (codePoint >= 0xff66 && codePoint <= 0xff9d) ||
    (codePoint >= 0x1b000 && codePoint <= 0x1b0ff) ||
    (codePoint >= 0x20000 && codePoint <= 0x3ffff)
  )
}

/** Nonstarters: closing punctuation, small kana and marks that cannot start a line. */
function isClosing(codePoint: number) {
  switch (codePoint) {
    case 0x0021:
    case 0x0029:
    case 0x002c:
    case 0x002e:
    case 0x002f:
    case 0x003a:
    case 0x003b:
    case 0x003f:
    case 0x005d:
    case 0x007d:
    case 0x3001:
    case 0x3002:
    case 0x3005:
    case 0x3009:
    case 0x300b:
    case 0x300d:
    case 0x300f:
    case 0x3011:
    case 0x3015:
    case 0x3017:
    case 0x3019:
    case 0x301b:
    case 0x301c:
    case 0x301e:
    case 0x301f:
    case 0x3030:
    case 0x3031:
    case 0x3032:
    case 0x3033:
    case 0x3034:
    case 0x3035:
    case 0x303b:
    case 0x303d:
    case 0x3041:
    case 0x3043:
    case 0x3045:
    case 0x3047:
    case 0x3049:
    case 0x3063:
    case 0x3083:
    case 0x3085:
    case 0x3087:
    case 0x308e:
    case 0x3095:
    case 0x3096:
    case 0x309b:
    case 0x309c:
    case 0x309d:
    case 0x309e:
    case 0x30a0:
    case 0x30a1:
    case 0x30a3:
    case 0x30a5:
    case 0x30a7:
    case 0x30a9:
    case 0x30c3:
    case 0x30e3:
    case 0x30e5:
    case 0x30e7:
    case 0x30ee:
    case 0x30f5:
    case 0x30f6:
    case 0x30fb:
    case 0x30fc:
    case 0x30fd:
    case 0x30fe:
    case 0x2019:
    case 0x201d:
    case 0x2025:
    case 0x2026:
    case 0x203c:
    case 0x2047:
    case 0x2048:
    case 0x2049:
    case 0xff01:
    case 0xff09:
    case 0xff0c:
    case 0xff0e:
    case 0xff1a:
    case 0xff1b:
    case 0xff1f:
    case 0xff3d:
    case 0xff5d:
    case 0xff60:
    case 0xff61:
    case 0xff63:
    case 0xff64:
    case 0xff65:
    case 0xff67:
    case 0xff68:
    case 0xff69:
    case 0xff6a:
    case 0xff6b:
    case 0xff6c:
    case 0xff6d:
    case 0xff6e:
    case 0xff6f:
    case 0xff70:
    case 0xff9e:
    case 0xff9f:
      return true
    default:
      return false
  }
}

/** Opening brackets and quotes that cannot end a line. */
function isOpening(codePoint: number) {
  switch (codePoint) {
    case 0x0028:
    case 0x005b:
    case 0x007b:
    case 0x2018:
    case 0x201c:
    case 0x201e:
    case 0x3008:
    case 0x300a:
    case 0x300c:
    case 0x300e:
    case 0x3010:
    case 0x3014:
    case 0x3016:
    case 0x3018:
    case 0x301a:
    case 0x301d:
    case 0xff08:
    case 0xff3b:
    case 0xff5b:
    case 0xff5f:
    case 0xff62:
      return true
    default:
      return false
  }
}

/** Glue and word joiners: no-break spaces and word joiners, which join both sides. */
function isGlue(codePoint: number) {
  return (
    codePoint === 0x00a0 || codePoint === 0x202f || codePoint === 0x2060 || codePoint === 0xfeff
  )
}

/**
 * Whether a line may break between two clusters, from the first code point of the one before,
 * its last code unit, and the first code point of the one after: beside a Chinese or Japanese
 * character, unless that would put a nonstarter first or an opening bracket last. No-break
 * spaces, word joiners and zero width joiners join the characters on both sides. Korean and
 * Latin text break only at spaces.
 * @internal
 */
function breaksBetweenCodes(first: number, last: number, next: number) {
  // No ASCII character is glue, a CJK letter, a bracket or a joiner.
  if (first < 0x80 && last < 0x80 && next < 0x80) {
    return false
  }
  // UAX #14: LB11 and LB12 keep glue and word joiners whole, and LB8a keeps a joining emoji so.
  if (isGlue(first) || isGlue(last) || isGlue(next) || last === 0x200d || next === 0x200d) {
    return false
  }
  if (!isCjkLetter(first) && !isCjkLetter(next)) {
    return false
  }
  return !isClosing(next) && !isOpening(first)
}

/**
 * Whether a line may break between two clusters, from the clusters' strings.
 * @internal
 */
function breaksBetween(before: string, after: string) {
  const first = before.codePointAt(0) ?? 0
  const last = before.length > 0 ? before.charCodeAt(before.length - 1) : 0
  const next = after.codePointAt(0) ?? 0
  return breaksBetweenCodes(first, last, next)
}

/**
 * Whether a line may break at a cluster whose first code unit is `unit`, without building the
 * cluster's string. Only a one-unit cluster can be one of its spaces.
 * @internal
 */
function isBreakingSpaceCode(unit: number) {
  return unit === 0x20 || unit === 0x09 || unit === 0x0a || unit === 0x0d
}

/**
 * Columns `text` takes in a terminal, one line of it. Control characters count as one column,
 * as they're drawn.
 * @experimental
 */
function widthOf(text: string, ambiguousWidth: number = 1): NoThrow<number> {
  let width = 0
  let index = 0
  while (index < text.length) {
    const packed = scan(text, index, ambiguousWidth)
    width += clusterWidth(packed)
    index = clusterEnd(packed)
  }
  return width
}

function trimTrailingSpaces(value: string) {
  let end = value.length
  while (end > 0 && value.charCodeAt(end - 1) === 0x20) {
    end--
  }
  return end === value.length ? value : value.slice(0, end)
}

/**
 * `text` in lines of at most `columns`, broken at spaces and beside Chinese and Japanese
 * characters where it can, and inside a word only when the word is longer than a line. Its own
 * line breaks start new lines, and a tab is a space. A character wider than `columns` goes on a
 * line by itself. Empty text has no lines; text made only of line breaks keeps its empty lines.
 * @experimental
 */
function wrap(text: string, columns: number, ambiguousWidth: number = 1) {
  if (text === "") {
    return []
  }
  const room = Math.max(1, columns)
  const lines: string[] = []
  for (const paragraph of text.split("\n")) {
    let line = ""
    let used = 0
    let breakAt = 0
    let breakUsed = 0
    let previous = ""
    let index = 0
    while (index < paragraph.length) {
      const packed = scan(paragraph, index, ambiguousWidth)
      const end = clusterEnd(packed)
      const cluster = paragraph.slice(index, end)
      index = end
      if (isBreakingSpace(cluster)) {
        if (used + 1 > room) {
          lines.push(trimTrailingSpaces(line))
          line = ""
          used = 0
          breakAt = 0
          previous = ""
          continue
        }
        line += " "
        used += 1
        breakAt = line.length
        breakUsed = used
        previous = ""
        continue
      }
      const width = clusterWidth(packed)
      if (used > 0 && breaksBetween(previous, cluster)) {
        breakAt = line.length
        breakUsed = used
      }
      previous = cluster
      if (used + width > room && breakAt > 0) {
        lines.push(trimTrailingSpaces(line.slice(0, breakAt)))
        line = line.slice(breakAt)
        used -= breakUsed
        breakAt = 0
      }
      if (used + width > room && used > 0) {
        lines.push(line)
        line = ""
        used = 0
      }
      line += cluster
      used += width
    }
    lines.push(trimTrailingSpaces(line))
  }
  return lines
}

/**
 * `text` cut to at most `columns`, ending in `ellipsis` when anything was cut. Without a number
 * of columns to fit it, there's nothing to show.
 * @experimental
 */
function truncate(text: string, columns: number, ellipsis = "…", ambiguousWidth: number = 1) {
  if (!(columns > 0)) {
    return ""
  }
  if (ambiguousWidth <= 2 && text.length * 2 <= columns) {
    return text
  }
  if (widthOf(text, ambiguousWidth) <= columns) {
    return text
  }
  const room = columns - widthOf(ellipsis, ambiguousWidth)
  if (room < 0) {
    return ""
  }
  let used = 0
  let index = 0
  while (index < text.length) {
    const packed = scan(text, index, ambiguousWidth)
    if (used + clusterWidth(packed) > room) {
      break
    }
    used += clusterWidth(packed)
    index = clusterEnd(packed)
  }
  return text.slice(0, index) + ellipsis
}

export {
  breaksBetween,
  breaksBetweenCodes,
  clusterAt,
  clusterBoundary,
  clusterEnd,
  clusterWidth,
  isBreakingSpace,
  isBreakingSpaceCode,
  isControl,
  insertPrefixEnd,
  prefixEnd,
  scan,
  truncate,
  wholeLimit,
  widthOf,
  wrap,
}
