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

test("a tree deeper than the call stack flattens, reads and builds from paths", () => {
  const depth = 20000
  const open: string[] = []
  const top: TreeItem = { value: "d0", label: "" }
  let deepest = top
  for (let level = 1; level < depth; level++) {
    const child: TreeItem = { value: `d${level}`, label: "" }
    deepest.children = [child]
    open.push(deepest.value)
    deepest = child
  }
  const rows = flattenTree([top], open)
  assert.equal(rows.length, depth)
  assert.equal(rows[depth - 1]?.depth, depth - 1)
  assert.equal(rows[depth - 1]?.parent, `d${depth - 2}`)
  const tree = createTreeCollection({ items: () => [top], expanded: () => open })
  assert.equal(tree.rows().length, depth)
  assert.equal(tree.indexOf(`d${depth - 1}`), depth - 1)
  assert.equal(tree.descendantsOf("d0").length, depth - 1)
  assert.equal(tree.subtreeBranches("d0").length, depth - 1)
  // A path's values repeat its parents' text, so it goes half as deep to stay quick.
  let built: TreeItem | undefined = treeFromPaths([
    Array.from({ length: depth / 2 }, () => "a").join("/"),
  ])[0]
  let levels = 0
  while (built) {
    levels++
    built = built.children?.[0]
  }
  assert.equal(levels, depth / 2)
})

test("a branch with 200k children reads its branches without spreading them", () => {
  const children: TreeItem[] = []
  for (let index = 0; index < 200000; index++) {
    children.push({ value: `f${index}`, label: "" })
  }
  children.push({ value: "last", label: "", children: [{ value: "last/x", label: "" }] })
  const tree = createTreeCollection({
    items: () => [{ value: "root", label: "", children }],
    expanded: () => ["root"],
  })
  const branches = tree.subtreeBranches("root")
  assert.deepEqual(branches, ["root", "last"])
})

test("a node that contains itself is still drawn once, however it's read", () => {
  const loop: TreeItem = { value: "loop", label: "" }
  loop.children = [{ value: "leaf", label: "" }, loop]
  assert.deepEqual(
    flattenTree([loop], ["loop"]).map((row) => `${row.depth}:${row.value}:${row.parent}`),
    ["0:loop:", "1:leaf:loop"],
  )
  const tree = createTreeCollection({ items: () => [loop], expanded: () => ["loop"] })
  assert.deepEqual(tree.values(), ["loop", "leaf"])
  assert.deepEqual(tree.subtreeBranches("loop"), ["loop"])
})

const fail = () => {
  throw new Error("boom")
}

test("a getter that throws mid-walk leaves nothing behind for the next call", () => {
  const throwing: TreeItem = {
    value: "c",
    get label() {
      return fail()
    },
  }
  const nested: TreeItem = { value: "b", label: "", children: [throwing] }
  const broken: TreeItem[] = [
    { value: "a", label: "", children: [nested, { value: "z", label: "" }] },
  ]
  assert.throws(() => flattenTree(broken, ["a", "b"]), /boom/)
  const plain = [
    { value: "p", label: "", children: [{ value: "q", label: "" }] },
    { value: "r", label: "" },
  ]
  assert.deepEqual(
    flattenTree(plain, ["p"]).map((row) => `${row.depth}:${row.value}:${row.parent}`),
    ["0:p:", "1:q:p", "0:r:"],
  )
})

test("a children getter that flattens another tree does not disturb the outer walk", () => {
  const inner = [{ value: "i", label: "" }]
  let innerRows: string[] = []
  const deep = {
    value: "d",
    label: "",
    get children() {
      innerRows = flattenTree(inner, []).map((row) => `${row.depth}:${row.value}:${row.parent}`)
      return [{ value: "e", label: "" }]
    },
  }
  const outer = [{ value: "a", label: "", children: [deep, { value: "z", label: "" }] }]
  assert.deepEqual(
    flattenTree(outer, ["a", "d"]).map((row) => `${row.depth}:${row.value}:${row.parent}`),
    ["0:a:", "1:d:a", "2:e:d", "1:z:a"],
  )
  assert.deepEqual(innerRows, ["0:i:"])
})
