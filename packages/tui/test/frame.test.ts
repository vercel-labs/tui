import assert from "node:assert/strict"
import { test } from "node:test"
import { align, center, type Rect, split, type SplitSize } from "../src/index.ts"

const rect = (columns: number, rows = 4): Rect => ({ x: 0, y: 0, columns, rows })

const sizes = (parts: Rect[], direction: "rows" | "columns") =>
  parts.map((part) => (direction === "rows" ? part.rows : part.columns))

/** The numeric split before constraint sizes: the last share took the rounding. */
function legacySizes(total: number, parts: readonly number[], gap = 0) {
  let fixed = gap * Math.max(0, parts.length - 1)
  let shares = 0
  for (const size of parts) {
    if (size >= 0) {
      fixed += size
    } else {
      shares -= size
    }
  }
  const left = Math.max(0, total - fixed)
  const out: number[] = []
  let at = 0
  let given = 0
  parts.forEach((size, index) => {
    let length = size >= 0 ? size : Math.floor((left * -size) / Math.max(1, shares))
    if (size < 0) {
      given += length
      if (parts.slice(index + 1).every((later) => later >= 0)) {
        length += left - given
      }
    }
    length = Math.max(0, Math.min(length, total - at))
    out.push(length)
    at += length + gap
  })
  return out
}

test("percent, min and max keep a sidebar in range while the content fills the rest", () => {
  for (const width of [80, 40, 200]) {
    const [sidebar, content] = split(rect(width), "columns", [
      { percent: 30, min: 18, max: 32 },
      { grow: 1 },
    ])
    assert.ok(sidebar.columns >= 18 && sidebar.columns <= 32, `sidebar at ${width}`)
    assert.equal(sidebar.columns + content.columns, width)
    assert.equal(content.x, sidebar.x + sidebar.columns)
  }
  assert.deepEqual(
    sizes(split(rect(80), "columns", [{ percent: 30, min: 18, max: 32 }, { grow: 1 }]), "columns"),
    [24, 56],
  )
  assert.deepEqual(
    sizes(split(rect(40), "columns", [{ percent: 30, min: 18, max: 32 }, { grow: 1 }]), "columns"),
    [18, 22],
  )
  assert.deepEqual(
    sizes(split(rect(200), "columns", [{ percent: 30, min: 18, max: 32 }, { grow: 1 }]), "columns"),
    [32, 168],
  )
})

test("percentages and cells never exceed the rect and rounding sums exactly", () => {
  assert.deepEqual(
    sizes(split(rect(7), "columns", [{ percent: 50 }, { percent: 50 }]), "columns"),
    [3, 4],
  )
  assert.deepEqual(
    sizes(split(rect(5), "columns", [{ percent: 50 }, { percent: 50 }]), "columns"),
    [2, 3],
  )
  assert.deepEqual(
    sizes(split(rect(1), "columns", [{ percent: 50 }, { percent: 50 }]), "columns"),
    [0, 1],
  )
  assert.deepEqual(
    sizes(split(rect(10), "columns", [{ cells: 5 }, { percent: 100 }]), "columns"),
    [5, 5],
  )
  assert.deepEqual(
    sizes(split(rect(10), "columns", [{ cells: 2 }, { percent: 60 }, { grow: 1 }]), "columns"),
    [2, 6, 2],
  )
  assert.deepEqual(
    sizes(split(rect(20), "columns", [{ percent: 50, max: 1 }, { percent: 50 }]), "columns"),
    [1, 19],
  )
  for (const width of [1, 2, 3, 7, 9, 11]) {
    const parts = split(rect(width), "columns", [
      { percent: 33 },
      { cells: 2 },
      { percent: 67 },
      { grow: 1 },
    ])
    assert.equal(
      parts.reduce((sum, part) => sum + part.columns, 0),
      width,
      `sum at ${width}`,
    )
    assert.ok(parts.every((part) => part.columns >= 0))
  }
})

test("gaps are taken out before the parts are measured", () => {
  const [left, right] = split(rect(10), "columns", [-1, -1], 2)
  assert.deepEqual([left.x, left.columns, right.x, right.columns], [0, 4, 6, 4])
  const [fixed, rest] = split(rect(10), "columns", [{ cells: 2 }, { grow: 1 }], 3)
  assert.deepEqual([fixed.columns, rest.x, rest.columns], [2, 5, 5])
  const [first, second, third] = split(
    rect(3),
    "columns",
    [{ cells: 1 }, { cells: 1 }, { cells: 1 }],
    1,
  )
  assert.deepEqual(sizes([first, second, third], "columns"), [1, 0, 0])
})

test("a rect too small for its sizes gives zero-size parts, never negative ones", () => {
  const parts = split(rect(1), "columns", [1, 1])
  assert.deepEqual(sizes(parts, "columns"), [1, 0])
  assert.ok(parts.every((part) => part.columns >= 0))
  const squeezed = split(rect(1), "columns", [{ cells: 5 }, { grow: 1 }, { percent: 80 }], 2)
  assert.deepEqual(sizes(squeezed, "columns"), [0, 0, 0])
  assert.ok(squeezed.every((part) => part.columns >= 0))
  const empty = split(rect(0, 0), "rows", [-1, 2, -1])
  assert.deepEqual(sizes(empty, "rows"), [0, 0, 0])
  assert.ok(empty.every((part) => part.rows >= 0))
})

test("parts keep their minimum when their sizes exceed the rect", () => {
  const [first, second] = split(rect(10), "columns", [
    { cells: 8, min: 5 },
    { cells: 8, min: 5 },
  ])
  assert.deepEqual([first.columns, second.columns], [5, 5], "both minimums fit")
  const [wide, narrow] = split(rect(10), "columns", [
    { cells: 8, min: 6 },
    { cells: 8, min: 6 },
  ])
  assert.deepEqual([wide.columns, narrow.columns], [6, 4], "minimums that do not fit stay inside")
  assert.equal(wide.x + wide.columns, narrow.x)
  assert.equal(narrow.x + narrow.columns, 10)
})

test("the numeric forms keep their old results", () => {
  const cases: [number, number[], number[], number?][] = [
    [9, [-8, -1, -1], [7, 0, 2]],
    [9, [-1, -1, -1], [3, 3, 3]],
    [10, [-1, -1, -1], [3, 3, 4]],
    [10, [-1, 5, -1], [2, 5, 3]],
    [10, [-2, -1], [6, 4]],
    [5, [0, -1, -1], [0, 2, 3]],
    [1, [-1, -1], [0, 1]],
    [3, [10, -1], [3, 0]],
    [9, [3, -1, -2], [3, 2, 4]],
    [5, [1, -1, 1], [1, 3, 1]],
    [7, [2, 5, 5], [2, 5, 0]],
    [10, [-8, -1, -1], [6, 0, 2], 1],
  ]
  for (const [total, parts, expected, gap] of cases) {
    assert.deepEqual(
      sizes(split(rect(total), "columns", parts, gap), "columns"),
      expected,
      `${JSON.stringify(parts)} in ${total} with gap ${gap ?? 0}`,
    )
  }
  const [sidebar, content] = split(rect(40), "columns", [24, -1], 1)
  assert.deepEqual([sidebar.x, sidebar.columns, content.x, content.columns], [0, 24, 25, 15])
})

test("every small numeric split matches the old last-share results", () => {
  const values = [-4, -3, -1, 0, 1, 3, 5]
  const cases: number[][] = []
  for (const first of values) {
    cases.push([first])
    for (const second of values) {
      cases.push([first, second])
      for (const third of values) {
        cases.push([first, second, third])
      }
    }
  }
  for (const total of [0, 1, 2, 3, 4, 5, 7, 9, 11, 13]) {
    for (const gap of [0, 1, 2]) {
      for (const parts of cases) {
        assert.deepEqual(
          sizes(split(rect(total), "columns", parts, gap), "columns"),
          legacySizes(total, parts, gap),
          `${JSON.stringify(parts)} in ${total} with gap ${gap}`,
        )
      }
    }
  }
})

test("grow parts share the rest and respect their limits", () => {
  assert.deepEqual(
    sizes(split(rect(12), "columns", [{ grow: 1, max: 5 }, { grow: 1 }]), "columns"),
    [5, 7],
  )
  assert.deepEqual(
    sizes(split(rect(12), "columns", [{ grow: 1, min: 8 }, { grow: 1 }]), "columns"),
    [10, 2],
  )
  assert.deepEqual(sizes(split(rect(12), "columns", [{ grow: 2 }, { grow: 1 }]), "columns"), [8, 4])
  assert.deepEqual(
    sizes(split(rect(9), "columns", [{ grow: 1 }, { grow: 1 }], 2), "columns"),
    [3, 4],
  )
})

test("nested splits stay inside their parent and fill it", () => {
  const screen: Rect = { x: 1, y: 2, columns: 41, rows: 11 }
  const [header, body] = split(screen, "rows", [{ cells: 1 }, { grow: 1 }], 1)
  const [sidebar, content] = split(body, "columns", [{ percent: 30, min: 10 }, { grow: 1 }], 1)
  const [title, list] = split(content, "rows", [{ percent: 50 }, { percent: 50 }])
  assert.deepEqual([header.y, header.rows, body.y, body.rows], [2, 1, 4, 9])
  assert.deepEqual([sidebar.x, sidebar.columns, content.x, content.columns], [1, 12, 14, 28])
  assert.equal(sidebar.columns + content.columns + 1, screen.columns)
  assert.equal(title.rows + list.rows, content.rows)
  assert.equal(list.y, title.y + title.rows)
  assert.equal(title.x, content.x)
})

test("align places a rect at the start, center or end and clips it to its parent", () => {
  const parent: Rect = { x: 2, y: 3, columns: 41, rows: 11 }
  assert.deepEqual(
    align(parent, { width: 10, height: 4, horizontal: "center", vertical: "center" }),
    {
      x: 17,
      y: 6,
      columns: 10,
      rows: 4,
    },
  )
  assert.deepEqual(align(parent, { width: 10, height: 4 }), { x: 2, y: 3, columns: 10, rows: 4 })
  assert.deepEqual(align(parent, { width: 10, height: 4, horizontal: "end", vertical: "end" }), {
    x: 33,
    y: 10,
    columns: 10,
    rows: 4,
  })
  assert.deepEqual(align(parent, { width: 100, height: 100, horizontal: "center" }), {
    x: 2,
    y: 3,
    columns: 41,
    rows: 11,
  })
  assert.deepEqual(align(parent, { width: 0, height: 0, horizontal: "end", vertical: "end" }), {
    x: 43,
    y: 14,
    columns: 0,
    rows: 0,
  })
  assert.deepEqual(align(parent, { width: -5, height: -5 }), { x: 2, y: 3, columns: 0, rows: 0 })
})

test("align on an odd gap keeps every cell inside the parent", () => {
  const parent: Rect = { x: 0, y: 0, columns: 7, rows: 5 }
  for (const horizontal of ["start", "center", "end"] as const) {
    for (const width of [0, 1, 2, 6, 7]) {
      const part = align(parent, { width, horizontal })
      assert.ok(part.x >= parent.x, `${horizontal} ${width} x`)
      assert.ok(part.x + part.columns <= parent.x + parent.columns, `${horizontal} ${width} right`)
    }
  }
})

test("a gap or size that isn't a whole number keeps every rect whole and inside its parent", () => {
  const parent: Rect = { x: 3, y: 2, columns: 10, rows: 6 }
  const forms: readonly SplitSize[][] = [
    [1, 1],
    [-1, -1],
    [2.5, -0.5, { grow: 1 }],
  ]
  for (const gap of [1000, NaN, Infinity, -Infinity, -4, 1.6]) {
    for (const form of forms) {
      for (const part of split(parent, "columns", form, gap)) {
        const inside = part.x >= parent.x && part.x + part.columns <= parent.x + parent.columns
        const whole = Number.isInteger(part.x) && Number.isInteger(part.columns)
        assert.ok(whole && inside, `${JSON.stringify(form)} at gap ${gap}`)
      }
    }
  }
  assert.deepEqual(sizes(split(rect(12), "columns", [-0.5, -1]), "columns"), [4, 8])
  assert.deepEqual(sizes(split(rect(10), "columns", [2.7, -1]), "columns"), [2, 8])
  assert.deepEqual(sizes(split(rect(10), "columns", [NaN, -1]), "columns"), [0, 10])
})

test("center clips, floors and clamps sizes the way align does", () => {
  const parent: Rect = { x: 2, y: 3, columns: 41, rows: 11 }
  const cases: [number, number][] = [
    [10, 4],
    [100, 100],
    [0, 0],
    [-5, -5],
    [NaN, NaN],
    [10.75, 4.5],
  ]
  for (const [width, height] of cases) {
    const part = center(parent, width, height)
    assert.deepEqual(
      part,
      align(parent, { width, height, horizontal: "center", vertical: "center" }),
      `${width} by ${height}`,
    )
    assert.ok(part.columns >= 0 && part.rows >= 0, `${width} by ${height} sizes`)
    assert.ok(part.x >= parent.x && part.x + part.columns <= parent.x + parent.columns)
    assert.ok(part.y >= parent.y && part.y + part.rows <= parent.y + parent.rows)
  }
})
