import assert from "node:assert/strict"
import { test } from "node:test"
import v8 from "node:v8"
import vm from "node:vm"
import { createCollection, type CollectionEntry } from "../src/index.ts"

const entries: CollectionEntry[] = [
  { value: "new", label: "New file" },
  { type: "separator" },
  {
    type: "group",
    label: "Edit",
    items: [
      { value: "rename", label: "Rename" },
      { value: "delete", label: "Delete", disabled: true },
    ],
  },
]

test("a collection reads items, groups, and separators as rows", () => {
  const collection = createCollection({ entries: () => entries })
  assert.deepEqual(
    collection.rows().map((row) => [row.kind, row.value, row.label, row.itemIndex, row.disabled]),
    [
      ["item", "new", "New file", 0, false],
      ["separator", "", "", -1, false],
      ["group", "", "Edit", -1, false],
      ["item", "rename", "Rename", 1, false],
      ["item", "delete", "Delete", 2, true],
    ],
  )
  assert.equal(collection.count(), 3)
  assert.deepEqual(collection.values(), ["new", "rename", "delete"])
  assert.equal(collection.itemAt(2)?.value, "delete")
  assert.equal(collection.indexOf("rename"), 1)
  assert.equal(collection.indexOf("Edit"), -1)
  assert.equal(collection.has("new"), true)
  assert.equal(collection.has("missing"), false)
  assert.equal(collection.labelOf("new"), "New file")
  assert.equal(collection.labelOf("missing"), "missing")
  assert.equal(collection.labelAt(1), "Rename")
  assert.equal(collection.labelAt(3), "")
  assert.equal(collection.isDisabled("delete"), true)
  assert.equal(collection.isDisabled("rename"), false)
  assert.equal(collection.isDisabledAt(2), true)
  assert.equal(collection.firstEnabled(), "new")
  assert.equal(collection.rowIndexOf("delete"), 4)
  assert.equal(collection.rowIndexOf("Edit"), -1)
})

test("a collection skips a disabled first item and reports none when all are disabled", () => {
  const partly: CollectionEntry[] = [
    { value: "one", label: "One", disabled: true },
    { value: "two", label: "Two" },
  ]
  assert.equal(createCollection({ entries: () => partly }).firstEnabled(), "two")
  const all: CollectionEntry[] = [
    { value: "one", label: "One", disabled: true },
    { value: "two", label: "Two", disabled: true },
  ]
  assert.equal(createCollection({ entries: () => all }).firstEnabled(), "")
})

test("a collection reads in-place changes when the generation changes", () => {
  let generation = 0
  const live: CollectionEntry[] = [{ value: "one", label: "One" }]
  const collection = createCollection({ entries: () => live, generation: () => generation })
  assert.equal(collection.count(), 1)
  live.push({ value: "two", label: "Two" })
  assert.equal(collection.count(), 1, "in place changes wait for the generation")
  generation++
  assert.equal(collection.count(), 2)
  assert.deepEqual(collection.values(), ["one", "two"])
  live.splice(0, 1)
  generation++
  assert.deepEqual(collection.values(), ["two"])
  assert.equal(collection.indexOf("one"), -1, "a value that left is not found")
  assert.deepEqual(
    collection.rows().map((row) => row.value),
    ["two"],
  )
})

test("a collection shrinks when its entries do", () => {
  let items = [
    { value: "a", label: "A" },
    { value: "b", label: "B" },
    { value: "c", label: "C" },
  ]
  let generation = 1
  const collection = createCollection({
    entries: () => items,
    generation: () => generation,
  })
  assert.equal(collection.rows().length, 3)
  assert.deepEqual(collection.values(), ["a", "b", "c"])
  items = [{ value: "b", label: "B" }]
  generation++
  assert.equal(collection.rows().length, 1)
  assert.deepEqual(collection.values(), ["b"])
  assert.equal(collection.count(), 1)
  assert.equal(collection.indexOf("a"), -1)
  assert.equal(collection.indexOf("b"), 0)
})

test("a collection reuses its rows and values between reads", () => {
  let generation = 0
  const collection = createCollection({ entries: () => entries, generation: () => generation })
  const rows = collection.rows()
  const row = rows[3]
  const values = collection.values()
  generation++
  assert.equal(collection.rows(), rows)
  assert.equal(collection.rows()[3], row)
  assert.equal(collection.values(), values)
})

test("a label falls back to the value", () => {
  const collection = createCollection({
    entries: () => [
      { value: "commit", label: "" },
      { type: "group", items: [{ value: "push", label: "" }] },
    ],
  })
  assert.equal(collection.labelOf("commit"), "commit")
  assert.equal(collection.labelAt(1), "push")
  assert.equal(collection.rows()[0]?.label, "commit")
})

test("a collection keeps its indexes right when items reorder", () => {
  let generation = 0
  const live: CollectionEntry[] = [
    { value: "a", label: "A" },
    { value: "b", label: "B" },
    { value: "c", label: "C" },
  ]
  const collection = createCollection({ entries: () => live, generation: () => generation })
  assert.equal(collection.indexOf("b"), 1)
  live.reverse()
  generation++
  assert.deepEqual(collection.values(), ["c", "b", "a"])
  assert.equal(collection.indexOf("a"), 2)
  assert.equal(collection.indexOf("c"), 0)
  assert.equal(collection.rowIndexOf("a"), 2)
  assert.equal(collection.itemAt(1)?.value, "b")
  live.length = 2
  generation++
  assert.deepEqual(collection.values(), ["c", "b"])
  assert.equal(collection.indexOf("a"), -1)
  assert.equal(collection.rowIndexOf("a"), -1)
})

test("a fixed-size collection refreshed with fresh values keeps its indexes bounded", () => {
  // The gc hook is a Node.js flag's global, not part of the typed program.
  v8.setFlagsFromString("--expose-gc")
  const collect = vm.runInNewContext("gc") as () => void
  const size = 1000
  const refreshes = 200
  let items: CollectionEntry[] = []
  let generation = 0
  const collection = createCollection({ entries: () => items, generation: () => generation })
  const fresh = (tag: string) =>
    Array.from({ length: size }, (_, index) => ({
      value: `${tag}-${index}`,
      label: `Item ${index}`,
    }))
  items = fresh("start")
  generation++
  collection.values()
  collection.rows()
  collect()
  const before = process.memoryUsage().heapUsed
  for (let refresh = 0; refresh < refreshes; refresh++) {
    items = fresh(`r${refresh}`)
    generation++
    collection.values()
    collection.rows()
  }
  collect()
  const growth = process.memoryUsage().heapUsed - before
  assert.ok(growth < 4 * 1024 * 1024, `retained ${(growth / 1024 / 1024).toFixed(1)} MiB`)
})
