/** Where a query matched a text, and how well. @internal */
interface FuzzyMatch {
  /** Higher is a better match. */
  score: number
  /** The index in the text of each character of the query, in order. */
  positions: number[]
}

function lower(code: number) {
  return code >= 0x41 && code <= 0x5a ? code + 0x20 : code
}

function isWordStart(text: string, index: number) {
  if (index === 0) {
    return true
  }
  const before = text.charCodeAt(index - 1)
  return before === 0x20 || before === 0x2d || before === 0x2f || before === 0x2e || before === 0x5f
}

/** The match that starts at `start`, taking each next character where it's first found. */
function matchFrom(text: string, query: string, start: number): FuzzyMatch | null {
  const positions: number[] = []
  let score = 0
  let at = start
  let last = -2
  for (let index = 0; index < query.length; index++) {
    const wanted = lower(query.charCodeAt(index))
    while (at < text.length && lower(text.charCodeAt(at)) !== wanted) {
      at++
    }
    if (at >= text.length) {
      return null
    }
    score += 1
    if (at === last + 1) {
      score += 4
    }
    if (isWordStart(text, at)) {
      score += at === 0 ? 6 : 3
    }
    positions.push(at)
    last = at
    at++
  }
  // Characters close together, near the start, in a short text, match best.
  const span = last - start + 1
  score -= (span - query.length) * 0.5 + start * 0.1 + text.length * 0.01
  return { score, positions }
}

/**
 * Matches `query` against `text` as a filter does: its characters in order, not always next to
 * each other, with ASCII case ignored. Null when they aren't all there.
 * @internal
 */
function fuzzyMatch(text: string, query: string): FuzzyMatch | null {
  if (query.length === 0) {
    return { score: 0, positions: [] }
  }
  if (query.length > text.length) {
    return null
  }
  const first = lower(query.charCodeAt(0))
  let best: FuzzyMatch | null = null
  for (let start = 0; start <= text.length - query.length; start++) {
    if (lower(text.charCodeAt(start)) !== first) {
      continue
    }
    const match = matchFrom(text, query, start)
    if (!match) {
      break
    }
    if (!best || match.score > best.score) {
      best = match
    }
  }
  return best
}

export { type FuzzyMatch, fuzzyMatch }
