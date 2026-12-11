import type { Frame } from "../app/frame.ts"
import { type Rect, write } from "../cells/cells.ts"
import type { StyleInput } from "../cells/style.ts"
import { clusterEnd, clusterWidth, scan } from "../text/text.ts"

// Lines tested between looks at the clock.
const BATCH = 1024

// Characters of one start position a query may match before the search resumes with a failure
// table. Matching that many is rare, so a usual query keeps the plain scan's speed.
const RESUME = 24

/** Whether a query has a capital letter: then it matches case, and otherwise it ignores it. */
function matchesCase(query: string) {
  for (let index = 0; index < query.length; index++) {
    const code = query.charCodeAt(index)
    if (code >= 0x41 && code <= 0x5a) {
      return true
    }
  }
  return false
}

// The last query that needed a failure table, and its table: a filter tests a line with the
// same query, so only the first line to resume builds it.
let failureQuery = ""
let failureTable = new Int32Array(0)

/** Where a mismatch after `index` characters of `query` resumes: the longest border of that prefix. */
function failureOf(query: string) {
  if (query === failureQuery) {
    return failureTable
  }
  const table = new Int32Array(query.length)
  for (let index = 1, length = 0; index < query.length; index++) {
    const code = query.charCodeAt(index)
    while (length > 0 && code !== query.charCodeAt(length)) {
      length = table[length - 1] ?? 0
    }
    if (code === query.charCodeAt(length)) {
      length++
    }
    table[index] = length
  }
  failureQuery = query
  failureTable = table
  return table
}

/**
 * Where a case-insensitive `query` is first found in `value` at or after `at`, or -1, resuming
 * the scan a failure table at a time: what already matched at a position is kept, not retested.
 */
function resumeMatch(value: string, query: string, at: number) {
  const table = failureOf(query)
  const length = query.length
  let matched = 0
  for (; at < value.length; at++) {
    let code = value.charCodeAt(at)
    if (code >= 0x41 && code <= 0x5a) {
      code += 0x20
    }
    while (matched > 0 && code !== query.charCodeAt(matched)) {
      matched = table[matched - 1] ?? 0
    }
    if (code === query.charCodeAt(matched) && ++matched === length) {
      return at - length + 1
    }
  }
  return -1
}

/**
 * Where `query` is first found in `value` at or after `from`, or -1. A query without a capital
 * letter ignores the case of ASCII letters; one with a capital matches it exactly. A query that
 * keeps matching a long prefix at every position resumes the scan with a failure table, so a
 * hostile line and query still take time in proportion to their length, not their product.
 * @experimental
 */
function findMatch(value: string, query: string, from: number = 0) {
  if (!query) {
    return -1
  }
  if (matchesCase(query)) {
    return value.indexOf(query, from)
  }
  const length = query.length
  const first = query.charCodeAt(0)
  const last = value.length - length
  // A short query is compared whole, as it always was; a long one only up to RESUME.
  const window = length < RESUME ? length : RESUME
  for (let at = Math.max(0, from); at <= last; at++) {
    let code = value.charCodeAt(at)
    if (code >= 0x41 && code <= 0x5a) {
      code += 0x20
    }
    if (code !== first) {
      continue
    }
    let index = 1
    while (index < window) {
      let next = value.charCodeAt(at + index)
      if (next >= 0x41 && next <= 0x5a) {
        next += 0x20
      }
      if (next !== query.charCodeAt(index)) {
        break
      }
      index++
    }
    if (index === length) {
      return at
    }
    if (index === window) {
      return resumeMatch(value, query, at)
    }
  }
  return -1
}

/**
 * The lines of a list that match a query, found a few milliseconds a frame so typing never
 * waits on a long list: call `update` every frame with the list and the query, and draw the
 * matches found so far. The list is read as one that only grows, like a log's: lines added since
 * the last update are all that's tested, and a query that adds to the last one tests only the
 * lines that matched it. An empty query matches every line.
 * @experimental
 */
function createFilter() {
  let found = new Int32Array(1024)
  // The last query's matches, tested again for a query that adds to it.
  let candidates = new Int32Array(1024)
  let candidateCount = 0
  let candidateAt = 0
  let query = ""
  let all = true

  const filter = {
    /** How many lines match, so far. */
    count: 0,
    /** How many of the list's lines have been tested. */
    scanned: 0,
    /** Whether every line has been tested. */
    done: true,
    /** The index in the list of the `index`th match. */
    at(index: number) {
      return all ? index : (found[index] ?? -1)
    },
    /**
     * Tests lines for up to `budget` milliseconds, `query` against `lines`. Returns whether the
     * matches changed.
     */
    update(lines: readonly string[], next: string, budget: number = 4) {
      const before = filter.count
      const retargeted = next !== query
      if (retargeted) {
        retarget(next)
      }
      if (lines.length < filter.scanned) {
        restart()
      }
      if (all) {
        const changed = retargeted || filter.count !== lines.length
        filter.count = lines.length
        filter.scanned = lines.length
        filter.done = true
        return changed
      }
      const deadline = performance.now() + budget
      let work = 0
      while (candidateAt < candidateCount) {
        const index = candidates[candidateAt++] ?? 0
        if (findMatch(lines[index] ?? "", query) >= 0) {
          push(index)
        }
        if (++work % BATCH === 0 && performance.now() > deadline) {
          filter.done = false
          return true
        }
      }
      while (filter.scanned < lines.length) {
        const index = filter.scanned++
        if (findMatch(lines[index] ?? "", query) >= 0) {
          push(index)
        }
        if (++work % BATCH === 0 && performance.now() > deadline) {
          filter.done = false
          return true
        }
      }
      filter.done = true
      return retargeted || filter.count !== before
    },
  }

  function push(index: number) {
    if (filter.count === found.length) {
      const grown = new Int32Array(found.length * 2)
      grown.set(found)
      found = grown
    }
    found[filter.count++] = index
  }

  function restart() {
    filter.count = 0
    filter.scanned = 0
    candidateCount = 0
    candidateAt = 0
  }

  function retarget(next: string) {
    const narrows =
      !all && query !== "" && next.includes(query) && matchesCase(next) === matchesCase(query)
    query = next
    all = next === ""
    if (!narrows) {
      restart()
      return
    }
    // What matched, and what's left of the candidates being tested, are what can match now.
    const left = candidateCount - candidateAt
    const size = filter.count + left
    if (candidates.length < size) {
      const room = new Int32Array(Math.max(1024, size * 2))
      room.set(found.subarray(0, filter.count))
      room.set(candidates.subarray(candidateAt, candidateCount), filter.count)
      candidates = room
    } else {
      candidates.copyWithin(filter.count, candidateAt, candidateCount)
      candidates.set(found.subarray(0, filter.count))
    }
    candidateCount = size
    candidateAt = 0
    filter.count = 0
  }

  return filter
}

/** @experimental */
type Filter = ReturnType<typeof createFilter>

/**
 * Draws one line of text as `text` does, with each match of `query` in `match`: the theme's
 * `match` by default. Matches follow `findMatch`.
 * @experimental
 */
function drawMatches(
  frame: Frame,
  x: number,
  y: number,
  value: string,
  query: string,
  style: number | StyleInput = 0,
  clip: Rect = frame.rect,
  match: number | StyleInput = frame.theme.match,
) {
  if (y < clip.y || y >= clip.y + clip.rows) {
    return x
  }
  const cells = frame.cells
  const base = typeof style === "number" ? style : frame.styles.style(style)
  const end = Math.min(cells.columns, clip.x + clip.columns)
  const left = Math.max(x, clip.x)
  const after = write(cells, x, y, value, base, end, clip.x)
  let start = findMatch(value, query)
  if (start < 0 || y < 0 || y >= cells.rows) {
    return after
  }
  const id = typeof match === "number" ? match : frame.styles.style(match)
  const rowStart = y * cells.columns
  const origin = Math.max(left, 0)
  // Walks the line as `write` lays it out, column by column, and restyles the matches' cells.
  let column = x
  let index = 0
  while (index < value.length && column < end && start >= 0) {
    const unit = value.charCodeAt(index)
    let next = index + 1
    let width = 1
    if (unit < 0x20 || unit >= 0x7f || (next < value.length && value.charCodeAt(next) >= 0x80)) {
      const packed = scan(value, index, cells.ambiguousWidth)
      next = clusterEnd(packed)
      width = clusterWidth(packed)
    }
    // A cluster that starts before the clip is left out whole by write, so it has no cells here.
    if (index >= start && column >= origin) {
      for (let cell = column; cell < column + width && cell < end; cell++) {
        cells.styles[rowStart + cell] = id
      }
    }
    column += width
    index = next
    if (index >= start + query.length) {
      start = findMatch(value, query, index)
    }
  }
  return after
}

export { createFilter, drawMatches, type Filter, findMatch }
