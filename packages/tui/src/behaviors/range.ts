import type { CommitDetails } from "../primitive/primitive.ts"
import type { Rect } from "../cells/cells.ts"
import type { Key } from "../terminal/keys.ts"

/** Which way a range runs. @experimental */
type RangeOrientation = "horizontal" | "vertical"

/** @experimental */
interface RangeOptions {
  /** The lowest value. */
  min: () => number
  /** The highest value. */
  max: () => number
  /** How far one step moves. 1 unless set. */
  step?: () => number
  /** How far Shift with an arrow and the page keys move. `step * 10` unless set. */
  largeStep?: () => number
  /** How far Alt with an arrow moves. `step` unless set. */
  smallStep?: () => number
  /** How many steps neighboring thumbs stay apart. 0 unless set. */
  minStepsBetween?: () => number
  /** Which way it runs. `"horizontal"` unless set. */
  orientation?: () => RangeOrientation
  /** Whether it takes keys and pointer values. False unless set. */
  disabled?: () => boolean
  /** The values now, one per thumb, sorted. */
  values: () => readonly number[]
  /** Stores one thumb's value. True when it changed. */
  set: (values: readonly number[], reason: string, key: Key | null, thumb: number) => boolean
  /** Runs once an interaction that changed the values ends. */
  onCommit?: (values: readonly number[], details: CommitDetails, thumb: number) => void
}

function precisionOf(step: number) {
  if (!Number.isFinite(step) || step === 0) {
    return 0
  }
  const text = String(step)
  const cut = text.indexOf("e-")
  const mantissa = cut < 0 ? text : text.slice(0, cut)
  const exponent = cut < 0 ? 0 : Number(text.slice(cut + 2))
  const dot = mantissa.indexOf(".")
  const decimals = (dot < 0 ? 0 : mantissa.length - dot - 1) + exponent
  return Math.max(0, Math.min(12, decimals))
}

function round(value: number, precision: number) {
  const scale = 10 ** precision
  return Math.round(value * scale) / scale
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}

// The last grid's precision, so a hot call with the same step does not re-read its text.
let gridMin = Number.NaN
let gridStep = Number.NaN
let gridPrecision = 0

function gridPrecisionOf(min: number, step: number) {
  if (min !== gridMin || step !== gridStep) {
    gridMin = min
    gridStep = step
    gridPrecision = Math.max(precisionOf(min), precisionOf(step))
  }
  return gridPrecision
}

/**
 * `value` snapped to the step grid that starts at `min`, with the ends reachable; the decimal
 * precision of `step` is kept, so small steps do not drift.
 * @experimental
 */
function snapToStep(value: number, min: number, max: number, step: number) {
  if (!(max > min)) {
    return min
  }
  if (value <= min) {
    return min
  }
  if (value >= max) {
    return max
  }
  const size = step > 0 ? step : 1
  const snapped = min + Math.round((value - min) / size) * size
  return clamp(round(snapped, gridPrecisionOf(min, size)), min, max)
}

/** `value` moved by `delta` on the step grid, clamped to the bounds. @experimental */
function stepValue(value: number, delta: number, min: number, max: number, step: number) {
  return snapToStep(value + delta, min, max, step)
}

/** The fraction of a value between the bounds, 0 to 1. @experimental */
function fractionOfValue(value: number, min: number, max: number) {
  return max > min ? clamp((value - min) / (max - min), 0, 1) : 0
}

/** The cell a value sits on along a track of `length` cells, snapped to the cell grid. @experimental */
function cellOfValue(value: number, min: number, max: number, length: number, vertical = false) {
  if (length <= 1) {
    return 0
  }
  const fraction = fractionOfValue(value, min, max)
  return Math.round((vertical ? 1 - fraction : fraction) * (length - 1))
}

/** The snapped value at a cell on a track. @experimental */
function valueAtCellValue(
  x: number,
  y: number,
  track: Rect,
  min: number,
  max: number,
  step: number,
  vertical = false,
) {
  const length = vertical ? track.rows : track.columns
  const at = vertical ? y - track.y : x - track.x
  const fraction = length <= 1 ? 0 : clamp(at / (length - 1), 0, 1)
  return snapToStep(min + (vertical ? 1 - fraction : fraction) * (max - min), min, max, step)
}

/**
 * A number or a row of thumbs in a range: the step grid, cell coordinates, the nearest thumb,
 * neighbor clamping, keys, and one commit when an interaction ends.
 * @experimental
 */
function createRange(options: RangeOptions) {
  let pending: { start: readonly number[]; thumb: number } | null = null
  let cachedMin = Number.NaN
  let cachedStep = Number.NaN
  let cachedPrecision = 0

  /** The snap precision of `min` and `step`, read again only when either changes. */
  function snapPrecision(low: number, size: number) {
    if (low !== cachedMin || size !== cachedStep) {
      cachedMin = low
      cachedStep = size
      cachedPrecision = Math.max(precisionOf(low), precisionOf(size))
    }
    return cachedPrecision
  }

  /** `value` snapped to the grid, with the precision cached instead of read from its text. */
  function snap(value: number, low: number, high: number, size: number) {
    if (!(high > low)) {
      return low
    }
    if (value <= low) {
      return low
    }
    if (value >= high) {
      return high
    }
    const snapped = low + Math.round((value - low) / size) * size
    return clamp(round(snapped, snapPrecision(low, size)), low, high)
  }

  function min() {
    return options.min()
  }
  function max() {
    const high = options.max()
    return high > min() ? high : min()
  }
  function step() {
    const size = options.step?.() ?? 1
    return size > 0 ? size : 1
  }
  function largeStep() {
    const size = options.largeStep?.()
    return size !== undefined && size > 0 ? size : step() * 10
  }
  function smallStep() {
    const size = options.smallStep?.()
    return size !== undefined && size > 0 ? size : step()
  }
  function gap() {
    return Math.max(0, options.minStepsBetween?.() ?? 0) * step()
  }
  function disabled() {
    return options.disabled?.() === true
  }
  /** The values, clamped to the bounds and sorted ascending. */
  function values() {
    const given = options.values()
    const sorted: number[] = []
    for (let index = 0; index < given.length; index++) {
      sorted.push(clamp(given[index] ?? min(), min(), max()))
    }
    sorted.sort((left, right) => left - right)
    return sorted
  }
  function fractionOf(value: number) {
    return fractionOfValue(value, min(), max())
  }
  function cellOf(value: number, length: number) {
    return cellOfValue(
      value,
      min(),
      max(),
      length,
      (options.orientation?.() ?? "horizontal") === "vertical",
    )
  }
  function valueAtCell(x: number, y: number, track: Rect) {
    const vertical = (options.orientation?.() ?? "horizontal") === "vertical"
    const low = min()
    const high = max()
    return valueAtCellValue(x, y, track, low, high, step(), vertical)
  }
  /**
   * The thumb closest to a value. Thumbs stacked on one value split by the way the value lies:
   * a value past the stack takes its highest thumb, one before it the lowest, so a drag that
   * starts on a stack still moves.
   */
  function nearestThumb(value: number) {
    const all = values()
    let nearest = 0
    for (let index = 1; index < all.length; index++) {
      const here = all[index] ?? 0
      const best = all[nearest] ?? 0
      const distance = Math.abs(here - value)
      const closest = Math.abs(best - value)
      const stacked = here === best && value > best
      if (distance < closest || (stacked && distance === closest)) {
        nearest = index
      }
    }
    return nearest
  }
  function setThumb(thumb: number, value: number, reason: string, key: Key | null) {
    if (disabled()) {
      return false
    }
    const given = options.values()
    if (given.length === 1) {
      const low = min()
      const high = max()
      const current = clamp(given[0] ?? low, low, high)
      const next = snap(value, low, high, step())
      if (next === current) {
        return false
      }
      const changed = options.set([next], reason, key, 0)
      if (changed && !pending) {
        pending = { start: [current], thumb: 0 }
      }
      return changed
    }
    const all = values()
    const index = Math.max(0, Math.min(all.length - 1, thumb))
    const before = all[index] ?? min()
    const gapSize = gap()
    const lower = index > 0 ? (all[index - 1] ?? min()) + gapSize : min()
    const upper = index < all.length - 1 ? (all[index + 1] ?? max()) - gapSize : max()
    const size = step()
    const precision = snapPrecision(min(), size)
    let first = round(min() + Math.ceil((lower - min()) / size - 1e-9) * size, precision)
    let last = round(min() + Math.floor((upper - min()) / size + 1e-9) * size, precision)
    // The bounds are allowed even when the step grid stops short of them.
    if (lower <= min()) {
      first = min()
    }
    if (upper >= max()) {
      last = max()
    }
    if (first > last) {
      if (upper >= max() && lower <= max()) {
        first = last = max()
      } else if (lower <= min() && upper >= min()) {
        first = last = min()
      } else {
        return false
      }
    }
    const next = clamp(snapToStep(value, min(), max(), size), first, last)
    if (next === before) {
      return false
    }
    const copy = all.slice()
    copy[index] = next
    copy.sort((left, right) => left - right)
    const changed = options.set(copy, reason, key, index)
    if (changed && !pending) {
      pending = { start: all, thumb: index }
    }
    return changed
  }
  function keys(key: Key, thumb = 0) {
    if (disabled() || key.ctrl) {
      return false
    }
    const all = values()
    const index = Math.max(0, Math.min(all.length - 1, thumb))
    const current = all[index] ?? min()
    let target = current
    if (key.name === "home") {
      target = min()
    } else if (key.name === "end") {
      target = max()
    } else if (key.name === "pageup") {
      target = current + largeStep()
    } else if (key.name === "pagedown") {
      target = current - largeStep()
    } else if (key.name === "left" || key.name === "down") {
      target = current - (key.shift ? largeStep() : key.alt ? smallStep() : step())
    } else if (key.name === "right" || key.name === "up") {
      target = current + (key.shift ? largeStep() : key.alt ? smallStep() : step())
    } else {
      return false
    }
    setThumb(index, target, "step-key", key)
    return true
  }
  function commit(reason: string, key: Key | null, thumb?: number) {
    const run = pending
    pending = null
    if (!run) {
      return
    }
    const index = thumb === undefined ? run.thumb : thumb
    const next = values()
    let changed = next.length !== run.start.length
    for (let at = 0; !changed && at < next.length; at++) {
      changed = next[at] !== run.start[at]
    }
    if (!changed) {
      return
    }
    const source = (
      key === null ? "programmatic" : key.name === "mouse" ? "mouse" : "keyboard"
    ) as CommitDetails["source"]
    options.onCommit?.(next, { reason, source, key }, index)
  }
  return {
    /** The values, clamped and sorted. */
    values,
    /** Where a value sits between the bounds, 0 to 1. */
    fractionOf,
    /** The cell a value sits on along a track of `length` cells. */
    cellOf,
    /** The snapped value at a cell on a track. */
    valueAtCell,
    /** The thumb closest to a value. */
    nearestThumb,
    /** Sets one thumb, clamped between its neighbors. */
    setThumb,
    /** Handles the arrows, Shift and Alt, the page keys, Home and End. */
    keys,
    /** Fires `onCommit` if a change since the interaction began is pending. */
    commit,
  }
}

export {
  cellOfValue,
  createRange,
  fractionOfValue,
  snapToStep,
  stepValue,
  valueAtCellValue,
  type RangeOptions,
  type RangeOrientation,
}
