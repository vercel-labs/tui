import type { Frame } from "../app/frame.ts"
import { type Rect, write } from "../cells/cells.ts"
import type { StyleInput } from "../cells/style.ts"
import { clusterEnd, clusterWidth, scan } from "../text/text.ts"

// Lines tested between looks at the clock.
const BATCH = 1024

/** Matched characters before switching to the linear two-way scan. */
const RESUME = 24

/** What a filter keeps about its query: whether it has a capital, and the head a search jumps to. */
type Query = {
  exact: boolean
  head: string
}

/** Whether `query` has an ASCII capital, which a match then compares exactly. */
function hasCapital(query: string) {
  for (let index = 0; index < query.length; index++) {
    const code = query.charCodeAt(index)
    if (code >= 0x41 && code <= 0x5a) {
      return true
    }
  }
  return false
}

/**
 * Where `query` is first found in `value` at or after `from`, or -1, in linear time and constant
 * space: the pattern's maximal suffix under each order picks the split where the local period is
 * known, so a rejected position moves by a whole period and one that reaches the right half keeps
 * what the left half already matched. Crochemore-Perrin's two-way algorithm.
 */
function twoWay(value: string, query: string, from: number) {
  const length = query.length
  let split = -1
  let right = 0
  let offset = 1
  let period = 1
  while (right + offset < length) {
    if (query.charCodeAt(split + offset) === query.charCodeAt(right + offset)) {
      if (offset === period) {
        right += period
        offset = 1
      } else {
        offset++
      }
    } else if (query.charCodeAt(split + offset) > query.charCodeAt(right + offset)) {
      right += offset
      offset = 1
      period = right - split
    } else {
      split = right++
      offset = 1
      period = 1
    }
  }
  const upper = period
  const upperSplit = split
  split = -1
  right = 0
  offset = 1
  period = 1
  while (right + offset < length) {
    if (query.charCodeAt(split + offset) === query.charCodeAt(right + offset)) {
      if (offset === period) {
        right += period
        offset = 1
      } else {
        offset++
      }
    } else if (query.charCodeAt(split + offset) < query.charCodeAt(right + offset)) {
      right += offset
      offset = 1
      period = right - split
    } else {
      split = right++
      offset = 1
      period = 1
    }
  }
  if (split <= upperSplit) {
    split = upperSplit
    period = upper
  }
  let periodic = true
  for (let at = 0; at <= split; at++) {
    if (query.charCodeAt(at) !== query.charCodeAt(at + period)) {
      periodic = false
      break
    }
  }
  let resting = periodic ? length - period : 0
  if (!periodic) {
    period = Math.max(split + 1, length - split - 1)
  }
  let memory = 0
  let at = from
  while (at < value.length) {
    let index = Math.max(split + 1, memory)
    while (index < length) {
      let code = value.charCodeAt(at + index)
      if (code >= 0x41 && code <= 0x5a) {
        code += 0x20
      }
      if (code !== query.charCodeAt(index)) {
        break
      }
      index++
    }
    if (index < length) {
      at += index - split
      memory = 0
      continue
    }
    index = split
    while (index >= memory) {
      let code = value.charCodeAt(at + index)
      if (code >= 0x41 && code <= 0x5a) {
        code += 0x20
      }
      if (code !== query.charCodeAt(index)) {
        break
      }
      index--
    }
    if (index < memory) {
      return at
    }
    at += period
    memory = resting
  }
  return -1
}

/**
 * Where a case-insensitive `query` is first found in `value` at or after `from`, or -1. A query
 * whose head is a letter tests every start position, one whose head is not jumps to its next one,
 * and a start position that matches `RESUME` codes continues with the two-way scan, so a hostile
 * line and query still take time in proportion to their length, not their product.
 */
function search(value: string, query: string, from: number, match: Query | undefined) {
  const length = query.length
  if (length === 0) {
    return -1
  }
  if (match !== undefined && match.exact) {
    return value.indexOf(query, from)
  }
  const first = query.charCodeAt(0)
  const letter = first >= 0x61 && first <= 0x7a
  const capital = letter ? first - 0x20 : -1
  const head = letter
    ? ""
    : match === undefined
      ? first < 0x80
        ? query.charAt(0)
        : ""
      : match.head
  const last = value.length - length
  let at = Math.max(0, from)
  while (at <= last) {
    if (head !== "" && Number.isInteger(at)) {
      at = value.indexOf(head, at)
      if (at < 0 || at > last) {
        return -1
      }
    } else {
      while (at <= last) {
        const code = value.charCodeAt(at)
        if (code === first || code === capital) {
          break
        }
        at++
      }
      if (at > last) {
        return -1
      }
    }
    let index = 1
    while (index < length) {
      let code = value.charCodeAt(at + index)
      if (code >= 0x41 && code <= 0x5a) {
        code += 0x20
      }
      if (code !== query.charCodeAt(index)) {
        break
      }
      index++
    }
    if (index === length) {
      return at
    }
    if (index >= RESUME) {
      return twoWay(value, query, at)
    }
    at++
  }
  return -1
}

/**
 * Where `query` is first found in `value` at or after `from`, or -1. A query without a capital
 * letter ignores the case of ASCII letters; one with a capital matches it exactly. A negative or
 * missing `from` starts at 0, and a fractional one starts at its fraction. A query that keeps
 * matching a long prefix at every position continues with the two-way scan, so a hostile line and
 * query still take time in proportion to their length, not their product.
 * @experimental
 */
function findMatch(value: string, query: string, from: number = 0) {
  const length = query.length
  if (length === 0 || value.length < length) {
    return -1
  }
  const first = query.charCodeAt(0)
  if (length === 1 && first >= 0x61 && first <= 0x7a) {
    const last = value.length - 1
    const capital = first - 0x20
    for (let at = Math.max(0, from); at <= last; at++) {
      const code = value.charCodeAt(at)
      if (code === first || code === capital) {
        return at
      }
    }
    return -1
  }
  if (hasCapital(query)) {
    return value.indexOf(query, from)
  }
  return search(value, query, from, undefined)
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
  let match: Query = { exact: false, head: "" }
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
        if (search(lines[index] ?? "", query, 0, match) >= 0) {
          push(index)
        }
        if (++work % BATCH === 0 && performance.now() > deadline) {
          filter.done = false
          return true
        }
      }
      while (filter.scanned < lines.length) {
        const index = filter.scanned++
        if (search(lines[index] ?? "", query, 0, match) >= 0) {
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
    const exact = hasCapital(next)
    const narrows = !all && query !== "" && next.includes(query) && exact === match.exact
    query = next
    match = { exact, head: next.charAt(0) }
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
