import type { Key } from "../terminal/keys.ts"

/** A cell in a grid: its row and column, both from 0. @experimental */
interface GridCell {
  row: number
  column: number
}

type Setting = boolean | (() => boolean)

/** @experimental */
interface GridNavigationOptions {
  /** How many rows the grid has. */
  rows: () => number
  /** How many columns the grid has. */
  columns: () => number
  /** Whether moving past the first or last row wraps. False unless set. */
  loopRows?: Setting
  /** Whether moving past the first or last column wraps within its row. False unless set. */
  loopColumns?: Setting
  /** Whether Left at a row's start and Right at its end move to the next or previous row. False unless set. */
  wrapRow?: Setting
  /** Rows PageUp and PageDown move. 10 unless set. */
  page?: number | (() => number)
  /** Whether a cell is skipped. */
  isDisabled?: (row: number, column: number) => boolean
}

function setting(value: Setting | undefined) {
  return typeof value === "function" ? value() : value === true
}

/**
 * Where the arrows, Home and End, Ctrl+Home and Ctrl+End, and the page keys move in a 2D grid.
 * It returns the next cell, skipping disabled cells in the direction of travel, and draws
 * nothing. Rows and columns wrap only when asked.
 * @experimental
 */
function same(left: GridCell, right: GridCell) {
  return left.row === right.row && left.column === right.column
}

function createGridNavigation(options: GridNavigationOptions) {
  function rows() {
    return Math.max(0, Math.floor(options.rows()))
  }
  function columns() {
    return Math.max(0, Math.floor(options.columns()))
  }
  function disabled(row: number, column: number) {
    return options.isDisabled?.(row, column) === true
  }
  function inside(row: number, column: number) {
    return row >= 0 && column >= 0 && row < rows() && column < columns()
  }
  /** The first enabled cell in a row from `column` toward `direction`, or null. */
  function rowCell(row: number, column: number, direction: number) {
    let at = column
    for (let steps = 0; steps < columns(); steps++) {
      if (!inside(row, at)) {
        return null
      }
      if (!disabled(row, at)) {
        return { row, column: at }
      }
      at += direction
    }
    return null
  }
  function vertical(at: GridCell, delta: number, wrap = true, clamp = false) {
    const height = rows()
    if (!height) {
      return null
    }
    const loop = wrap && setting(options.loopRows)
    let row = at.row + delta
    for (let steps = 0; steps < height; steps++) {
      if (row < 0 || row >= height) {
        if (!loop) {
          return clamp ? { row: row < 0 ? 0 : height - 1, column: at.column } : null
        }
        row = row < 0 ? height - 1 : 0
      }
      if (!disabled(row, at.column)) {
        return { row, column: at.column }
      }
      row += delta
    }
    return null
  }
  /** The first or last enabled cell in the whole grid, row by row. */
  function gridEdge(first: boolean) {
    const height = rows()
    const width = columns()
    if (!height || !width) {
      return null
    }
    for (let step = 0; step < height; step++) {
      const row = first ? step : height - 1 - step
      const cell = rowCell(row, first ? 0 : width - 1, first ? 1 : -1)
      if (cell) {
        return cell
      }
    }
    return null
  }
  /** The nearest enabled cell in the same column to a page row, preferring the direction. */
  function paged(at: GridCell, delta: number) {
    const height = rows()
    if (!height) {
      return null
    }
    const target = Math.max(0, Math.min(height - 1, at.row + delta))
    const direction = target >= at.row ? 1 : -1
    for (let row = target; row >= 0 && row < height; row += direction) {
      if (!disabled(row, at.column)) {
        return { row, column: at.column }
      }
    }
    for (let row = target - direction; row >= 0 && row < height; row -= direction) {
      if (!disabled(row, at.column)) {
        return { row, column: at.column }
      }
    }
    return null
  }
  function horizontal(at: GridCell, delta: number) {
    const width = columns()
    if (!width) {
      return null
    }
    const loop = setting(options.loopColumns)
    const wrap = setting(options.wrapRow)
    const height = rows()
    let row = at.row
    let column = at.column + delta
    for (let steps = 0; steps < width * Math.max(1, height); steps++) {
      if (column < 0 || column >= width) {
        if (wrap) {
          row += delta < 0 ? -1 : 1
          if (row < 0 || row >= height) {
            if (!setting(options.loopRows)) {
              return null
            }
            row = row < 0 ? height - 1 : 0
          }
          column = delta < 0 ? width - 1 : 0
        } else if (loop) {
          column = column < 0 ? width - 1 : 0
        } else {
          return null
        }
      }
      if (!disabled(row, column)) {
        return { row, column }
      }
      column += delta
    }
    return null
  }
  function move(at: GridCell, key: Key) {
    if (!rows() || !columns() || key.alt) {
      return null
    }
    if (key.name === "left") {
      return horizontal(at, -1)
    }
    if (key.name === "right") {
      return horizontal(at, 1)
    }
    if (key.name === "up") {
      return vertical(at, -1)
    }
    if (key.name === "down") {
      return vertical(at, 1)
    }
    if (key.name === "pageup" || key.name === "pagedown") {
      const size = Math.max(
        1,
        typeof options.page === "function" ? options.page() : (options.page ?? 10),
      )
      return paged(at, key.name === "pageup" ? -size : size)
    }
    if (key.name === "home" || key.name === "end") {
      if (key.ctrl) {
        return gridEdge(key.name === "home")
      }
      const row = at.row
      const start = key.name === "home" ? 0 : columns() - 1
      const next = rowCell(row, start, key.name === "home" ? 1 : -1)
      return next === null || same(next, at) ? null : next
    }
    return null
  }
  return { move }
}

export { createGridNavigation, type GridCell, type GridNavigationOptions }
