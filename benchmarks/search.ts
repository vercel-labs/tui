// Times `findMatch` as a filter uses it, on the lines of a list and on a hostile line, and
// reports the heap each call leaves behind. `node benchmarks/search.ts`, and with
// `--expose-gc` for the allocation numbers.

import { findMatch } from "../packages/tui/src/index.ts"

const words = [
  "api",
  "Auth",
  "error",
  "GET",
  "post",
  "timeout",
  "ok",
  "slow",
  "😀",
  "日本",
  "request",
  "value",
  "user",
  "session",
  "failed",
  "retrying",
  "connection",
]

let seed = 7
const random = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return seed / 4294967296
}
const lines: string[] = []
for (let index = 0; index < 5000; index++) {
  const count = 4 + Math.floor(random() * 12)
  const parts: string[] = []
  for (let word = 0; word < count; word++) {
    parts.push(words[Math.floor(random() * words.length)] ?? "")
  }
  lines.push(parts.join(" "))
}

const queries = [
  "e",
  "er",
  "error",
  "GET",
  "timeout",
  "日本",
  "nope",
  "api e",
  "connection timeout",
]

function record(label: string, value: string) {
  console.log(`  ${label.padEnd(26)} ${value}`)
}

function nanosecondsPerLine(query: string) {
  let best = Infinity
  for (let round = 0; round < 25; round++) {
    const start = process.hrtime.bigint()
    for (let pass = 0; pass < 10; pass++) {
      for (const line of lines) {
        findMatch(line, query)
      }
    }
    const took = Number(process.hrtime.bigint() - start) / 10 / lines.length
    if (took < best) {
      best = took
    }
  }
  return best
}

function milliseconds(value: string, query: string) {
  let best = Infinity
  for (let round = 0; round < 3; round++) {
    const start = process.hrtime.bigint()
    findMatch(value, query)
    const took = Number(process.hrtime.bigint() - start) / 1e6
    if (took < best) {
      best = took
    }
  }
  return best
}

/** The heap one call leaves behind, in bytes, once the collector has run between rounds. */
function bytesPerCall(run: (index: number) => void, count: number) {
  const collect = (globalThis as { gc?: () => void }).gc
  if (!collect) {
    return null
  }
  let best = Infinity
  for (let round = 0; round < 3; round++) {
    collect()
    const before = process.memoryUsage().heapUsed
    for (let index = 0; index < count; index++) {
      run(index)
    }
    const after = process.memoryUsage().heapUsed
    if (after - before < best) {
      best = after - before
    }
  }
  return best / count
}

console.log("list lines (ns/line)")
for (const query of queries) {
  record(JSON.stringify(query), nanosecondsPerLine(query).toFixed(1))
}

console.log("a long line (ms)")
const long = "a".repeat(200_000)
const longQuery = "a".repeat(2_000) + "b"
record("200 KB, 2001-char query", milliseconds(long, longQuery).toFixed(1))
record(
  "100 KB, 1001-char query",
  milliseconds("a".repeat(100_000), "a".repeat(1_000) + "b").toFixed(1),
)

console.log("heap (bytes/call)")
const perLine = bytesPerCall(
  (index) => findMatch(lines[index % lines.length] ?? "", "error"),
  1_000_000,
)
record("list line", perLine === null ? "run with --expose-gc" : perLine.toFixed(3))
