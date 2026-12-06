import { text } from "../app/frame.ts"
import { mergeStyles } from "../app/theme.ts"
import { createListNavigation } from "../behaviors/list-navigation.ts"
import { scrollIntoView } from "../behaviors/scroll.ts"
import { createSelection, type SelectionMode } from "../behaviors/selection.ts"
import { createTypeahead } from "../behaviors/typeahead.ts"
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
interface TableProps extends RootProps {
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
  /** Whether it takes keys and clicks. A disabled table draws muted and Tab skips it. */
  disabled?: boolean
}

const NONE: StyleInput = {}
const NO_COLUMNS: readonly TableColumn[] = []
const NO_ROWS: readonly TableRow[] = []
const NO_VALUES: readonly string[] = []

/** The columns' widths in `columns` cells, a cell apart. */
function widthsOf(given: readonly TableColumn[], columns: number) {
  const gaps = Math.max(0, given.length - 1)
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

/**
 * Rows of data under a header, one row to pick, or several with `selectionMode: "multiple"`.
 * The keys move as a `Listbox`'s do, typeahead matches the first column, and Enter or Space
 * picks or toggles the highlighted row.
 * @experimental
 */
const Table = definePrimitive({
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
  }),
  api: (context, state) => {
    const navigation = createListNavigation({ loop: context.props().loop ?? true })
    const typeahead = createTypeahead()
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
    const selection = createSelection({
      mode: selectionMode,
      values: () => rows().map((row) => row.value),
      selected: selectedValues,
      has: isSelected,
      set: setSelectedValues,
      current,
    })
    function select(value: string, key: Key | null) {
      state.highlighted.set(value, "item-press", key)
      return selection.selectOnly(value, key)
    }
    function toggle(value: string, key: Key | null) {
      state.highlighted.set(value, "item-press", key)
      return selection.toggle(value, key)
    }
    /** Picks a row as a click or Enter does, with its modifiers. */
    function pick(value: string, key: Key | null) {
      if (context.props().disabled === true) {
        return false
      }
      const extending = selectionMode() === "multiple" && key?.shift === true
      if (!extending) {
        state.highlighted.set(value, "item-press", key)
      }
      const changed = selection.pick(value, key)
      if (extending) {
        state.highlighted.set(value, "item-press", key)
      }
      return changed
    }
    function navigate(key: Key) {
      if (context.props().disabled === true) {
        return false
      }
      const list = rows()
      const at = current()
      const moved = navigation.moveIndex(list.length, indexOf(at), key)
      const value = moved === null ? undefined : list[moved]?.value
      if (value !== undefined) {
        if (key.shift && selectionMode() === "multiple") {
          selection.extendTo(value, key)
        }
        state.highlighted.set(value, "list-navigation", key)
        return true
      }
      if (key.name === "char" && key.text !== " " && !key.ctrl && !key.alt) {
        const labels = new Map(list.map((row) => [row.value, row.cells[0] ?? row.value]))
        const found = typeahead.find(
          list.map((row) => row.value),
          (item) => labels.get(item) ?? item,
          at,
          key,
        )
        if (found !== null) {
          state.highlighted.set(found, "list-navigation", key)
          return true
        }
      }
      const space =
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
      /** Moves the highlight to a row. */
      highlight: (value: string) => state.highlighted.set(value, "imperative", null),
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
    const Content = slot("content", {
      focusable: true,
      keys: (key, content) => content.api.navigate(key),
      mouse: (key, content) => {
        const mouse = key.mouse
        if (mouse?.action !== "press" || mouse.button !== "left") {
          return false
        }
        // The header is the first row.
        const row = content.api.rows()[content.state.offset + mouse.y - content.rect.y - 1]
        if (!row || mouse.y === content.rect.y) {
          return false
        }
        content.api.pick(row.value, key)
        return true
      },
      draw: (content) => drawContent(content),
    })
    const DisabledContent = slot("content", {
      draw: (content) => drawContent(content),
    })
    function drawContent(content: Parameters<typeof Content>[0]) {
      const theme = content.frame.theme
      const disabled = content.props.disabled === true
      const columns = content.api.columns()
      const rows = content.api.rows()
      const { x, y, columns: room, rows: height } = content.rect
      const widths = widthsOf(columns, room)
      const line = (cells: readonly string[]) =>
        columns
          .map((column, index) =>
            fit(cells[index] ?? "", widths[index] ?? 0, column.align ?? "left"),
          )
          .join(" ")
      text(
        content.frame,
        x,
        y,
        line(columns.map((column) => column.label)),
        mergeStyles(theme.heading, theme.muted),
        content.rect,
      )
      const at = content.api.current()
      const index = Math.max(0, content.api.index())
      const visible = Math.max(0, height - 1)
      const offset = scrollIntoView(content.state.offset, index, visible, rows.length)
      content.state.offset = offset
      for (let row = 0; row < visible && offset + row < rows.length; row++) {
        const item = rows[offset + row]
        if (!item) {
          continue
        }
        const base = content.api.isSelected(item.value) ? theme.selected : NONE
        const style = disabled
          ? mergeStyles(base, theme.muted)
          : item.value === at && content.focused
            ? mergeStyles(base, theme.highlight)
            : base
        const drawn = line(item.cells)
        const padding = " ".repeat(Math.max(0, room - widthOf(drawn)))
        text(content.frame, x, y + 1 + row, drawn + padding, style, content.rect)
      }
    }
    const content = ((parent, rect, body, item) =>
      parent.props.disabled === true
        ? DisabledContent(parent, rect, body, item)
        : Content(parent, rect, body, item)) as typeof Content
    return { Root, Content: content }
  },
})

export { Table, type TableColumn, type TableProps, type TableRow }
