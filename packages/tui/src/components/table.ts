import { text } from "../app/frame.ts"
import { instanceStyle, mergeStyles, resting } from "../app/theme.ts"
import {
  type ListKeyHooks,
  type ListSource,
  listKeys,
  listResolved,
  listSettle,
  listWheel,
} from "../behaviors/list.ts"
import {
  createSelectionState,
  selectionExtendTo,
  selectionPick,
  selectionSelectOnly,
  selectionToggle,
  type SelectionMode,
  type SelectionOptions,
} from "../behaviors/selection.ts"
import type { ScrollAnchor } from "../behaviors/scroll.ts"
import type { ListKeysProps } from "../behaviors/list-keys.ts"
import { createNavigationState } from "../behaviors/list-navigation.ts"
import { createTypeaheadState } from "../behaviors/typeahead.ts"
import type { StyleInput } from "../cells/style.ts"
import {
  type ChangeDetails,
  controllable,
  definePrimitive,
  type PrimitiveContext,
  type RootProps,
} from "../primitive/primitive.ts"
import type { Key } from "../terminal/keys.ts"
import { truncate, widthOf } from "../text/text.ts"

/** @experimental */
interface TableColumn {
  label: string
  /** Cells wide; the columns without one share what's left. */
  width?: number
  /** Where its text goes in its cells. */
  align?: "left" | "right"
}

/** @experimental */
interface TableRow {
  value: string
  /** The row's text, a cell for each column. */
  cells: readonly string[]
}

/** @experimental */
interface TableProps extends RootProps, ListKeysProps {
  columns?: readonly TableColumn[]
  rows?: readonly TableRow[]
  /** The chosen row's value, controlled. */
  value?: string
  defaultValue?: string
  /** Reasons: `item-press` or `imperative`. */
  onValueChange?: (value: string, details: ChangeDetails) => void
  /** The row the keys are on, controlled. */
  highlighted?: string
  defaultHighlighted?: string
  /** Reasons: `list-navigation` or `imperative`. */
  onHighlight?: (value: string, details: ChangeDetails) => void
  /** Whether moving past either end goes around. True unless set. */
  loop?: boolean
  /** Whether it picks one row or many. `"single"` unless set. */
  selectionMode?: SelectionMode
  /** The chosen rows' values, in the rows' order, controlled. Used when `selectionMode` is `"multiple"`. */
  selectedValues?: readonly string[]
  defaultSelectedValues?: readonly string[]
  /** Reasons: `item-press`, `list-navigation` or `imperative`. */
  onSelectedValuesChange?: (values: readonly string[], details: ChangeDetails) => void
  /** Turns the wheel into Up and Down for this table, moving the highlight. False unless set. */
  wheelAsArrows?: boolean
  /**
   * What the view keeps in place as its rows change: the first row, or its distance from the
   * last row. `"top"` unless set.
   */
  anchor?: ScrollAnchor
}

const NONE: StyleInput = {}
const NO_COLUMNS: readonly TableColumn[] = []
const NO_ROWS: readonly TableRow[] = []
const NO_ROW: TableRow = { value: "", cells: [] }
const NO_STYLE: StyleInput = {}
const NO_VALUES: readonly string[] = []

/** The columns' widths in `columns` cells, `gap` cells apart. */
function widthsOf(given: readonly TableColumn[], columns: number, gap: number) {
  const gaps = Math.max(0, given.length - 1) * gap
  let fixed = 0
  let shared = 0
  for (const column of given) {
    if (column.width !== undefined) {
      fixed += Math.max(0, column.width)
    } else {
      shared++
    }
  }
  const left = Math.max(0, columns - gaps - fixed)
  let handed = 0
  let seen = 0
  return given.map((column) => {
    if (column.width !== undefined) {
      return Math.max(0, column.width)
    }
    seen++
    // The last shared column takes what rounding left.
    const share = seen === shared ? left - handed : Math.floor(left / Math.max(1, shared))
    handed += share
    return share
  })
}

/** A cell's text fit to `width`, on the side its column says, at the frame's ambiguous width. */
function fit(value: string, width: number, align: "left" | "right", ambiguousWidth: number) {
  const cut = truncate(value, width, "…", ambiguousWidth)
  const pad = " ".repeat(Math.max(0, width - widthOf(cut, ambiguousWidth)))
  return align === "right" ? pad + cut : cut + pad
}

/** Whether row `index` holds `value`, for a hint that may be stale. */
function matchesRow(list: readonly TableRow[], index: number, value: string) {
  return index >= 0 && index < list.length && list[index]?.value === value
}

function createTable() {
  return definePrimitive({
    name: "table",
    state: (context: PrimitiveContext<TableProps>) => ({
      value: controllable(
        context,
        "value",
        (props) => props.value,
        context.props().defaultValue ?? "",
        (props, value, details) => props.onValueChange?.(value, details),
      ),
      selectedValues: controllable(
        context,
        "selectedValues",
        (props) => props.selectedValues,
        context.props().defaultSelectedValues ?? NO_VALUES,
        (props, values, details) => props.onSelectedValuesChange?.(values, details),
      ),
      highlighted: controllable(
        context,
        "highlighted",
        (props) => props.highlighted,
        context.props().defaultHighlighted ??
          context.props().defaultValue ??
          context.props().defaultSelectedValues?.[0] ??
          "",
        (props, value, details) => props.onHighlight?.(value, details),
      ),
      /** The first row in view. */
      offset: 0,
      /** The number of rows settled last, to anchor the view as they change. */
      shownTotal: -1,
      /** The highlighted row's index at the last settle: the view scrolls to it when it changes. */
      shownIndex: -1,
      /** The height settled last: a resize scrolls back to the highlight. */
      shownRows: -1,
      /** Whether the next settle scrolls the highlight into view, even when it didn't move. */
      reveal: false,
      /** The row `Content` is drawing, so its `Item` finds its cells without a search. */
      drawing: NO_ROW,
    }),
    api: (context, state) => {
      function rows() {
        return context.props().rows ?? NO_ROWS
      }
      // Where the last row looked for was: the highlight is found again without a search.
      let known = -1
      function indexOf(value: string) {
        const list = rows()
        if (list[known]?.value !== value) {
          known = list.findIndex((row) => row.value === value)
        }
        return known
      }
      // The rows' values, refreshed in place: an array changed in place is seen by the next key,
      // and a key that moves the highlight allocates nothing.
      const valueList: string[] = []
      let labelHint = -1
      function rowValues() {
        labelHint = -1
        const list = rows()
        if (valueList.length !== list.length) {
          valueList.length = list.length
        }
        for (let index = 0; index < list.length; index++) {
          const row = list[index]
          valueList[index] = row === undefined ? "" : row.value
        }
        return valueList
      }
      /** A row's first cell, which typeahead matches, found from the last row typeahead read. */
      function labelOf(value: string) {
        const list = rows()
        if (list.length === 0) {
          return value
        }
        let at = -1
        if (labelHint >= 0) {
          const next = labelHint + 1 < list.length ? labelHint + 1 : 0
          if (matchesRow(list, next, value)) {
            at = next
          }
        }
        if (at < 0) {
          const after = known >= 0 ? (known + 1 < list.length ? known + 1 : 0) : 0
          if (matchesRow(list, after, value)) {
            at = after
          } else if (matchesRow(list, known, value)) {
            at = known
          } else {
            for (let index = list.length - 1; index >= 0; index--) {
              if (list[index]?.value === value) {
                at = index
                break
              }
            }
          }
        }
        if (at < 0) {
          return value
        }
        labelHint = at
        return list[at]?.cells[0] ?? list[at]?.value ?? value
      }
      /**
       * The rows as the list behaviors read them. Typeahead matches a row's first cell, which is
       * what a table's rows are known by.
       */
      const source: ListSource = {
        rowCount: () => rows().length,
        values: rowValues,
        has: (value) => indexOf(value) >= 0,
        isDisabled: () => false,
        labelOf,
        rowIndexOf: (value) => indexOf(value),
      }
      const navigation = createNavigationState({ loop: () => context.props().loop ?? true })
      const typed = createTypeaheadState()
      function current() {
        return listResolved(source, state.highlighted) || (rows()[0]?.value ?? "")
      }
      /** The first row in view for a height, settling the view as the rows and highlight change. */
      function settle(viewportRows: number) {
        return listSettle(state, source, current(), context.props().anchor ?? "top", viewportRows)
      }
      /** What a wheel report does: scrolls the rows, or moves the highlight with `wheelAsArrows`. */
      function wheel(key: Key, viewportRows: number, fallbackStep: number) {
        return listWheel(
          state,
          source,
          key,
          viewportRows,
          fallbackStep,
          context.props().wheelAsArrows === true,
          navigate,
        )
      }
      function selectionMode() {
        return context.props().selectionMode ?? "single"
      }
      /** The selected values: the `value` prop's or stored one, or every checked row in multiple mode. */
      function selectedValues() {
        const given = context.props().selectedValues
        if (given !== undefined) {
          return selectionMode() === "single" ? given.slice(given.length - 1) : given
        }
        if (selectionMode() === "multiple") {
          return state.selectedValues.get()
        }
        const value = state.value.get()
        return value ? [value] : NO_VALUES
      }
      /** Whether a row is selected, without building the list. */
      function isSelected(value: string) {
        const given = context.props().selectedValues
        if (given !== undefined) {
          return selectionMode() === "single"
            ? given[given.length - 1] === value
            : given.includes(value)
        }
        if (selectionMode() === "multiple") {
          return state.selectedValues.get().includes(value)
        }
        return state.value.get() === value
      }
      function setSelectedValues(values: readonly string[], reason: string, key: Key | null) {
        if (selectionMode() === "multiple") {
          return state.selectedValues.set(
            values === valueList ? values.slice() : values,
            reason,
            key,
          )
        }
        const single = values.length ? values[values.length - 1] : ""
        if (context.props().selectedValues !== undefined) {
          return state.selectedValues.set(single ? [single] : NO_VALUES, reason, key)
        }
        return state.value.set(single, reason, key)
      }
      const selectionOptions: SelectionOptions = {
        mode: selectionMode,
        values: rowValues,
        selected: selectedValues,
        has: isSelected,
        set: setSelectedValues,
        current,
      }
      const selection = createSelectionState()
      function moveTo(value: string, reason: string, key: Key | null) {
        const changed = state.highlighted.set(value, reason, key)
        state.reveal = true
        return changed
      }
      function select(value: string, key: Key | null) {
        moveTo(value, "item-press", key)
        return selectionSelectOnly(selection, selectionOptions, value, key)
      }
      function toggle(value: string, key: Key | null) {
        moveTo(value, "item-press", key)
        return selectionToggle(selection, selectionOptions, value, key)
      }
      /** Picks a row as a click or Enter does, with its modifiers. */
      function pick(value: string, key: Key | null) {
        if (context.props().disabled === true) {
          return false
        }
        const extending = selectionMode() === "multiple" && key?.shift === true
        if (!extending) {
          moveTo(value, "item-press", key)
        }
        const changed = selectionPick(selection, selectionOptions, value, key)
        if (extending) {
          moveTo(value, "item-press", key)
        }
        return changed
      }
      const hooks: ListKeyHooks = {
        disabled: () => context.props().disabled === true,
        onMove: (value, key) => {
          // A typed letter only moves the highlight; a navigation key with Shift also extends,
          // and Ctrl+N and Ctrl+P are navigation keys even though they arrive as characters.
          const typing = key.name === "char" && !key.ctrl && !key.alt
          if (key.shift && !typing && selectionMode() === "multiple") {
            selectionExtendTo(selection, selectionOptions, value, key)
          }
          moveTo(value, "list-navigation", key)
        },
        onPick: (value, key) => {
          if (selectionMode() === "multiple") {
            toggle(value, key)
          } else {
            select(value, key)
          }
          return true
        },
      }
      function navigate(key: Key) {
        return listKeys(
          navigation,
          context.props().typeahead === false ? null : typed,
          source,
          current(),
          key,
          context.props().spaceSelects !== false,
          selectionMode() === "multiple",
          hooks,
        )
      }
      return {
        rows,
        columns: () => context.props().columns ?? NO_COLUMNS,
        current,
        selectionMode,
        /** The selected values: `[value]` in single mode, `selectedValues` in multiple mode. */
        selectedValues,
        /** Whether a row is selected. */
        isSelected,
        /** The highlighted row's index in `rows`, or -1. */
        index: () => indexOf(current()),
        /** Settles the view for a height and returns the first row in view, below the header. */
        settle,
        /** What a wheel report does: scrolls the rows, or moves the highlight with `wheelAsArrows`. */
        wheel,
        /** Moves the highlight to a row, and scrolls it into view. */
        highlight: (value: string) => moveTo(value, "imperative", null),
        /** Picks a row, dropping the rest of the selection. */
        select,
        /** Toggles a row in multiple mode; in single mode it picks or clears it. */
        toggle,
        /** Picks a row as a click or Enter does, with its modifiers. */
        pick,
        /** What a key does in the table, as `Content` does with it. True when it did something. */
        navigate,
      }
    },
    agent: (root) => ({
      state: {
        value: root.api.selectedValues()[0] ?? "",
        highlighted: root.api.current(),
        selectedValues: root.api.selectedValues(),
        selectionMode: root.api.selectionMode(),
        disabled: root.props.disabled === true,
      },
      items: root.api.rows().map((row) => ({ value: row.value, label: row.cells.join(" · ") })),
      actions: {
        select: (args) => {
          const value = args[0] ?? ""
          if (root.props.disabled === true) {
            return "it is disabled"
          }
          if (!root.api.rows().some((row) => row.value === value)) {
            return `no row "${value}"`
          }
          root.api.select(value, null)
          return ""
        },
        toggle: (args) => {
          const value = args[0] ?? ""
          if (root.props.disabled === true) {
            return "it is disabled"
          }
          if (!root.api.rows().some((row) => row.value === value)) {
            return `no row "${value}"`
          }
          root.api.toggle(value, null)
          return ""
        },
        highlight: (args) => {
          const value = args[0] ?? ""
          if (!root.api.rows().some((row) => row.value === value)) {
            return `no row "${value}"`
          }
          root.api.highlight(value)
          return ""
        },
      },
    }),
    slots: (slot, Root) => {
      type TablePart = Parameters<Parameters<typeof Root>[2]>[0]
      /** A row's cells as one line, each fit to its column. */
      function lineOf(part: TablePart, cells: readonly string[], room: number) {
        const columns = part.api.columns()
        const widths = widthsOf(columns, room, part.spacing.columnGap)
        // The widths the cells draw at: an ambiguous character takes the frame's, not one.
        const ambiguous = part.frame.cells.ambiguousWidth
        return columns
          .map((column, index) =>
            fit(cells[index] ?? "", widths[index] ?? 0, column.align ?? "left", ambiguous),
          )
          .join(" ".repeat(part.spacing.columnGap))
      }
      /** A row's style: chosen, disabled, the one the highlight is on, or resting. */
      function rowStyle(part: TablePart, value: string) {
        const theme = part.theme
        const selected = part.api.isSelected(value) ? theme.selected : NONE
        if (part.props.disabled === true) {
          return mergeStyles(selected, theme.disabled)
        }
        if (part.api.current() !== value) {
          return selected
        }
        return part.focusWithin
          ? mergeStyles(selected, theme.highlight)
          : resting(part.frame, theme, selected, part.props.style)
      }
      const Item = slot("item", {
        style: (item) => rowStyle(item, item.value),
        press: (item, key) => {
          if (item.props.disabled !== true) {
            item.api.pick(item.value, key)
          }
        },
        draw: (item) => {
          const drawing = item.state.drawing
          const row =
            drawing.value === item.value
              ? drawing
              : item.api.rows().find((candidate) => candidate.value === item.value)
          const { x, y, columns } = item.rect
          const drawn = lineOf(item, row?.cells ?? [], columns)
          const padding = " ".repeat(
            Math.max(0, columns - widthOf(drawn, item.frame.cells.ambiguousWidth)),
          )
          text(item.frame, x, y, drawn + padding, item.style, item.rect)
        },
      })
      const Content = slot("content", {
        focusable: true,
        keys: (key, content) => content.api.navigate(key),
        mouse: (key, content) => {
          const mouse = key.mouse
          if (
            mouse?.action !== "press" ||
            mouse.button !== "left" ||
            content.props.disabled === true ||
            content.drew.indexOf("item") >= 0 ||
            mouse.y <= content.rect.y
          ) {
            return false
          }
          // A body that draws no Items keeps the old click on a row by its position.
          const row = content.api.rows()[content.state.offset + mouse.y - content.rect.y - 1]
          if (!row) {
            return false
          }
          content.api.pick(row.value, key)
          return true
        },
        wheel: (key, content) =>
          content.api.wheel(key, Math.max(0, content.rect.rows - 1), content.frame.wheelRows),
        draw: (content) => {
          const theme = content.theme
          const instance = content.props.style ?? NONE
          const columns = content.api.columns()
          const rows = content.api.rows()
          const { x, y, columns: room, rows: height } = content.rect
          text(
            content.frame,
            x,
            y,
            lineOf(
              content,
              columns.map((column) => column.label),
              room,
            ),
            instanceStyle(mergeStyles(theme.heading, theme.muted), instance),
            content.rect,
          )
          const visible = Math.max(0, height - 1)
          // The list behaviors settle the first row under the header: they keep the row the anchor
          // names as the rows change, and follow the highlight when the highlight moves.
          const offset = content.api.settle(visible)
          for (let row = 0; row < visible && offset + row < rows.length; row++) {
            const item = rows[offset + row]
            if (!item) {
              continue
            }
            // The default body draws a row as one line, without an Item part of its own: a row
            // is text and the highlight, and Content's click fallback by position picks it. A
            // custom body that wants parts of its own calls Item.
            // Resolve the style once, to the id `text` draws with, as the Item part did.
            const style = content.frame.styles.style(
              instanceStyle(rowStyle(content, item.value), content.props.style ?? NO_STYLE),
            )
            const drawn = lineOf(content, item.cells, room)
            const padding = " ".repeat(
              Math.max(0, room - widthOf(drawn, content.frame.cells.ambiguousWidth)),
            )
            text(content.frame, x, y + 1 + row, drawn + padding, style, content.rect)
          }
        },
      })
      return { Root, Content, Item }
    },
  })
}

type TableComponent = ReturnType<typeof createTable>

let tableInstance: TableComponent | undefined

function tableComponent(): TableComponent {
  return (tableInstance ??= createTable())
}

/**
 * Rows of data under a header, one row to pick, or several with `selectionMode: "multiple"`.
 * The keys move as a `Listbox`'s do, typeahead matches the first column, and Enter or Space
 * picks or toggles the highlighted row. The wheel scrolls the rows and leaves the highlight.
 * @experimental
 */
const Table: TableComponent = {
  Root(...args: Parameters<TableComponent["Root"]>) {
    return tableComponent().Root(...args)
  },
  Content(...args: Parameters<TableComponent["Content"]>) {
    return tableComponent().Content(...args)
  },
  Item(...args: Parameters<TableComponent["Item"]>) {
    return tableComponent().Item(...args)
  },
}

export { Table, type TableColumn, type TableProps, type TableRow }
