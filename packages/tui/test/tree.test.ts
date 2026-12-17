import assert from "node:assert/strict"
import { test } from "node:test"
import { createAgent } from "../src/agent/agent.ts"
import { createTestApp, flattenTree, type Frame, Tree, type TreeItem } from "../src/index.ts"

const items: readonly TreeItem[] = [
  {
    value: "a",
    label: "Alpha",
    children: [
      { value: "a1", label: "One" },
      { value: "a2", label: "Two", children: [{ value: "a2x", label: "Deep" }] },
    ],
  },
  { value: "b", label: "Beta", children: [{ value: "b1", label: "Bee" }] },
]

function view(defaultProps: Partial<Parameters<typeof Tree.Root>[1]> = {}) {
  return (frame: Frame) =>
    Tree.Root(frame, { items, defaultExpanded: [], ...defaultProps }, (root) =>
      Tree.Content(root, frame.rect),
    )
}

test("the keys expand, collapse and move through the visible rows", () => {
  const changes: string[] = []
  const app = createTestApp({
    columns: 20,
    rows: 8,
    view: view({
      onExpandedChange: (expanded, details) =>
        changes.push(`${expanded.join(",")} ${details.reason}`),
    }),
  })
  assert.equal(app.focused(), "tree/content")
  assert.deepEqual(app.screen().slice(0, 2), ["▸ Alpha", "▸ Beta"])

  app.press("right")
  assert.deepEqual(app.screen().slice(0, 4), ["▾ Alpha", "    One", "  ▸ Two", "▸ Beta"])
  assert.deepEqual(changes, ["a list-navigation"])

  app.press("right")
  app.press("right")
  app.press("down")
  app.press("right")
  assert.deepEqual(app.screen().slice(0, 5), [
    "▾ Alpha",
    "    One",
    "  ▾ Two",
    "      Deep",
    "▸ Beta",
  ])

  app.press("down")
  app.press("left")
  app.press("left")
  assert.deepEqual(app.screen().slice(0, 4), ["▾ Alpha", "    One", "  ▸ Two", "▸ Beta"])
  app.press("left")
  app.press("left")
  assert.deepEqual(app.screen().slice(0, 2), ["▸ Alpha", "▸ Beta"])
})

test("a controlled expanded prop wins, and its callback reports the reason", () => {
  const changes: string[] = []
  let stored = ""
  const app = createTestApp({
    columns: 20,
    rows: 8,
    view: (frame) =>
      Tree.Root(
        frame,
        {
          items,
          expanded: ["a"],
          onExpandedChange: (expanded, details) =>
            changes.push(`${expanded.join(",")} ${details.reason}`),
        },
        (root) => {
          stored = root.state.expanded.get().join(",")
          Tree.Content(root, frame.rect)
        },
      ),
  })
  assert.deepEqual(app.screen().slice(0, 4), ["▾ Alpha", "    One", "  ▸ Two", "▸ Beta"])
  app.press("left")
  assert.deepEqual(changes, [" list-navigation"])
  assert.equal(stored, "a")
  assert.deepEqual(app.screen().slice(0, 4), ["▾ Alpha", "    One", "  ▸ Two", "▸ Beta"])
})

test("a controlled selected value wins, and its callback reports the reason", () => {
  const changes: string[] = []
  let stored = ""
  const app = createTestApp({
    columns: 20,
    rows: 8,
    view: (frame) =>
      Tree.Root(
        frame,
        {
          items,
          defaultExpanded: ["a"],
          defaultHighlighted: "a1",
          value: "a1",
          onValueChange: (value, details) =>
            changes.push(`${value} ${details.reason} ${details.source}`),
        },
        (root) => {
          stored = root.state.value.get()
          Tree.Content(root, frame.rect)
        },
      ),
  })
  app.press("down")
  app.press("enter")
  assert.deepEqual(changes, ["a2 item-press keyboard"])
  assert.equal(stored, "a1")
  assert.equal(app.cell(4, 1).bold, true)
  assert.equal(app.cell(4, 2).bold, false)
})

test("typeahead and the page keys follow the visible rows", () => {
  const picked: string[] = []
  const app = createTestApp({
    columns: 20,
    rows: 8,
    view: (frame) =>
      Tree.Root(
        frame,
        {
          items,
          defaultExpanded: ["a"],
          onValueChange: (value) => picked.push(value),
        },
        (root) => Tree.Content(root, frame.rect),
      ),
  })
  app.press("end")
  app.press("pageup")
  app.press("down")
  assert.equal(app.screen()[0], "▾ Alpha")
  app.type("t")
  assert.equal(app.screen()[2], "  ▸ Two")
  app.press("enter")
  app.press("left")
  app.press("left")
  app.type("d")
  app.press("enter")
  app.type("b")
  app.press("enter")
  assert.deepEqual(picked, ["a2", "a", "b"])
})

test("a click on the marker toggles, and a click on the row selects", () => {
  const expansions: string[] = []
  const picked: string[] = []
  const app = createTestApp({
    mouse: true,
    columns: 20,
    rows: 8,
    view: (frame) =>
      Tree.Root(
        frame,
        {
          items,
          defaultExpanded: ["a"],
          onExpandedChange: (expanded, details) =>
            expansions.push(`${expanded.join(",")} ${details.reason}`),
          onValueChange: (value, details) => picked.push(`${value} ${details.reason}`),
        },
        (root) => Tree.Content(root, frame.rect),
      ),
  })
  app.click(0, 0)
  assert.deepEqual(app.screen().slice(0, 2), ["▸ Alpha", "▸ Beta"])
  assert.deepEqual(expansions, [" item-press"])
  assert.deepEqual(picked, [])

  app.click(0, 0)
  assert.deepEqual(app.screen().slice(0, 4), ["▾ Alpha", "    One", "  ▸ Two", "▸ Beta"])
  assert.deepEqual(picked, [])

  const beta = app.find("Beta")
  app.click(beta?.x ?? 0, beta?.y ?? 0)
  assert.deepEqual(picked, ["b item-press"])

  const one = app.find("One")
  app.click(one?.x ?? 0, one?.y ?? 0)
  assert.deepEqual(picked, ["b item-press", "a1 item-press"])
})

test("a thousand nodes draw only the rows in view, and scroll to the selection", () => {
  const many: readonly TreeItem[] = Array.from({ length: 10 }, (_rootIndex, rootIndex) => ({
    value: `root${rootIndex}`,
    label: `Root${rootIndex}`,
    children: Array.from({ length: 99 }, (_, child) => ({
      value: `root${rootIndex}c${child}`,
      label: `Child${rootIndex}.${child}`,
    })),
  }))
  const app = createTestApp({
    columns: 30,
    rows: 20,
    view: (frame) =>
      Tree.Root(frame, { items: many, defaultExpanded: many.map((item) => item.value) }, (root) =>
        Tree.Content(root, frame.rect),
      ),
  })
  assert.equal(
    flattenTree(
      many,
      many.map((item) => item.value),
    ).length,
    1000,
  )
  const first = app.screen()
  assert.equal(first.length, 20)
  assert.equal(first[0], "▾ Root0")
  assert.equal(first[19], "    Child0.18")

  app.press("end")
  const last = app.screen()
  assert.equal(last.length, 20)
  assert.equal(last[0], "    Child9.79")
  assert.equal(last[19], "    Child9.98")

  app.press("home")
  app.type("root9")
  assert.equal(app.screen()[19], "▾ Root9")
})

test("a tree keeps its hint as rows move, and when its owner refuses the keys", () => {
  const list: TreeItem[] = Array.from({ length: 1000 }, (_, index) => ({
    value: `node-${index}`,
    label: `Node${index}`,
    children: [{ value: `leaf-${index}`, label: `Leaf${index}` }],
  }))
  let at = "node-999"
  let state: { highlightIndex: number } | undefined
  const expansions: string[] = []
  const app = createTestApp({
    columns: 20,
    rows: 3,
    view: (frame) =>
      Tree.Root(
        frame,
        {
          items: list,
          highlighted: at,
          loop: false,
          onExpandedChange: (values) => expansions.push(values.join(",")),
        },
        (root) => {
          state = root.state
          Tree.Content(root, frame.rect)
        },
      ),
  })
  assert.deepEqual(app.screen(), ["▸ Node997", "▸ Node998", "▸ Node999"])
  app.press("right")
  assert.deepEqual(expansions, ["node-999"], "Right opens the row the hint names")
  const moved = list[999]!
  list.splice(999, 1)
  list.unshift(moved)
  app.frame.redraw()
  app.settle()
  assert.deepEqual(app.screen(), ["▾ Node999", "    Leaf999", "▸ Node0"])
  assert.equal(state?.highlightIndex, 0, "the hint follows the row a reorder moved")
  app.press("down")
  assert.equal(state?.highlightIndex, 0, "a refused key leaves the hint on the highlight")
  at = "node-1"
  app.frame.redraw()
  app.settle()
  assert.equal(state?.highlightIndex, 3, "the hint follows the row the owner picks")
})

interface MutableItem {
  value: string
  label: string
  children?: MutableItem[]
}

test("rows follow items, labels, children and controlled expansion changed in place", () => {
  const list: MutableItem[] = [
    { value: "a", label: "Alpha", children: [{ value: "a1", label: "One" }] },
    { value: "b", label: "Beta" },
  ]
  const expanded = ["a"]
  const picked: string[] = []
  const app = createTestApp({
    columns: 20,
    rows: 8,
    view: (frame) =>
      Tree.Root(
        frame,
        { items: list, expanded, onValueChange: (value) => picked.push(value) },
        (root) => Tree.Content(root, frame.rect),
      ),
  })
  assert.deepEqual(app.screen().slice(0, 3), ["▾ Alpha", "    One", "  Beta"])

  list[0]!.label = "Aardvark"
  list[0]!.children!.push({ value: "a2", label: "Two" })
  list.push({ value: "c", label: "Gamma", children: [{ value: "c1", label: "Child" }] })
  expanded.push("c")
  app.frame.redraw()
  assert.deepEqual(app.screen().slice(0, 6), [
    "▾ Aardvark",
    "    One",
    "    Two",
    "  Beta",
    "▾ Gamma",
    "    Child",
  ])

  app.press("end")
  app.press("enter")
  app.press("home")
  app.type("aard")
  app.press("enter")
  assert.deepEqual(picked, ["c1", "a"])
})

test("an agent selects and expands nodes by value", () => {
  const app = createTestApp({
    columns: 24,
    rows: 8,
    view: (frame) =>
      Tree.Root(frame, { id: "files", items }, (root) => Tree.Content(root, frame.rect)),
  })
  const agent = createAgent(app)
  const result = agent.act({
    steps: [
      { ref: "files", action: "expand", args: ["a"] },
      { ref: "files", action: "select", args: ["a2"] },
    ],
  })
  assert.equal(result.ok, true, result.error)
  const tree = result.snapshot.components[0]
  assert.deepEqual(tree?.state.expanded, ["a"])
  assert.equal(tree?.state.value, "a2")
  assert.deepEqual(
    tree?.items.map((item) => item.value),
    ["a", "a1", "a2", "b"],
  )
  assert.deepEqual(tree?.actions, ["select", "highlight", "expand", "collapse", "toggle"])
})

test("folding a branch over the highlighted row leaves the highlight on the branch", () => {
  const highlights: string[] = []
  let at = ""
  const app = createTestApp({
    mouse: true,
    columns: 20,
    rows: 8,
    view: (frame) =>
      Tree.Root(
        frame,
        {
          items,
          defaultExpanded: ["a", "a2", "b"],
          defaultHighlighted: "b1",
          autoFocus: true,
          onHighlight: (value, details) => highlights.push(`${value} ${details.reason}`),
        },
        (root) => {
          at = root.api.current()
          Tree.Content(root, frame.rect)
        },
      ),
  })
  assert.equal(at, "b1")
  // A click on Beta's marker folds it over its highlighted child.
  const beta = app.find("Beta")
  app.click(0, beta?.y ?? 0)
  assert.equal(at, "b")
  assert.deepEqual(highlights, ["b item-press"])
  // The keys go on from the branch, not from the top of the tree.
  app.press("up")
  assert.equal(at, "a2x")

  // Folding an outer branch moves the highlight up to it, past the folded ones between.
  app.click(0, 0)
  assert.equal(at, "a")
  assert.deepEqual(highlights.slice(-1), ["a item-press"])
  // A branch folded elsewhere leaves the highlight alone.
  app.press("down")
  assert.equal(at, "b")
  app.click(0, 0)
  app.click(0, 0)
  assert.equal(at, "b")
})

test("a tree expanded twenty thousand levels deep draws, and End reaches the last row", () => {
  const depth = 20000
  const root: TreeItem = { value: "node0", label: "Node0" }
  let at = root
  for (let index = 1; index < depth; index++) {
    const next: TreeItem = { value: `node${index}`, label: `Node${index}` }
    at.children = [next]
    at = next
  }
  const expanded = Array.from({ length: depth - 1 }, (_, index) => `node${index}`)
  let current = ""
  const app = createTestApp({
    columns: 20,
    rows: 8,
    view: (frame) =>
      Tree.Root(frame, { items: [root], defaultExpanded: expanded }, (tree) => {
        current = tree.api.current()
        Tree.Content(tree, frame.rect)
      }),
  })
  assert.equal(app.screen().length, 8)
  assert.equal(current, "node0")
  app.press("end")
  assert.equal(current, `node${depth - 1}`)
})

test("an agent selects a node in a branch with two hundred thousand children", () => {
  const wide: TreeItem = {
    value: "wide",
    label: "Wide",
    children: Array.from({ length: 200000 }, (_, index) => ({
      value: `child${index}`,
      label: `Child${index}`,
    })),
  }
  const app = createTestApp({
    columns: 24,
    rows: 8,
    view: (frame) =>
      Tree.Root(frame, { id: "files", items: [wide] }, (root) => Tree.Content(root, frame.rect)),
  })
  const agent = createAgent(app)
  const result = agent.act({
    steps: [{ ref: "files", action: "select", args: ["child199999"] }],
  })
  assert.equal(result.ok, true, result.error)
  const tree = result.snapshot.components[0]
  assert.equal(tree?.state.value, "child199999")
})

test("a controlled tree folded by its owner highlights the branch its row is inside", () => {
  let expanded: readonly string[] = ["a", "a2"]
  let at = ""
  const app = createTestApp({
    columns: 20,
    rows: 8,
    view: (frame) =>
      Tree.Root(frame, { items, expanded, highlighted: "a2x" }, (root) => {
        at = root.api.current()
        Tree.Content(root, frame.rect)
      }),
  })
  assert.equal(at, "a2x")
  expanded = ["a"]
  app.frame.redraw()
  app.settle()
  assert.equal(at, "a2")
  expanded = []
  app.frame.redraw()
  app.settle()
  assert.equal(at, "a")
  // A value the tree doesn't have still falls back to the first row.
  assert.equal(flattenTree(items, expanded)[0]?.value, "a")
})

test("the keys and typeahead skip a disabled node", () => {
  const some: readonly TreeItem[] = [
    { value: "a", label: "Alpha" },
    { value: "b", label: "Bravo", disabled: true },
    { value: "c", label: "Charlie" },
  ]
  const highlighted: string[] = []
  const picks: string[] = []
  const app = createTestApp({
    columns: 20,
    rows: 3,
    view: (frame: Frame) =>
      Tree.Root(
        frame,
        {
          items: some,
          loop: false,
          onHighlight: (value) => highlighted.push(value),
          onValueChange: (value) => picks.push(value),
        },
        (root) => Tree.Content(root, frame.rect),
      ),
  })
  assert.deepEqual(app.screen(), ["  Alpha", "  Bravo", "  Charlie"])
  app.press("down")
  app.press("b")
  assert.ok(!highlighted.includes("b"), highlighted.join(","))
  assert.equal(highlighted.at(-1), "c")
  app.press("enter")
  assert.deepEqual(picks, ["c"])
})

test("the keys stop at a disabled node below the fold", () => {
  const rows: readonly TreeItem[] = [
    { value: "a", label: "Alpha" },
    { value: "b", label: "Bravo" },
    { value: "c", label: "Charlie" },
    { value: "d", label: "Delta" },
    { value: "e", label: "Echo", disabled: true },
  ]
  const highlighted: string[] = []
  const app = createTestApp({
    columns: 20,
    rows: 3,
    view: (frame: Frame) =>
      Tree.Root(
        frame,
        { items: rows, loop: false, onHighlight: (value) => highlighted.push(value) },
        (root) => Tree.Content(root, frame.rect),
      ),
  })
  for (let press = 0; press < 4; press++) {
    app.press("down")
  }
  assert.ok(!highlighted.includes("e"), `Echo is disabled, drawn or not: ${highlighted.join(",")}`)
  assert.equal(highlighted.at(-1), "d")
  assert.deepEqual(app.screen(), ["  Bravo", "  Charlie", "  Delta"], "the view stays on Delta")
})
