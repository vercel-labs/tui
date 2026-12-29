import { instanceStyle } from "../app/theme.ts"
import { text } from "../app/frame.ts"
import {
  createScrollState,
  type ScrollAnchor,
  scrollConsumed,
  scrollIntoView,
  wheelKey,
} from "../behaviors/scroll.ts"
import { editText, indexAtColumn } from "../behaviors/text-editing.ts"
import {
  type ChangeDetails,
  controllable,
  definePrimitive,
  type PrimitiveContext,
  type RootProps,
} from "../primitive/primitive.ts"
import type { Key } from "../terminal/keys.ts"
import { widthOf } from "../text/text.ts"
import {
  activeSelection,
  drawTextRow,
  liveSelection,
  moveCursor,
  prepareSelection,
  selectedText,
  selectionKey,
  startSelection,
  textCursor,
  type TextCursor,
} from "./text-selection.ts"

/** @experimental */
interface ScrollAreaProps extends RootProps {
  /** The lines, drawn by `Viewport` when it's given no body. */
  lines?: readonly string[]
  /** Lets the user select and copy text drawn from `lines`. Off by default. */
  selectable?: boolean
  /** How many rows the content has, when a body draws it; the lines' count by default. */
  total?: number
  /** Whether a bar on the right shows where the view is. It does unless this is false. */
  scrollbar?: boolean
  /** The first row in view, controlled. */
  offset?: number
  defaultOffset?: number
  /** Reasons: `keyboard`, `wheel`, `imperative` or `follow`. */
  onOffsetChange?: (offset: number, details: ChangeDetails) => void
  /**
   * What the view keeps in place as its content changes. `"top"` keeps the first row; `"end"`
   * keeps the distance from the last row, so a log or chat stays where it was read while rows
   * arrive above it. `"top"` unless set.
   */
  anchor?: ScrollAnchor
  /**
   * Keeps the end in view as more arrives, while it's scrolled to the end: a log's or a
   * chat's. Scrolling up stops it until the view is back at the end.
   */
  stickToEnd?: boolean
  /** Rows a wheel report scrolls it: the app's `wheelRows`, or 3, unless set. */
  wheelRows?: number
  /** Turns the wheel into the arrow keys for this view, one row a report. False unless set. */
  wheelAsArrows?: boolean
}

function extendByKey<State extends TextCursor>(
  state: State,
  lines: readonly string[],
  key: Key,
  ambiguous: number,
) {
  if (!key.shift || !lines.length) {
    return false
  }
  const line = state.line
  const value = lines[line] ?? ""
  if ((key.name === "up" || key.name === "down") && !key.ctrl && !key.alt) {
    const target = line + (key.name === "up" ? -1 : 1)
    if (target >= 0 && target < lines.length) {
      const goal = state.goal < 0 ? widthOf(value.slice(0, state.cursor), ambiguous) : state.goal
      const next = lines[target] ?? ""
      const at = indexAtColumn(next, goal, ambiguous)
      moveCursor(state, at, true, target, goal)
    }
    return true
  }
  if (key.name !== "left" && key.name !== "right" && key.name !== "home" && key.name !== "end") {
    return false
  }
  if (key.name === "left" && state.cursor === 0 && line > 0) {
    moveCursor(state, lines[line - 1]?.length ?? 0, true, line - 1)
  } else if (key.name === "right" && state.cursor === value.length && line + 1 < lines.length) {
    moveCursor(state, 0, true, line + 1)
  } else {
    const next = editText({ value, cursor: state.cursor }, key)
    if (next) {
      moveCursor(state, next.cursor, true, line)
    }
  }
  return true
}

function createScrollArea() {
  return definePrimitive({
    name: "scroll-area",
    state: (context: PrimitiveContext<ScrollAreaProps>) => ({
      ...textCursor(),
      offset: controllable(
        context,
        "offset",
        (props) => props.offset,
        context.props().defaultOffset ?? 0,
        (props, offset, details) => props.onOffsetChange?.(offset, details),
      ),
      /** How many rows the view drew in the last frame. */
      rows: 0,
    }),
    api: (context, state) => {
      function total() {
        const props = context.props()
        return props.total ?? props.lines?.length ?? 0
      }
      const scroll = createScrollState({
        total,
        offset: state.offset,
        anchor: () => context.props().anchor ?? "top",
        stickToEnd: () => context.props().stickToEnd === true,
      })
      const view = scroll.view
      /** Whether the last scroll took the event, before a controlled owner passed its row back. */
      function took() {
        return scrollConsumed(scroll.lastOutcome())
      }
      return {
        total,
        offset: () => view.settle(state.rows),
        /** Whether there's text to copy, without reading it. */
        hasSelection: () => activeSelection(state) !== null,
        /** The selected text, with a newline between lines. */
        selectedText: () => selectedText(state),
        /**
         * The scrollbar thumb in viewport rows, or null when the content fits. The object is
         * reused: read `top` and `height` before the next call.
         */
        thumb: (viewportRows: number) => view.thumb(viewportRows),
        /** Scrolls so `offset` is the first row in view. */
        scrollTo: (offset: number) => {
          view.scrollTo(offset)
          return took()
        },
        /** Scrolls to the end: the newest line of a log. */
        scrollToEnd: () => {
          view.scrollToEnd()
          return took()
        },
        /** Scrolls to the start: the first row. */
        scrollToStart: () => {
          view.scrollToStart()
          return took()
        },
        /** Whether the first row is in view. */
        isAtStart: () => view.isAtStart(),
        /** Whether the last row is in view. */
        isAtEnd: () => view.isAtEnd(),
        /** What a key does to the view, as `Viewport` does with it. True when it took the key. */
        scroll: (key: Key) => {
          const selection = liveSelection(state)
          const lines = context.props().lines
          if (selection && lines) {
            if (selectionKey(state, key)) {
              return true
            }
            if (extendByKey(state, lines, key, selection.frame.cells.ambiguousWidth)) {
              const offset = view.offset()
              const next = scrollIntoView(offset, state.line, state.rows, total())
              if (next !== offset) {
                view.scrollTo(next)
              }
              context.redraw()
              return true
            }
          }
          view.keys(key)
          return took()
        },
        /** What a wheel report does: `step` rows, or nothing at an end. True when it scrolled. */
        wheel: (key: Key, step: number) => {
          view.wheel(key, step)
          return took()
        },
      }
    },
    agent: (root) => ({
      state: { offset: root.api.offset(), rows: root.state.rows, total: root.api.total() },
      items: [],
      actions: {
        scrollTo: (args) => {
          const offset = Number(args[0])
          if (!Number.isFinite(offset)) {
            return `"${args[0] ?? ""}" isn't a row`
          }
          root.api.scrollTo(offset)
          return ""
        },
        scrollToEnd: () => {
          root.api.scrollToEnd()
          return ""
        },
      },
    }),
    slots: (slot, Root) => {
      const Viewport = slot("viewport", {
        focusable: true,
        keys: (key, viewport) => viewport.api.scroll(key),
        mouse: (key, viewport) =>
          !!liveSelection(viewport.state) &&
          startSelection(viewport, key, (x, y, extend, rect) => {
            const lines = viewport.core.props.lines
            if (!lines?.length) {
              return
            }
            const row = Math.max(0, Math.min(rect.rows - 1, y))
            if (y !== row) {
              viewport.api.scrollTo(viewport.api.offset() + y - row)
            }
            const line = Math.min(lines.length - 1, viewport.api.offset() + row)
            const column = Math.max(0, Math.min(rect.columns, x))
            const at = indexAtColumn(lines[line] ?? "", column, viewport.frame.cells.ambiguousWidth)
            moveCursor(viewport.state, at, extend, line)
          }),
        wheel: (key, viewport) => {
          const arrow = viewport.props.wheelAsArrows ? wheelKey(key) : null
          if (arrow) {
            return viewport.api.scroll(arrow)
          }
          return viewport.api.wheel(key, viewport.props.wheelRows ?? viewport.frame.wheelRows)
        },
        decorate: (viewport) => {
          const { rect } = viewport
          viewport.state.rows = rect.rows
          const thumb = viewport.api.thumb(rect.rows)
          if (thumb === null || rect.columns < 2 || viewport.props.scrollbar === false) {
            return rect
          }
          const top = thumb.top
          const height = thumb.height
          const x = rect.x + rect.columns - 1
          const instance = viewport.props.style
          const muted = viewport.theme.muted
          const track = viewport.frame.styles.style(
            instance ? instanceStyle(muted, instance) : muted,
          )
          const bar = instance ? viewport.frame.styles.style(instance) : 0
          for (let row = 0; row < rect.rows; row++) {
            const inThumb = row >= top && row < top + height
            text(
              viewport.frame,
              x,
              rect.y + row,
              inThumb ? viewport.glyphs.scrollThumb : viewport.glyphs.scrollTrack,
              inThumb ? bar : track,
              rect,
            )
          }
          return { x: rect.x, y: rect.y, columns: rect.columns - 1, rows: rect.rows }
        },
        draw: (viewport) => {
          const lines = viewport.props.lines ?? []
          const offset = viewport.api.offset()
          const { y, rows } = viewport.rect
          const state = viewport.state
          prepareSelection(viewport, lines)
          if (
            state.selection &&
            !activeSelection(state) &&
            (state.line < offset || state.line >= Math.min(offset + rows, lines.length))
          ) {
            moveCursor(state, 0, false, Math.min(offset, lines.length - 1))
          }
          for (let row = 0; row < rows && offset + row < lines.length; row++) {
            const line = offset + row
            const value = lines[line] ?? ""
            drawTextRow(viewport, y + row, value, viewport.style, 0, line)
          }
        },
      })
      return { Root, Viewport }
    },
  })
}

type ScrollAreaComponent = ReturnType<typeof createScrollArea>

let scrollAreaInstance: ScrollAreaComponent | undefined

function scrollAreaComponent(): ScrollAreaComponent {
  return (scrollAreaInstance ??= createScrollArea())
}

/**
 * Content taller than its view. The arrows scroll by a row, the page keys and Space by a page,
 * Home and End to either end, and the wheel by `wheelRows` rows. A bar on the right shows where
 * the view is.
 * @experimental
 */
const ScrollArea: ScrollAreaComponent = {
  Root(...args: Parameters<ScrollAreaComponent["Root"]>) {
    return scrollAreaComponent().Root(...args)
  },
  Viewport(...args: Parameters<ScrollAreaComponent["Viewport"]>) {
    return scrollAreaComponent().Viewport(...args)
  },
}

export { ScrollArea, type ScrollAreaProps }
