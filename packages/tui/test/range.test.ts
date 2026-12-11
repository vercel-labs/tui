import assert from "node:assert/strict"
import { test } from "node:test"
import {
  cellOfValue,
  createRange,
  fractionOfValue,
  type Key,
  type KeyName,
  snapToStep,
  stepValue,
  valueAtCellValue,
} from "../src/index.ts"

function key(name: KeyName, extra: { shift?: boolean; alt?: boolean; ctrl?: boolean } = {}): Key {
  return {
    name,
    text: "",
    base: name,
    event: "press",
    ctrl: extra.ctrl === true,
    alt: extra.alt === true,
    shift: extra.shift === true,
    alone: true,
  }
}

test("snapping keeps the step's decimals and reaches both ends", () => {
  assert.equal(snapToStep(0.3, 0, 1, 0.1), 0.3)
  assert.equal(snapToStep(0.31, 0, 1, 0.1), 0.3)
  assert.equal(snapToStep(0.36, 0, 1, 0.1), 0.4)
  assert.equal(snapToStep(-5, 0, 10, 3), 0)
  assert.equal(snapToStep(99, 0, 10, 3), 10)
  assert.equal(snapToStep(4, 0, 10, 3), 3)
  assert.equal(stepValue(0.2, 0.1, 0, 1, 0.1), 0.3)
  assert.equal(snapToStep(0.30000000000000004, 0, 1, 0.1), 0.3)
})

type CommitRecord = { values: readonly number[]; reason: string; thumb: number }
function harness(
  values: number[] = [50],
  extra: { gap?: number; disabled?: boolean; step?: number } = {},
): {
  range: ReturnType<typeof createRange>
  commits: CommitRecord[]
  readonly values: readonly number[]
} {
  let current: readonly number[] = values
  const commits: CommitRecord[] = []
  const range = createRange({
    min: () => 0,
    max: () => 100,
    step: () => extra.step ?? 1,
    minStepsBetween: () => extra.gap ?? 0,
    disabled: () => extra.disabled === true,
    values: () => current,
    set: (next) => {
      current = next
      return true
    },
    onCommit: (next, details, thumb) =>
      commits.push({ values: next, reason: details.reason, thumb }),
  })
  return {
    range,
    commits,
    get values() {
      return current
    },
  }
}

test("the arrows step, Shift steps large, Alt small, and the page keys use the large step", () => {
  const run = harness()
  run.range.keys(key("right"))
  assert.deepEqual(run.values, [51])
  run.range.keys(key("up", { shift: true }))
  assert.deepEqual(run.values, [61])
  run.range.keys(key("down", { alt: true }))
  assert.deepEqual(run.values, [60])
  run.range.keys(key("pageup"))
  assert.deepEqual(run.values, [70])
  run.range.keys(key("pagedown"))
  assert.deepEqual(run.values, [60])
  run.range.keys(key("home"))
  assert.deepEqual(run.values, [0])
  run.range.keys(key("end"))
  assert.deepEqual(run.values, [100])
  run.range.keys(key("end"))
  assert.deepEqual(run.values, [100], "the ends stay")
})

test("a modified key that is not a step is left alone", () => {
  const run = harness()
  assert.equal(run.range.keys(key("right", { ctrl: true })), false)
  assert.deepEqual(run.values, [50])
  assert.equal(run.range.keys(key("char")), false)
})

test("values are clamped and sorted, and the nearest thumb is found", () => {
  const run = harness([80, 20, 50])
  assert.deepEqual(run.range.values(), [20, 50, 80])
  assert.equal(run.range.nearestThumb(48), 1)
  assert.equal(run.range.nearestThumb(90), 2)
})

test("thumbs stacked on one value take the direction of travel", () => {
  const run = harness([50, 50])
  assert.equal(run.range.nearestThumb(80), 1, "a value past the stack takes the highest thumb")
  assert.equal(run.range.nearestThumb(20), 0, "a value before the stack takes the lowest thumb")
  assert.equal(run.range.nearestThumb(50), 0, "a value on the stack keeps the lowest thumb")
  run.range.setThumb(run.range.nearestThumb(80), 80, "item-drag", null)
  assert.deepEqual(run.values, [50, 80], "a rightward drag moves the highest thumb")
  const back = harness([50, 50])
  back.range.setThumb(back.range.nearestThumb(20), 20, "item-drag", null)
  assert.deepEqual(back.values, [20, 50], "a leftward drag moves the lowest thumb")
})

test("three thumbs stacked on one value split the same way", () => {
  const run = harness([40, 40, 40])
  assert.equal(run.range.nearestThumb(70), 2)
  assert.equal(run.range.nearestThumb(10), 0)
})

test("a fractional step and a fractional origin stay on the same grid", () => {
  assert.equal(snapToStep(0.35, 0.05, 1, 0.1), 0.35)
  assert.equal(snapToStep(0.44, 0.05, 1, 0.1), 0.45)
  assert.equal(snapToStep(0.83, 0.05, 1, 0.25), 0.8)
})

test("a negative fractional origin keeps its precision", () => {
  assert.equal(snapToStep(-0.35, -0.55, 0, 0.1), -0.35)
  assert.equal(snapToStep(-0.34, -0.55, 0, 0.1), -0.35)
})

test("the maximum is reachable when it is off the step grid", () => {
  const run = harness([90], { step: 30 })
  assert.equal(run.range.keys(key("end")), true)
  assert.deepEqual(run.values, [100])
  run.range.setThumb(0, 100, "item-press", null)
  assert.deepEqual(run.values, [100])
})

test("an endpoint-only interval still offers the off-grid maximum", () => {
  let current: readonly number[] = [0.92, 0.95]
  const range = createRange({
    min: () => 0,
    max: () => 1,
    step: () => 0.3,
    values: () => current,
    set: (next) => {
      current = next
      return true
    },
  })
  assert.equal(range.setThumb(1, 0.95, "item-press", null), true)
  assert.deepEqual(current, [0.92, 1])
})

test("a neighbor limit that falls between grid points still keeps the gap", () => {
  const run = harness([0.35, 0.5, 1], { gap: 1, step: 0.25 })
  run.range.setThumb(1, 0.62, "item-press", null)
  assert.deepEqual(run.values, [0.35, 0.75, 1])
})

test("a vertical range puts the maximum at the top in both directions", () => {
  const axis = createRange({
    min: () => 0,
    max: () => 100,
    orientation: () => "vertical",
    values: () => [0],
    set: () => true,
  })
  assert.equal(axis.cellOf(100, 11), 0)
  assert.equal(axis.cellOf(0, 11), 10)
})

test("a thumb clamps between its neighbors and their minimum gap", () => {
  const run = harness([20, 50, 80], { gap: 5 })
  run.range.setThumb(1, 95, "item-press", null)
  assert.deepEqual(run.values, [20, 75, 80])
  run.range.setThumb(1, 0, "item-press", null)
  assert.deepEqual(run.values, [20, 25, 80])
  assert.deepEqual(harness([10]).range.values(), [10])
})

test("cell coordinates map both ways on a horizontal and a vertical track", () => {
  const run = harness()
  const horizontal = { x: 10, y: 0, columns: 101, rows: 1 }
  assert.equal(run.range.cellOf(50, 101), 50)
  assert.equal(run.range.valueAtCell(60, 0, horizontal), 50)
  assert.equal(run.range.valueAtCell(10, 0, horizontal), 0)
  assert.equal(run.range.valueAtCell(110, 0, horizontal), 100)
  assert.equal(run.range.fractionOf(25), 0.25)
  const vertical = harness()
  const track = { x: 0, y: 0, columns: 1, rows: 11 }
  const axis = createRange({
    min: () => 0,
    max: () => 100,
    orientation: () => "vertical",
    values: () => [0],
    set: () => true,
  })
  assert.equal(axis.valueAtCell(0, 0, track), 100, "the top is the maximum")
  assert.equal(axis.valueAtCell(0, 10, track), 0)
  assert.equal(vertical.range.cellOf(50, 11), 5)
})

test("commit fires once for a run of changes, and not when the value came back", () => {
  const run = harness()
  run.range.commit("keyboard-step", null)
  assert.equal(run.commits.length, 0, "nothing changed")
  run.range.keys(key("right"))
  run.range.keys(key("right"))
  run.range.commit("keyboard-step", null)
  assert.equal(run.commits.length, 1)
  assert.deepEqual(run.commits[0]?.values, [52])
  assert.equal(run.commits[0]?.reason, "keyboard-step")
  run.range.commit("keyboard-step", null)
  assert.equal(run.commits.length, 1, "a commit without a change does nothing")
  run.range.keys(key("right"))
  run.range.keys(key("left"))
  run.range.commit("keyboard-step", null)
  assert.equal(run.commits.length, 1, "a change that came back does not commit")
})

test("a disabled range takes no keys or thumb changes", () => {
  const run = harness([50], { disabled: true })
  assert.equal(run.range.keys(key("right")), false)
  assert.equal(run.range.setThumb(0, 60, "item-press", null), false)
  assert.deepEqual(run.values, [50])
})

test("the pure cell helpers agree with the range's methods", () => {
  const run = harness([50], { step: 5 })
  assert.equal(fractionOfValue(25, 0, 100), 0.25)
  assert.equal(fractionOfValue(-5, 0, 100), 0)
  assert.equal(fractionOfValue(150, 0, 100), 1)
  for (const length of [1, 2, 7, 40]) {
    for (const value of [0, 1, 31, 50, 73, 100]) {
      assert.equal(cellOfValue(value, 0, 100, length), run.range.cellOf(value, length))
    }
  }
  const track = { x: 3, y: 2, columns: 9, rows: 4 }
  for (let x = 0; x < 14; x++) {
    assert.equal(
      valueAtCellValue(x, 2, track, 0, 100, 5),
      run.range.valueAtCell(x, 2, track),
      `column ${x}`,
    )
  }
})

test("a vertical pure cell reads the maximum at the top", () => {
  const track = { x: 0, y: 0, columns: 4, rows: 5 }
  assert.equal(valueAtCellValue(0, 0, track, 0, 100, 5, true), 100)
  assert.equal(valueAtCellValue(0, 4, track, 0, 100, 5, true), 0)
  assert.equal(cellOfValue(100, 0, 100, 5, true), 0)
  assert.equal(cellOfValue(0, 0, 100, 5, true), 4)
})
