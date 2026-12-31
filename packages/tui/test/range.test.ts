import assert from "node:assert/strict"
import { test } from "node:test"
import {
  cellOfValue,
  createRange,
  fractionOfValue,
  type Key,
  type KeyName,
  rangeKey,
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
  extra: { gap?: number; disabled?: boolean; step?: number; min?: number; max?: number } = {},
): {
  range: ReturnType<typeof createRange>
  commits: CommitRecord[]
  readonly values: readonly number[]
} {
  let current: readonly number[] = values
  const commits: CommitRecord[] = []
  const range = createRange({
    min: () => extra.min ?? 0,
    max: () => extra.max ?? 100,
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

test("a neighbor just past a grid point stops on the next grid point in both directions", () => {
  const left = harness([1.0000000001, 8], { step: 1 })
  left.range.keys(key("home"), 1)
  assert.deepEqual(left.values, [1.0000000001, 2])
  const right = harness([2, 7.9999999999], { step: 1, max: 10 })
  right.range.keys(key("end"), 0)
  assert.deepEqual(right.values, [7, 7.9999999999])
})

test("a gap next to an off-grid neighbor stops on the grid in both directions", () => {
  const left = harness([1.0000000001, 8], { step: 1, gap: 1 })
  left.range.setThumb(1, 0, "item-drag", null)
  assert.deepEqual(left.values, [1.0000000001, 3])
  const right = harness([2, 7.9999999999], { step: 1, gap: 1, max: 10 })
  right.range.setThumb(0, 10, "item-drag", null)
  assert.deepEqual(right.values, [6, 7.9999999999])
})

test("a gap on fractional thirds holds without drifting a step", () => {
  const step = 1 / 3
  const top = snapToStep(5 / 3, 0, 10, step)
  const lower = harness([1, top], { step, gap: 2, max: 10 })
  lower.range.keys(key("end"), 0)
  assert.deepEqual(lower.values, [1, top])
  const upper = harness([1, top], { step, gap: 2, max: 10 })
  upper.range.keys(key("home"), 1)
  assert.deepEqual(upper.values, [1, top])
})

test("a gap on fractional sevenths holds without drifting a step", () => {
  const step = 1 / 7
  const bottom = snapToStep(2 / 7, 0, 1, step)
  const top = snapToStep(5 / 7, 0, 1, step)
  const lower = harness([bottom, top], { step, gap: 3, max: 1 })
  lower.range.keys(key("end"), 0)
  assert.deepEqual(lower.values, [bottom, top])
  const upper = harness([bottom, top], { step, gap: 3, max: 1 })
  upper.range.keys(key("home"), 1)
  assert.deepEqual(upper.values, [bottom, top])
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

test("a step that is not finite or above zero falls back to one", () => {
  for (const step of [Number.NaN, Number.POSITIVE_INFINITY, 0, -2]) {
    assert.equal(snapToStep(4.6, 0, 10, step), 5)
    assert.equal(stepValue(4, 1, 0, 10, step), 5)
  }
  const run = harness([50], { step: Number.POSITIVE_INFINITY })
  run.range.keys(key("right"))
  assert.deepEqual(run.values, [51])
  run.range.keys(key("pageup"))
  assert.deepEqual(run.values, [61])
})

test("a bound that is not finite falls back and keeps the range in order", () => {
  assert.equal(snapToStep(4.6, Number.NaN, 10, 1), 5)
  assert.equal(snapToStep(-4, Number.NaN, 10, 1), 0)
  assert.equal(snapToStep(5, 0, Number.POSITIVE_INFINITY, 1), 0)
  assert.equal(cellOfValue(5, Number.NaN, 10, 11), 5)
  assert.equal(cellOfValue(5, 0, 10, Number.NaN), 0)
  assert.equal(fractionOfValue(5, 0, Number.POSITIVE_INFINITY), 0)
  const run = harness([50], { min: Number.NaN, max: Number.POSITIVE_INFINITY })
  assert.deepEqual(run.range.values(), [0])
  assert.equal(run.range.setThumb(0, 100, "item-drag", null), false)
  assert.deepEqual(run.values, [50], "a collapsed range takes no thumb change")
})

test("a thumb that is not a number lands on a finite end", () => {
  const track = { x: 0, y: 0, columns: 11, rows: 1 }
  assert.equal(snapToStep(Number.NaN, 0, 10, 1), 0)
  assert.equal(snapToStep(Number.POSITIVE_INFINITY, 0, 10, 1), 10)
  assert.equal(snapToStep(Number.NEGATIVE_INFINITY, 0, 10, 1), 0)
  assert.equal(valueAtCellValue(Number.NaN, 0, track, 0, 100, 1), 0)
  assert.equal(valueAtCellValue(Number.POSITIVE_INFINITY, 0, track, 0, 100, 1), 100)
  assert.equal(valueAtCellValue(Number.NEGATIVE_INFINITY, 0, track, 0, 100, 1), 0)
  const run = harness([Number.NaN, 80, 20])
  assert.deepEqual(run.range.values(), [0, 20, 80])
  run.range.setThumb(0, Number.NaN, "item-press", null)
  run.range.commit("item-press", null)
  assert.equal(run.commits.length, 0)
})

test("a span as wide as a double keeps its middle and its ends", () => {
  const most = Number.MAX_VALUE
  const track = { x: 0, y: 0, columns: 11, rows: 1 }
  assert.equal(fractionOfValue(0, -most, most), 0.5)
  assert.equal(fractionOfValue(most / 2, -most, most), 0.75)
  assert.equal(cellOfValue(0, -most, most, 11), 5)
  assert.equal(valueAtCellValue(0, 0, track, -most, most, 1), -most)
  assert.equal(valueAtCellValue(5, 0, track, -most, most, 1), 0)
  assert.equal(valueAtCellValue(10, 0, track, -most, most, 1), most)
  assert.equal(snapToStep(1e308, -most, most, 1), 1e308)
  const run = harness([0], { min: -most, max: most })
  assert.equal(run.range.fractionOf(0), 0.5)
  assert.equal(run.range.valueAtCell(5, 0, track), 0)
})

test("a step as wide as the span snaps on the grid, not on the overflow", () => {
  const most = Number.MAX_VALUE
  assert.equal(snapToStep(most / 4, -most, most, most), 0)
  assert.equal(snapToStep(-most / 4, -most, most, most), 0)
  assert.equal(snapToStep(most / 2, -most, most, most), most)
  const halved = snapToStep(most / 2, -most, most, most * 0.75)
  assert.equal(Math.abs(halved - most / 2) <= most * Number.EPSILON * 4, true, `${halved}`)
})

test("a step too small to divide the span keeps the value itself", () => {
  const smallest = Number.MIN_VALUE
  assert.equal(snapToStep(0.5, 0, 1, smallest), 0.5)
  assert.equal(stepValue(0.5, 0.25, 0, 1, smallest), 0.75)
  const run = harness([0.5], { step: smallest })
  run.range.keys(key("right"))
  assert.deepEqual(run.values, [0.5 + smallest])
})

test("a gap keeps its size at every scale and next to an off-grid end", () => {
  const unit = harness([0, 2.8], { step: 1, gap: 1, max: 2.8 })
  assert.equal(unit.range.setThumb(0, 100, "item-drag", null), true)
  assert.deepEqual(unit.values, [1, 2.8])
  const tiny = harness([0, 2.8e-15], { step: 1e-15, gap: 1, max: 2.8e-15 })
  assert.equal(tiny.range.setThumb(0, 1, "item-drag", null), true)
  assert.deepEqual(tiny.values, [1e-15, 2.8e-15])
})

test("a grid point past the double range falls back to the finite endpoint", () => {
  const top = harness([1.0000000001e308, Number.MAX_VALUE], { step: 1e308, max: Number.MAX_VALUE })
  top.range.keys(key("home"), 1)
  assert.deepEqual(top.values, [1.0000000001e308, Number.MAX_VALUE])
  const bottom = harness([-Number.MAX_VALUE, -1.0000000001e308], {
    step: 1e308,
    min: -Number.MAX_VALUE,
    max: 0,
  })
  bottom.range.keys(key("end"), 0)
  assert.deepEqual(bottom.values, [-Number.MAX_VALUE, -1.0000000001e308])
})

test("a gap narrower than the rounding precision still holds", () => {
  const size = 1e-13
  const run = harness([0, size], { step: size, gap: 1, max: 1 })
  assert.equal(run.range.setThumb(1, 0, "item-drag", null), false)
  assert.equal(run.range.setThumb(0, size, "item-drag", null), false)
  assert.deepEqual(run.values, [0, size])
  const moved = harness([0], { step: size, max: 1 })
  moved.range.keys(key("right"))
  assert.deepEqual(moved.values, [size])
})

test("a gap that lands on a grid point does not move a thumb on its own", () => {
  const neighbors = harness([0.2, 0.3], { step: 0.1, gap: 1 })
  assert.equal(neighbors.range.setThumb(1, 0.3, "item-drag", null), false)
  assert.equal(neighbors.range.setThumb(0, 0.4, "item-drag", null), false, "the gap holds")
  assert.equal(neighbors.range.setThumb(1, 0.4, "item-drag", null), true)
  assert.deepEqual(neighbors.values, [0.2, 0.4])
  const stacked = harness([0.3, 0.3], { step: 0.1 })
  assert.equal(stacked.range.setThumb(1, 0.30000000000000004, "item-drag", null), false)
  assert.equal(stacked.range.setThumb(0, 0.3, "item-drag", null), false)
  assert.deepEqual(stacked.values, [0.3, 0.3])
})

test("an extreme range keeps every thumb finite, sorted and inside the bounds", () => {
  const sizes = [0, -1, 1e-13, Number.MIN_VALUE, Number.NaN, Number.POSITIVE_INFINITY]
  const lows = [0, -0.5, Number.NaN, -Number.MAX_VALUE]
  const highs = [100, -20, Number.NaN, Number.MAX_VALUE]
  const names: KeyName[] = ["right", "end", "left"]
  for (const step of sizes) {
    for (const min of lows) {
      for (const max of highs) {
        const where = `[${min}, ${max}] step ${step}`
        const low = Number.isFinite(min) ? min : 0
        const high = Number.isFinite(max) && max > low ? max : low
        const run = harness([50, 50], { step, min, max, gap: 1 })
        for (const name of names) {
          run.range.keys(key(name))
          const values = run.range.values()
          assert.equal(values.length, 2, where)
          for (const value of values) {
            assert.equal(Number.isFinite(value) && value >= low && value <= high, true, where)
          }
          assert.equal((values[0] ?? 0) <= (values[1] ?? 0), true, where)
        }
      }
    }
  }
})

/** A key press, for the helpers that take one. */
function pressKey(name: KeyName, extra: Partial<Key> = {}): Key {
  return {
    name,
    text: "",
    base: name,
    event: "press",
    ctrl: false,
    alt: false,
    shift: false,
    alone: true,
    ...extra,
  }
}

test("a key moves a value on its step grid, and leaves Ctrl and Alt alone", () => {
  assert.equal(rangeKey(50, pressKey("right"), 0, 100, 5), 55)
  assert.equal(rangeKey(50, pressKey("up"), 0, 100, 5), 55)
  assert.equal(rangeKey(50, pressKey("left"), 0, 100, 5), 45)
  assert.equal(rangeKey(50, pressKey("down"), 0, 100, 5), 45)
  assert.equal(rangeKey(50, pressKey("home"), 0, 100, 5), 0)
  assert.equal(rangeKey(50, pressKey("end"), 0, 100, 5), 100)
  assert.equal(rangeKey(50, pressKey("pageup"), 0, 100, 1), 60, "PageUp moves up, as createRange does")
  assert.equal(rangeKey(50, pressKey("pagedown"), 0, 100, 1), 40, "PageDown moves down")
  assert.equal(rangeKey(50, pressKey("pageup"), 0, 100, 5), 100, "and clamps at the high end")
  assert.equal(rangeKey(50, pressKey("pagedown"), 0, 100, 5), 0, "and at the low end")
  assert.equal(rangeKey(3, pressKey("left"), 0, 10, 3), 0, "the grid starts at the low end")
  assert.equal(rangeKey(50, pressKey("enter"), 0, 100, 5), null)
  assert.equal(rangeKey(50, pressKey("right", { ctrl: true }), 0, 100, 5), null)
  assert.equal(rangeKey(50, pressKey("right", { alt: true }), 0, 100, 5), null)
})
