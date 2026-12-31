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
  return Math.max(0, decimals)
}

function round(value: number, precision: number) {
  const scale = 10 ** precision
  if (!Number.isFinite(scale) || Math.abs(value) > Number.MAX_SAFE_INTEGER / scale) {
    return value
  }
  return Math.round(value * scale) / scale
}

/** `neighbor` moved by `offset`, rounded at `precision` decimals only when that moves it by a few ulps. */
function denoise(neighbor: number, offset: number, precision: number) {
  const value = neighbor + offset
  const rounded = round(value, precision)
  const slack = 4 * Number.EPSILON * Math.max(Math.abs(neighbor), Math.abs(offset))
  return Math.abs(rounded - value) <= slack ? rounded : value
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}

function lowOf(min: number) {
  return Number.isFinite(min) ? min : 0
}

function highOf(max: number, low: number) {
  return Number.isFinite(max) && max > low ? max : low
}

function stepOf(step: number) {
  return Number.isFinite(step) && step > 0 ? step : 1
}

function clampValue(value: number, low: number, high: number) {
  return Number.isNaN(value) ? low : clamp(value, low, high)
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

/** How far `value` lies from `low` in steps, split so a span wider than a double still divides. */
function stepsFrom(low: number, size: number, value: number) {
  const delta = value - low
  return Number.isFinite(delta) ? delta / size : value / size - low / size
}

/** `low` plus `count` steps, halved so a product past a double still lands on the right end. */
function atStep(low: number, size: number, count: number) {
  const reach = count * size
  return Number.isFinite(reach) ? low + reach : (low * 0.5 + count * (size * 0.5)) * 2
}

/** `value` snapped to a grid that starts at a finite `low`, at a finite `high` and a step size. */
function snapToGrid(value: number, low: number, high: number, size: number, precision: number) {
  if (!(value > low && value < high)) {
    return clampValue(value, low, high)
  }
  const steps = stepsFrom(low, size, value)
  if (!Number.isFinite(steps)) {
    return value
  }
  return clamp(round(atStep(low, size, Math.round(steps)), precision), low, high)
}

/** The nearest grid point at or above `value` when `up`, at or below it otherwise. */
function gridEdge(
  low: number,
  size: number,
  value: number,
  precision: number,
  up: boolean,
  slack = 0,
) {
  const steps = stepsFrom(low, size, value)
  if (!Number.isFinite(steps)) {
    return value
  }
  const count = up ? Math.ceil(steps - 1e-9) : Math.floor(steps + 1e-9)
  let candidate = round(atStep(low, size, count), precision)
  if (up && candidate + slack < value) {
    const next = round(atStep(low, size, count + 1), precision)
    if (next > candidate) {
      candidate = next
    }
  }
  if (!up && candidate - slack > value) {
    const next = round(atStep(low, size, count - 1), precision)
    if (next < candidate) {
      candidate = next
    }
  }
  return candidate
}

/**
 * `value` snapped to the step grid that starts at `min`, with the ends reachable and the decimal
 * precision of `step` kept. A bound or a step that is not finite falls back, so the result is
 * always a finite number.
 * @experimental
 */
function snapToStep(value: number, min: number, max: number, step: number) {
  const low = lowOf(min)
  const high = highOf(max, low)
  const size = stepOf(step)
  return snapToGrid(value, low, high, size, gridPrecisionOf(low, size))
}

/** `value` moved by `delta` on the step grid, clamped to the bounds. @experimental */
function stepValue(value: number, delta: number, min: number, max: number, step: number) {
  return snapToStep(value + delta, min, max, step)
}

/**
 * Where a key moves a value in a range: the arrows by a step, the page keys by ten, Home and End
 * to the ends. Null when the key moves nothing; Ctrl and Alt are never the range's.
 * @experimental
 */
function rangeKey(value: number, key: Key, min: number, max: number, step: number) {
  if (key.ctrl || key.alt) {
    return null
  }
  const low = lowOf(min)
  const high = highOf(max, low)
  const size = stepOf(step)
  const current = clampValue(value, low, high)
  let next = current
  if (key.name === "left" || key.name === "down") {
    next = current - size
  } else if (key.name === "right" || key.name === "up") {
    next = current + size
  } else if (key.name === "home") {
    next = low
  } else if (key.name === "end") {
    next = high
  } else if (key.name === "pageup") {
    next = current + size * 10
  } else if (key.name === "pagedown") {
    next = current - size * 10
  } else {
    return null
  }
  return snapToStep(next, min, max, step)
}

/** The fraction of a value between the bounds, 0 to 1. @experimental */
function fractionOfValue(value: number, min: number, max: number) {
  const low = lowOf(min)
  const high = highOf(max, low)
  if (!(high > low) || Number.isNaN(value)) {
    return 0
  }
  const span = high - low
  if (Number.isFinite(span)) {
    return clamp((value - low) / span, 0, 1)
  }
  return clamp((value * 0.5 - low * 0.5) / (high * 0.5 - low * 0.5), 0, 1)
}

/** The cell a value sits on along a track of `length` cells, snapped to the cell grid. @experimental */
function cellOfValue(value: number, min: number, max: number, length: number, vertical = false) {
  if (!Number.isFinite(length) || length <= 1) {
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
  const low = lowOf(min)
  const high = highOf(max, low)
  const room = length - 1
  const fraction = Number.isFinite(room) && room > 0 ? clamp(at / room, 0, 1) : 0
  const along = vertical ? 1 - fraction : fraction
  const span = high - low
  const value = Number.isFinite(span) ? low + along * span : (1 - along) * low + along * high
  return snapToStep(value, low, high, step)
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
    return snapToGrid(value, low, high, size, snapPrecision(low, size))
  }

  /** The lowest value, 0 when the option is not a finite number. */
  function min() {
    return lowOf(options.min())
  }
  function max() {
    return highOf(options.max(), min())
  }
  function step() {
    return stepOf(options.step?.() ?? 1)
  }
  function largeStep() {
    const size = options.largeStep?.()
    return size !== undefined && Number.isFinite(size) && size > 0 ? size : step() * 10
  }
  function smallStep() {
    const size = options.smallStep?.()
    return size !== undefined && Number.isFinite(size) && size > 0 ? size : step()
  }
  function gap() {
    const between = options.minStepsBetween?.() ?? 0
    return Number.isFinite(between) && between > 0 ? between * step() : 0
  }
  function disabled() {
    return options.disabled?.() === true
  }
  /** The values, made finite, clamped to the bounds and sorted ascending. */
  function values() {
    const given = options.values()
    const low = min()
    const high = max()
    const sorted: number[] = []
    for (let index = 0; index < given.length; index++) {
      sorted.push(clampValue(given[index] ?? low, low, high))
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
    const low = min()
    const high = max()
    const size = step()
    if (given.length === 1) {
      const current = clampValue(given[0] ?? low, low, high)
      const next = snap(value, low, high, size)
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
    const before = all[index] ?? low
    const gapSize = gap()
    const hasPrev = index > 0
    const hasNext = index < all.length - 1
    const precision = snapPrecision(low, size)
    const previous = hasPrev ? (all[index - 1] ?? low) : low
    const following = hasNext ? (all[index + 1] ?? high) : high
    const lower = hasPrev && gapSize > 0 ? denoise(previous, gapSize, precision) : previous
    const upper = hasNext && gapSize > 0 ? denoise(following, -gapSize, precision) : following
    const lowerSlack =
      hasPrev && gapSize > 0
        ? 8 * Number.EPSILON * Math.max(Math.abs(low), Math.abs(previous), gapSize, Math.abs(lower))
        : 0
    const upperSlack =
      hasNext && gapSize > 0
        ? 8 *
          Number.EPSILON *
          Math.max(Math.abs(low), Math.abs(following), gapSize, Math.abs(upper))
        : 0
    const firstEdge = gridEdge(low, size, lower, precision, true, lowerSlack)
    const lastEdge = gridEdge(low, size, upper, precision, false, upperSlack)
    let first = firstEdge + lowerSlack < lower ? lower : Math.max(firstEdge, previous)
    let last = lastEdge - upperSlack > upper ? upper : Math.min(lastEdge, following)
    // The bounds are allowed even when the step grid stops short of them.
    if (lower <= low) {
      first = low
    }
    if (upper >= high) {
      last = high
    }
    if (first > last) {
      if (upper >= high && lower <= high) {
        first = last = high
      } else if (lower <= low && upper >= low) {
        first = last = low
      } else {
        return false
      }
    }
    const next = clamp(snap(value, low, high, size), first, last)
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
  rangeKey,
  snapToStep,
  stepValue,
  valueAtCellValue,
  type RangeOptions,
  type RangeOrientation,
}
