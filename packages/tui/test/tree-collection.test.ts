import assert from "node:assert/strict"
import { test } from "node:test"
import {
  createTestApp,
  createTreeCollection,
  flattenTree,
  text,
  treeFromPaths,
  type TreeItem,
} from "../src/index.ts"

const items: TreeItem[] = [
  {
    value: "src",
    label: "src",
    children: [
      { value: "src/app.ts", label: "app.ts" },
      {
        value: "src/ui",
        label: "ui",
        children: [
          { value: "src/ui/button.ts", label: "button.ts", disabled: true },
          { value: "src/ui/input.ts", label: "input.ts" },
        ],
      },
    ],
  },
  { value: "readme", label: "README.md" },
  { value: "docs", label: "docs", children: [{ value: "docs/guide", label: "guide.md" }] },
]

test("a collection reads the visible rows and values", () => {
  const tree = createTreeCollection({ items: () => items, expanded: () => ["src"] })
  assert.deepEqual(tree.values(), ["src", "src/app.ts", "src/ui", "readme", "docs"])
  assert.deepEqual(
    tree.rows().map((row) => [row.value, row.depth, row.parent, row.hasChildren, row.expanded]),
    [
      ["src", 0, "", true, true],
      ["src/app.ts", 1, "src", false, false],
      ["src/ui", 1, "src", true, false],
      ["readme", 0, "", false, false],
      ["docs", 0, "", true, false],
    ],
  )
  assert.equal(tree.rows()[0]?.disabled, false)
  assert.equal(tree.row("src/ui/button.ts"), undefined)
  assert.equal(tree.indexOf("src/ui"), 2)
  assert.equal(tree.indexOf("src/ui/button.ts"), -1)
})

test("every node is found, including inside a folded branch", () => {
  const tree = createTreeCollection({ items: () => items, expanded: () => ["src"] })
  assert.equal(tree.node("src/ui/button.ts")?.label, "button.ts")
  assert.equal(tree.isDisabled("src/ui/button.ts"), true)
  assert.equal(tree.parentOf("src/ui/button.ts"), "src/ui")
  assert.deepEqual(tree.childrenOf("src/ui"), ["src/ui/button.ts", "src/ui/input.ts"])
  assert.deepEqual(tree.ancestorsOf("src/ui/button.ts"), ["src", "src/ui"])
  assert.deepEqual(tree.descendantsOf("src"), [
    "src/app.ts",
    "src/ui",
    "src/ui/button.ts",
    "src/ui/input.ts",
  ])
})

test("a value inside a folded branch points at its nearest visible ancestor", () => {
  const tree = createTreeCollection({ items: () => items, expanded: () => ["src"] })
  assert.equal(tree.visibleAbove("src/ui/button.ts"), "src/ui")
  assert.equal(tree.visibleAbove("readme"), "")
  tree.rows()
  assert.equal(tree.visibleAbove("docs/guide"), "docs")
})

test("branch values cover the whole tree, a parent's children, and a subtree", () => {
  const tree = createTreeCollection({ items: () => items, expanded: () => [] })
  assert.deepEqual(tree.branchValues().toSorted(), ["docs", "src", "src/ui"])
  assert.deepEqual(tree.branchValues(""), ["src", "docs"])
  assert.deepEqual(tree.branchValues("src"), ["src/ui"])
  assert.deepEqual(tree.subtreeBranches("src").toSorted(), ["src", "src/ui"])
  assert.deepEqual(tree.subtreeBranches("readme"), [])
})

test("a cycle does not repeat a branch or loop", () => {
  const a: TreeItem = { value: "a", label: "a" }
  const b: TreeItem = { value: "b", label: "b", children: [a] }
  a.children = [b]
  const tree = createTreeCollection({ items: () => [a], expanded: () => [] })
  assert.deepEqual(tree.subtreeBranches("a"), ["a", "b"])
  assert.deepEqual(tree.branchValues(), ["a", "b"])
})

test("flattenTree keeps the old shape and adds disabled", () => {
  assert.deepEqual(
    flattenTree(items, ["src"]).map((row) => row.value),
    ["src", "src/app.ts", "src/ui", "readme", "docs"],
  )
  assert.equal(flattenTree(items, ["src", "src/ui"])[3]?.disabled, true)
})

test("the rows are cached until the items, expansion, or generation change", () => {
  const expanded = ["src"]
  let generation = 0
  const tree = createTreeCollection({
    items: () => items,
    expanded: () => expanded,
    generation: () => generation,
  })
  const before = tree.rows()
  assert.equal(tree.rows(), before)
  expanded.push("src/ui")
  assert.equal(tree.rows(), before, "an in-place change waits for the generation")
  generation++
  assert.equal(tree.rows().length, 7)
})

test("treeFromPaths nests paths, folds empty folders, and puts folders first", () => {
  assert.deepEqual(treeFromPaths(["src/app.ts", "README.md", "src/ui/", "docs/guide.md"]), [
    {
      value: "docs",
      label: "docs/",
      children: [{ value: "docs/guide.md", label: "guide.md" }],
    },
    {
      value: "src",
      label: "src/",
      children: [
        { value: "src/ui", label: "ui/" },
        { value: "src/app.ts", label: "app.ts" },
      ],
    },
    { value: "README.md", label: "README.md" },
  ])
})

function chainOf(depth: number): TreeItem {
  const root: TreeItem = { value: "node0", label: "Node0" }
  let at = root
  for (let index = 1; index < depth; index++) {
    const next: TreeItem = { value: `node${index}`, label: `Node${index}` }
    at.children = [next]
    at = next
  }
  return root
}

test("a chain twenty thousand levels deep flattens, and its indexes read", () => {
  const depth = 20000
  const root = chainOf(depth)
  const expanded = Array.from({ length: depth - 1 }, (_, index) => `node${index}`)
  const rows = flattenTree([root], expanded)
  assert.equal(rows.length, depth)
  assert.equal(rows[depth - 1]?.value, `node${depth - 1}`)
  assert.equal(rows[depth - 1]?.depth, depth - 1)

  const tree = createTreeCollection({ items: () => [root], expanded: () => expanded })
  assert.equal(tree.rows().length, depth)
  assert.equal(tree.indexOf(`node${depth - 1}`), depth - 1)
  assert.equal(tree.row(`node${depth - 1}`)?.parent, `node${depth - 2}`)
  assert.equal(tree.descendantsOf("node0").length, depth - 1)
  assert.deepEqual(tree.subtreeBranches("node0"), expanded)
})

test("treeFromPaths builds a path ten thousand levels deep", () => {
  const depth = 10000
  const parts = Array.from({ length: depth }, (_, index) => `p${index}`)
  const built = treeFromPaths([parts.join("/")])
  assert.equal(built.length, 1)
  let item = built[0] as TreeItem
  let levels = 1
  while (item.children?.length) {
    item = item.children[0] as TreeItem
    levels++
  }
  assert.equal(levels, depth)
  assert.equal(item.value, parts.join("/"))
})

test("subtree branches read a branch with two hundred thousand children", () => {
  const wide: TreeItem = {
    value: "wide",
    label: "Wide",
    children: Array.from({ length: 200000 }, (_, index) => ({
      value: `child${index}`,
      label: `Child${index}`,
    })),
  }
  const tree = createTreeCollection({ items: () => [wide], expanded: () => [] })
  assert.deepEqual(tree.subtreeBranches("wide"), ["wide"])
})

test("a label getter that throws leaves nothing behind for the next walk", () => {
  let reads = 0
  let failAt = 3
  const read = (value: string): TreeItem => ({
    value,
    get label() {
      reads++
      if (reads === failAt) {
        throw new Error("label")
      }
      return value.toUpperCase()
    },
  })
  const withGetters: TreeItem[] = [
    { value: "a", label: "A", children: [read("a1"), read("a2")] },
    read("b"),
  ]
  assert.throws(() => flattenTree(withGetters, ["a"]), /label/)
  failAt = -1
  assert.deepEqual(
    flattenTree(withGetters, ["a"]).map((row) => [row.value, row.label]),
    [
      ["a", "A"],
      ["a1", "A1"],
      ["a2", "A2"],
      ["b", "B"],
    ],
  )
})

test("a children getter that walks another tree leaves the outer rows alone", () => {
  const other: TreeItem[] = [{ value: "o", label: "O", children: [{ value: "o1", label: "O1" }] }]
  let entered = false
  const outer: TreeItem[] = [
    {
      value: "x",
      label: "X",
      get children() {
        if (!entered) {
          entered = true
          flattenTree(other, ["o"])
        }
        return [{ value: "x1", label: "X1" }]
      },
    },
  ]
  assert.deepEqual(
    flattenTree(outer, ["x"]).map((row) => [row.value, row.depth, row.parent]),
    [
      ["x", 0, ""],
      ["x1", 1, "x"],
    ],
  )
  assert.deepEqual(
    flattenTree(other, ["o"]).map((row) => row.value),
    ["o", "o1"],
  )
})

test("a node that contains itself is drawn once", () => {
  const loop: TreeItem = { value: "loop", label: "Loop" }
  loop.children = [loop]
  assert.deepEqual(
    flattenTree([loop], ["loop"]).map((row) => row.value),
    ["loop"],
  )
  const tree = createTreeCollection({ items: () => [loop], expanded: () => ["loop"] })
  assert.deepEqual(tree.values(), ["loop"])
})

test("a test app can draw the rows the collection reads", () => {
  let expanded: readonly string[] = []
  const tree = createTreeCollection({
    items: () => items,
    expanded: () => expanded,
    generation: () => expanded.length,
  })
  const app = createTestApp({
    columns: 20,
    rows: 8,
    view: (frame) => {
      const rows = tree.rows()
      for (let index = 0; index < rows.length && index < frame.rect.rows; index++) {
        text(frame, frame.rect.x, frame.rect.y + index, rows[index]?.label ?? "")
      }
    },
    keys: (key) => {
      if (key.name === "right" && expanded.length === 0) {
        expanded = ["src"]
        return true
      }
      return false
    },
  })
  assert.deepEqual(app.screen(), ["src", "README.md", "docs", "", "", "", "", ""])
  app.press("right")
  assert.deepEqual(app.screen().slice(0, 5), ["src", "app.ts", "ui", "README.md", "docs"])
})
