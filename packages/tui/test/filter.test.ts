import assert from "node:assert/strict"
import { test } from "node:test"
import { createFilter, createTestApp, drawMatches, findMatch, Table } from "../src/index.ts"

const WORDS = ["api", "Auth", "error", "GET", "post", "timeout", "ok", "slow", "😀", "日本"]

/** Lines made of words, the same every run. */
function linesOf(count: number, seed = 7) {
  let state = seed
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
  const lines: string[] = []
  for (let index = 0; index < count; index++) {
    const words: string[] = []
    for (let word = 0; word < 4; word++) {
      words.push(WORDS[Math.floor(random() * WORDS.length)] ?? "")
    }
    lines.push(words.join(" "))
  }
  return lines
}

/** What the filter should find, the slow way. */
function expected(lines: readonly string[], query: string) {
  const out: number[] = []
  lines.forEach((line, index) => {
    if (!query || findMatch(line, query) >= 0) {
      out.push(index)
    }
  })
  return out
}

function matches(filter: ReturnType<typeof createFilter>) {
  const out: number[] = []
  for (let index = 0; index < filter.count; index++) {
    out.push(filter.at(index))
  }
  return out
}

/** Bytes of heap `run` keeps after `calls` calls and a collection, the smallest of two rounds. */
function growth(run: () => void, calls: number) {
  const collect = globalThis.gc
  if (!collect) {
    return 0
  }
  const round = () => {
    collect()
    const before = process.memoryUsage().heapUsed
    for (let index = 0; index < calls; index++) {
      run()
    }
    return process.memoryUsage().heapUsed - before
  }
  round()
  return Math.min(round(), round())
}

test("a query without a capital ignores case; one with a capital matches it", () => {
  assert.equal(findMatch("Request TIMEOUT", "timeout"), 8)
  assert.equal(findMatch("Request TIMEOUT", "Timeout"), -1)
  assert.equal(findMatch("Request Timeout", "Timeout"), 8)
  assert.equal(findMatch("a b a", "a", 1), 4)
  assert.equal(findMatch("abc", ""), -1)
})

/** Whether `query` matches `value` at `at`, ignoring the case of ASCII letters. */
function matchesAt(value: string, at: number, query: string) {
  for (let index = 0; index < query.length; index++) {
    let code = value.charCodeAt(at + index)
    if (code >= 0x41 && code <= 0x5a) {
      code += 0x20
    }
    if (code !== query.charCodeAt(index)) {
      return false
    }
  }
  return true
}

/** What `findMatch` answers the slow way, one start position at a time. */
function scannedMatch(value: string, query: string, from: number = 0) {
  if (!query) {
    return -1
  }
  if (/[A-Z]/.test(query)) {
    return value.indexOf(query, from)
  }
  for (let at = Math.max(0, from); at + query.length <= value.length; at++) {
    if (matchesAt(value, at, query)) {
      return at
    }
  }
  return -1
}

test("a mismatch anywhere in a long pattern leaves no match", () => {
  const query = "a".repeat(24) + "b"
  assert.equal(findMatch("a".repeat(24) + "xb", query), -1)
  assert.equal(findMatch(`zz${query}`, query), 2)
  for (const unit of ["a", "ab", "aab", "abc", "abac", "aabb"]) {
    for (let size = 24; size <= 40; size++) {
      const pattern = unit.repeat(Math.ceil(size / unit.length)).slice(0, size)
      assert.equal(findMatch(pattern, pattern), 0, `${unit} ${size}`)
      for (let spot = 0; spot < size; spot++) {
        const broken = `${pattern.slice(0, spot)}z${pattern.slice(spot + 1)}`
        assert.equal(findMatch(`zz${broken}x`, pattern), -1, `${unit} ${size} at ${spot}`)
        const swapped = `${broken}${pattern.slice(1)}`
        assert.equal(findMatch(swapped, pattern), scannedMatch(swapped, pattern), String(spot))
      }
    }
  }
})

test("a resumed search finds what a scan restarted at every position finds", () => {
  const alphabet = "aAbB *_~.-/éÉ日本😀\t01"
  let state = 13
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
  const text = (count: number) => {
    let out = ""
    for (let index = 0; index < count; index++) {
      out += alphabet[Math.floor(random() * alphabet.length)]
    }
    return out
  }
  for (let taken = 0; taken < 20_000; taken++) {
    const value = text(Math.floor(random() * 80))
    const query = text(1 + Math.floor(random() * 30))
    const from = Math.floor(random() * (value.length + 3)) - 2
    assert.equal(
      findMatch(value, query, from),
      scannedMatch(value, query, from),
      `${value} ${query}`,
    )
  }
  // Long prefixes that keep almost matching, so the resumed path itself is compared.
  for (const unit of ["a", "ab", "*", "é", "😀"]) {
    for (let taken = 0; taken < 200; taken++) {
      const value = unit.repeat(20 + Math.floor(random() * 200))
      const query = unit.repeat(1 + Math.floor(random() * 40)) + "z"
      assert.equal(findMatch(value, query), scannedMatch(value, query), `${unit} ${query}`)
      assert.equal(findMatch(value + "z", query), scannedMatch(value + "z", query), query)
    }
  }
})

test("long periodic and non-periodic queries find what the plain scan finds", () => {
  const queries = [
    "a".repeat(40),
    "ab".repeat(20),
    "a".repeat(39) + "b",
    "abcdefghij".repeat(4) + "x",
    "abac".repeat(10) + "b",
  ]
  for (const query of queries) {
    const near = `${query.slice(0, query.length - 1)}z`
    for (const value of [query, `head ${query} tail`, near, `${near} ${query} tail`]) {
      for (const from of [0, 1, 2.5, -1, Number.NaN, value.length - 2]) {
        const want = scannedMatch(value, query, from)
        assert.equal(findMatch(value, query, from), want, `${value} at ${from}`)
      }
    }
  }
  let state = 20261213
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
  for (let taken = 0; taken < 400; taken++) {
    const unit = ["a", "ab", "abc", "abac", "*é", "😀日"][taken % 6] ?? ""
    const query = unit.repeat(26 + Math.floor(random() * 12)) + (taken % 2 === 0 ? "" : "z")
    const near = `${query.slice(0, query.length - 1)}w`
    const value = `${unit.repeat(taken % 7)}${taken % 3 === 0 ? near : query}${unit.repeat(taken % 5)}`
    assert.equal(findMatch(value, query), scannedMatch(value, query), query)
  }
})

test("a fractional, missing or resumed offset keeps the start it always had", () => {
  assert.equal(findMatch("x*", "*", 1), 1)
  assert.equal(findMatch("x*", "*", 1.5), -1)
  assert.equal(findMatch("*a", "*", 0.5), 0.5)
  assert.equal(findMatch("*b", "*b", 0.5), -1)
  assert.equal(findMatch("AB", "ab", 0.5), -1)
  assert.equal(findMatch("request", "que", 0.5), 2.5)
  assert.equal(findMatch("request", "que", Number.POSITIVE_INFINITY), -1)
  assert.equal(findMatch("request", "que", Number.NEGATIVE_INFINITY), 2)
  assert.equal(findMatch("ab", "b", Number.NaN), -1)
  assert.equal(findMatch("AB", "AB", Number.NaN), 0)
  const value = "a".repeat(26) + "b"
  const query = "a".repeat(25) + "b"
  assert.equal(findMatch(value, query), 1)
  assert.equal(findMatch(value, query, -1), 1)
  assert.equal(findMatch(value, query, 0.5), 1.5)
  assert.equal(findMatch(value, query, 1.5), -1)
  assert.equal(findMatch(value, query, Number.NaN), -1)
  assert.equal(findMatch("a".repeat(600), "a".repeat(257), 0.5), 0.5)
})

test("a long match allocates nothing", () => {
  const query = "a".repeat(25)
  assert.equal(findMatch(query, query), 0)
  assert.equal(findMatch(`x${query}`, query), 1)
  assert.equal(findMatch(`${query}x`, query), 0)
  assert.equal(findMatch("A".repeat(25), query), 0)
  assert.equal(findMatch("AB".repeat(13), "ab".repeat(13)), 0)
  assert.ok(growth(() => findMatch(query, query), 20_000) < 64_000)
})

test("alternating long near misses allocate nothing", () => {
  const value = "a".repeat(257)
  const first = "a".repeat(256) + "b"
  const second = "a".repeat(256) + "c"
  assert.equal(findMatch(value, first), -1)
  assert.equal(findMatch(value, second), -1)
  assert.equal(findMatch(`z${first}`, first), 1)
  assert.equal(findMatch(`z${second}`, second), 1)
  let flip = false
  const run = () => {
    flip = !flip
    findMatch(value, flip ? first : second)
  }
  assert.ok(growth(run, 8_000) < 64_000)
})

test("a near miss of many kilobytes allocates nothing", () => {
  const long = "a".repeat(8_193)
  const nearLong = "a".repeat(8_192) + "b"
  const longest = "a".repeat(200_000)
  const nearLongest = "a".repeat(199_999) + "b"
  assert.equal(findMatch(long, nearLong), -1)
  assert.equal(findMatch(`${long}${nearLong}`, nearLong), 8_193)
  assert.equal(findMatch(longest, nearLongest), -1)
  assert.equal(findMatch(`${longest}${nearLongest}`, nearLongest), 200_000)
  assert.ok(growth(() => findMatch(long, nearLong), 150) < 64_000)
})

test("drawing repeated long matches allocates nothing", () => {
  const query = "a".repeat(30)
  const row = `${query} ${query} ${query}`
  const app = createTestApp({
    columns: row.length,
    rows: 1,
    view: (frame) => {
      drawMatches(frame, 0, 0, row, query)
    },
  })
  assert.deepEqual(app.screen(), [row])
  const frame = app.frame
  const match = frame.styles.style(frame.theme.match)
  const styled = Array.from(frame.cells.styles.subarray(0, row.length), (id) => id === match)
  assert.equal(styled.filter(Boolean).length, 90)
  assert.ok(growth(() => drawMatches(frame, 0, 0, row, query), 5_000) < 64_000)
})

test("a long line and a long query take time in proportion to their length", () => {
  const value = "a".repeat(300_000)
  const query = "a".repeat(3_000) + "b"
  const start = performance.now()
  assert.equal(findMatch(value, query), -1)
  const took = performance.now() - start
  assert.ok(took < 1000, `took ${Math.round(took)}ms`)
})

test("a filter finds every match however its work is split, as the list grows and the query changes", () => {
  const lines = linesOf(5000)
  const filter = createFilter()
  const settle = (query: string) => {
    // No time at all: a batch of lines an update.
    let updates = 0
    while (!filter.done || updates === 0) {
      filter.update(lines, query, 0)
      updates++
      assert.ok(updates < 1000)
    }
    assert.deepEqual(matches(filter), expected(lines, query), query)
  }
  settle("")
  assert.equal(filter.count, 5000)
  settle("e")
  settle("er")
  settle("error")
  // Lines arrive while it's narrowing.
  filter.update(lines, "error t", 0)
  lines.push(...linesOf(3000, 11))
  settle("error ti")
  settle("o")
  settle("GET")
  settle("GET p")
  settle("get")
  settle("日本")
  settle("")
})

test("an update that finishes says whether the matches changed", () => {
  const lines = ["one", "two", "three"]
  const filter = createFilter()
  assert.equal(filter.update(lines, "t"), true)
  assert.deepEqual(matches(filter), [1, 2])
  assert.equal(filter.update(lines, "t"), false)
  lines.push("ten")
  assert.equal(filter.update(lines, "t"), true)
  assert.deepEqual(matches(filter), [1, 2, 3])
})

test("drawMatches styles each match's cells, after wide characters too", () => {
  let match = 0
  const app = createTestApp({
    columns: 20,
    rows: 1,
    view: (frame) => {
      match = frame.styles.style(frame.theme.match)
      drawMatches(frame, 0, 0, "日本 ab AB ab", "ab")
    },
  })
  assert.deepEqual(app.screen(), ["日本 ab AB ab"])
  const styles = Array.from(app.frame.cells.styles.subarray(0, 13), (id) => (id === match ? 1 : 0))
  assert.deepEqual(styles, [0, 0, 0, 0, 0, 1, 1, 0, 1, 1, 0, 1, 1])
})

test("a table of many rows moves by key without searching them all", () => {
  const rows = Array.from({ length: 200_000 }, (_, index) => ({
    value: String(index),
    cells: [`row ${index}`],
  }))
  const app = createTestApp({
    columns: 20,
    rows: 4,
    view: (frame) =>
      Table.Root(frame, { id: "big", columns: [{ label: "Row" }], rows }, (root) =>
        Table.Content(root, frame.rect),
      ),
  })
  app.press("end")
  assert.deepEqual(app.screen().slice(1), ["row 199997", "row 199998", "row 199999"])
  app.press("up")
  app.press("pageup")
  assert.equal(app.screen()[1], "row 199988")
})

test("drawMatches keeps its highlights on the text after a left clip", () => {
  let match = 0
  const app = createTestApp({
    columns: 10,
    rows: 1,
    view: (frame) => {
      match = frame.styles.style(frame.theme.match)
      drawMatches(frame, -3, 0, "hello", "ll", 0, { x: 0, y: 0, columns: 5, rows: 1 })
    },
  })
  assert.deepEqual(app.screen(), ["lo"])
  const styles = Array.from(app.frame.cells.styles.subarray(0, 2), (id) => (id === match ? 1 : 0))
  assert.deepEqual(styles, [1, 0], "the first l on screen is highlighted")
})

test("drawMatches leaves a wide match that straddles the left clip unstyled", () => {
  let match = 0
  const app = createTestApp({
    columns: 10,
    rows: 1,
    view: (frame) => {
      match = frame.styles.style(frame.theme.match)
      drawMatches(frame, -1, 0, "日a", "日", 0, { x: 0, y: 0, columns: 5, rows: 1 })
    },
  })
  assert.deepEqual(app.screen(), [" a"])
  const styles = Array.from(app.frame.cells.styles.subarray(0, 2), (id) => (id === match ? 1 : 0))
  assert.deepEqual(styles, [0, 0], "the skipped character's visible half is not highlighted")
})
