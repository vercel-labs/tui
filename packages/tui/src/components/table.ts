import { text } from "../app/frame.ts"
import { instanceStyle, mergeStyles, resting } from "../app/theme.ts"
import { createNavigationState, navigationMoveIndex } from "../behaviors/list-navigation.ts"
import {
  createSelectionState,
  selectionExtendTo,
  selectionPick,
  selectionSelectOnly,
  selectionToggle,
  type SelectionMode,
  type SelectionOptions,
} from "../behaviors/selection.ts"
import {
  anchoredOffset,
  type ScrollAnchor,
  scrollIntoView,
  wheelKey,
  wheelOffset,
  wheelSteps,
} from "../behaviors/scroll.ts"
import type { ListKeysProps } from "../behaviors/list-keys.ts"
import { createTypeaheadState, typeaheadFind } from "../behaviors/typeahead.ts"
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

/** A cell's text fit to `width`, on the side its column says. */
function fit(value: string, width: number, align: "left" | "right") {
  const cut = truncate(value, width)
  const pad = " ".repeat(Math.max(0, width - widthOf(cut)))
  return align === "right" ? pad + cut : cut + pad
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
      /** The number of rows drawn last, to anchor the view as they change. */
      shownTotal: -1,
      /** The highlighted index drawn last: the view scrolls to it when it changes. */
      shown: -1,
      /** The height drawn last: a resize scrolls back to the highlight. */
      shownRows: -1,
      /** Whether the next draw scrolls the highlight into view, even when it didn't move. */
      reveal: false,
      /** The row `Content` is drawing, so its `Item` finds its cells without a search. */
      drawing: NO_ROW,
    }),
    api: (context, state) => {
      const navigation = createNavigationState({ loop: context.props().loop ?? true })
      const typeahead = createTypeaheadState()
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
      function current() {
        return state.highlighted.get() || rows()[0]?.value || ""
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
          return state.selectedValues.set(values, reason, key)
        }
        const single = values.length ? values[values.length - 1] : ""
        if (context.props().selectedValues !== undefined) {
          return state.selectedValues.set(single ? [single] : NO_VALUES, reason, key)
        }
        return state.value.set(single, reason, key)
      }
      const selectionOptions: SelectionOptions = {
        mode: selectionMode,
        values: () => rows().map((row) => row.value),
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
      function navigate(key: Key) {
        if (context.props().disabled === true) {
          return false
        }
        const list = rows()
        const at = current()
        const moved = navigationMoveIndex(navigation, list.length, indexOf(at), key)
        const value = moved === null ? undefined : list[moved]?.value
        if (value !== undefined) {
          if (key.shift && selectionMode() === "multiple") {
            selectionExtendTo(selection, selectionOptions, value, key)
          }
          moveTo(value, "list-navigation", key)
          return true
        }
        if (
          context.props().typeahead !== false &&
          key.name === "char" &&
          key.text !== " " &&
          !key.ctrl &&
          !key.alt
        ) {
          const labels = new Map(list.map((row) => [row.value, row.cells[0] ?? row.value]))
          const found = typeaheadFind(
            typeahead,
            list.map((row) => row.value),
            (item) => labels.get(item) ?? item,
            at,
            key,
          )
          if (found !== null) {
            moveTo(found, "list-navigation", key)
            return true
          }
        }
        const space =
          context.props().spaceSelects !== false &&
          key.name === "char" &&
          key.text === " " &&
          !key.alt &&
          (!key.ctrl || selectionMode() === "multiple")
        const picks = key.name === "enter" || space
        if (picks && key.alone && at) {
          if (selectionMode() === "multiple") {
            toggle(at, key)
          } else {
            select(at, key)
          }
          return true
        }
        return false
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
        return columns
          .map((column, index) =>
            fit(cells[index] ?? "", widths[index] ?? 0, column.align ?? "left"),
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
          const padding = " ".repeat(Math.max(0, columns - widthOf(drawn)))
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
        wheel: (key, content) => {
          if (content.props.wheelAsArrows) {
            const arrow = wheelKey(key)
            return arrow ? content.api.navigate(arrow) : false
          }
          const ticks = wheelSteps(key)
          const visible = Math.max(0, content.rect.rows - 1)
          if (ticks === 0 || visible === 0) {
            return false
          }
          const next = wheelOffset(
            content.state.offset,
            ticks,
            visible,
            content.api.rows().length,
            content.frame.wheelRows,
          )
          if (next === content.state.offset) {
            return false
          }
          content.state.offset = next
          return true
        },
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
          const index = Math.max(0, content.api.index())
          const visible = Math.max(0, height - 1)
          // Content changes keep the row the anchor names; the view still follows the highlight
          // when the highlight moves, not when the wheel moved the view away from it.
          let offset = anchoredOffset(
            content.state.offset,
            content.state.shownTotal,
            rows.length,
            visible,
            content.props.anchor ?? "top",
          )
          content.state.shownTotal = rows.length
          offset = Math.min(offset, Math.max(0, rows.length - visible))
          if (
            content.state.reveal ||
            index !== content.state.shown ||
            visible !== content.state.shownRows
          ) {
            offset = scrollIntoView(offset, index, visible, rows.length)
            content.state.reveal = false
            content.state.shown = index
            content.state.shownRows = visible
          }
          content.state.offset = offset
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
            const padding = " ".repeat(Math.max(0, room - widthOf(drawn)))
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
