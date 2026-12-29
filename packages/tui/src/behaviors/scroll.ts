import type { Controllable } from "../primitive/primitive.ts"
import type { Key, KeyName } from "../terminal/keys.ts"

/** No change asked for: already at the target, an empty viewport, or a key that doesn't scroll. @internal */
const SCROLL_IGNORED = 0
/** A change the offset's owner canceled. @internal */
const SCROLL_VETOED = 1
/** A request a controlled owner took without passing the row back yet. @internal */
const SCROLL_REQUESTED = 2
/** The first row in view moved. @internal */
const SCROLL_MOVED = 3

/**
 * What a view keeps in place as its content changes: the first row, or its distance from the
 * last possible row.
 * @experimental
 */
type ScrollAnchor = "top" | "end"

/**
 * Where a view's first row moves after its content changes. `"top"` keeps it; `"end"` keeps its
 * distance from the last possible row, so rows added above the view don't move it. A change to
 * the viewport's height keeps the first row, clamped to the content.
 * @experimental
 */
function anchoredOffset(
  offset: number,
  previousTotal: number,
  total: number,
  rows: number,
  anchor: ScrollAnchor,
) {
  const most = Math.max(0, total - Math.max(0, rows))
  if (anchor !== "end" || previousTotal < 0 || total === previousTotal) {
    return Math.max(0, Math.min(offset, most))
  }
  return Math.max(0, Math.min(most, offset + (total - previousTotal)))
}

/**
 * The offset that shows row `index` in a view `rows` tall, moving `offset` as little as it can.
 * @experimental
 */
function scrollIntoView(offset: number, index: number, rows: number, total: number) {
  const most = Math.max(0, total - rows)
  let next = offset
  if (index < next) {
    next = index
  } else if (index >= next + rows) {
    next = index - rows + 1
  }
  return Math.max(0, Math.min(most, next))
}

/**
 * Where a key scrolls a view: arrows by a row, the page keys by a page, Home and End to the ends.
 * Null when the key doesn't scroll it.
 * @experimental
 */
function scrollByKey(offset: number, key: Key, rows: number, total: number) {
  const most = Math.max(0, total - rows)
  const page = Math.max(1, rows - 1)
  let next = offset
  if (key.name === "down" || (key.ctrl && key.name === "char" && key.text === "n")) {
    next += 1
  } else if (key.name === "up" || (key.ctrl && key.name === "char" && key.text === "p")) {
    next -= 1
  } else if (key.name === "pagedown" || (key.name === "char" && key.text === " " && !key.ctrl)) {
    next += page
  } else if (key.name === "pageup") {
    next -= page
  } else if (key.name === "home") {
    next = 0
  } else if (key.name === "end") {
    next = most
  } else {
    return null
  }
  return Math.max(0, Math.min(most, next))
}

/**
 * Where `ticks` wheel reports scroll a view: `step` rows each, 3 unless set, kept between the
 * start and the last page of content.
 * @experimental
 */
function wheelOffset(offset: number, ticks: number, rows: number, total: number, step = 3) {
  const most = Math.max(0, total - Math.max(0, rows))
  const size = Number.isFinite(step) && step > 0 ? Math.floor(step) : 3
  return Math.max(0, Math.min(most, offset + ticks * size))
}

/** The reports a vertical wheel moves a view: -1 up, 1 down, 0 for a horizontal one. @internal */
function wheelSteps(key: Key) {
  const action = key.mouse?.action
  return action === "scroll-up" ? -1 : action === "scroll-down" ? 1 : 0
}

/** The arrow key a wheel report stands for, for a component that takes the wheel as arrows. @internal */
function wheelKey(key: Key): Key | null {
  const action = key.mouse?.action
  const name: KeyName | null =
    action === "scroll-up"
      ? "up"
      : action === "scroll-down"
        ? "down"
        : action === "scroll-left"
          ? "left"
          : action === "scroll-right"
            ? "right"
            : null
  return name === null
    ? null
    : {
        name,
        text: "",
        base: name,
        event: "press",
        ctrl: false,
        alt: false,
        shift: false,
        alone: true,
      }
}

/**
 * Whether an attempt took the event: it moved the first row, or a controlled owner took the
 * request without passing the row back yet.
 * @internal
 */
function scrollConsumed(outcome: number) {
  return outcome === SCROLL_REQUESTED || outcome === SCROLL_MOVED
}

/** @experimental */
interface ScrollOptions {
  /** How many rows the content has. */
  total: () => number
  /** The first row in view, controlled or held by the caller. */
  offset: Controllable<number>
  /** What the view keeps in place as its content changes. `"top"` unless set. */
  anchor?: () => ScrollAnchor
  /** Whether new content stays in view while the view is at the end. False unless set. */
  stickToEnd?: () => boolean
  /** Rows a wheel report scrolls it. The caller's fallback step unless set. */
  wheelRows?: () => number
  /** Turns the wheel into one-row moves, keeping the highlight where it is. False unless set. */
  wheelAsArrows?: () => boolean
}

/** The knobs of a scrollbar thumb, in viewport rows. Reused between calls. */
interface ScrollThumb {
  /** The thumb's first row. */
  top: number
  /** How many rows tall the thumb is. */
  height: number
}

/**
 * The view on content taller than its rect: the first row in view, the offset that keeps it
 * there as the content changes, and the keys and wheel reports that move it. It reads its
 * content's row count and writes one offset, so a list, a table, a tree, or a plain drawing can
 * share it. It allocates nothing once it has settled.
 * @experimental
 */
function createScroll(options: ScrollOptions) {
  return createScrollState(options).view
}

/**
 * The controller a view runs on: what `createScroll` returns, and the outcome of its last
 * attempt, for a component that takes an event before its owner passes the row back.
 * @internal
 */
function createScrollState(options: ScrollOptions) {
  /** How many rows were in view when it was last drawn. */
  let rows = 0
  /** The first row drawn, kept across content changes by the anchor. */
  let shown = 0
  /** The content's row count when the first row was last derived. */
  let shownTotal = -1
  /** At the end, with `stickToEnd`: the offset is the end's, however many rows there are. */
  let sticking = true
  /** The offset last read, to follow its owner when it changes it. */
  let given = options.offset.get()
  /** The last offset reported as `follow`, so a clamp isn't reported again each frame. */
  let reported = 0
  /** The row the next settle must reveal, or -1. */
  let revealAt = -1
  /** What the last attempt at moving the view did. */
  let outcome = SCROLL_IGNORED
  const thumbValue: ScrollThumb = { top: 0, height: 0 }

  function limitOf(total: number) {
    return Math.max(0, total - rows)
  }

  /**
   * Re-derives the first row after the content, the view's height, or a controlled offset
   * changes. Call once in a draw, before reading `offset()`.
   */
  function settle(viewportRows: number) {
    rows = Math.max(0, Math.floor(viewportRows))
    const total = options.total()
    const limit = limitOf(total)
    const raw = options.offset.get()
    if (raw !== given) {
      // The owner of a controlled offset set it; the anchor doesn't move it.
      given = raw
      const wanted = Math.max(0, Math.min(limit, raw))
      shown = wanted
      reported = wanted
      if (wanted !== raw) {
        options.offset.set(wanted, "follow", null)
        given = options.offset.get()
      }
    } else if (sticking && options.stickToEnd?.() === true) {
      shown = limit
    } else if (shownTotal < 0) {
      const wanted = Math.max(0, Math.min(limit, raw))
      shown = wanted
      reported = wanted
      if (wanted !== raw) {
        options.offset.set(wanted, "follow", null)
        given = options.offset.get()
      }
    } else {
      const next = anchoredOffset(shown, shownTotal, total, rows, options.anchor?.() ?? "top")
      if (next !== shown) {
        const accepted = options.offset.set(next, "follow", null)
        reported = next
        // A controlled offset moves only when its owner passes the new row back; a canceled
        // change leaves the view where it is.
        if (accepted && options.offset.get() === next) {
          shown = next
        }
      }
    }
    shownTotal = total
    // The content can end above the row a stale offset names: draw a real row.
    const clamped = Math.max(0, Math.min(limit, shown))
    if (clamped !== shown) {
      shown = clamped
      if (reported !== clamped) {
        options.offset.set(clamped, "follow", null)
        reported = clamped
      }
    }
    if (revealAt >= 0) {
      const next = scrollIntoView(shown, revealAt, rows, total)
      revealAt = -1
      if (next !== shown) {
        const accepted = options.offset.set(next, "follow", null)
        reported = next
        if (accepted && options.offset.get() === next) {
          shown = next
        }
      }
    }
    sticking = shown >= limit
    given = options.offset.get()
    return shown
  }

  /** The first row in view, settled at the last known height. */
  function current() {
    return settle(rows)
  }

  /**
   * Moves the first row to `offset`, clamped to the content, and reports the transition: ignored
   * when the drawn row asked for no other, vetoed when the offset's owner canceled it, requested
   * when a controlled owner took a row it hasn't passed back yet, and moved when the first row in
   * view changed. It asks whenever the drawn row or the stored offset moves, since `stickToEnd`
   * draws the end row without storing it; `sync` false leaves a stale offset alone when the drawn
   * row asked for no other.
   */
  function moveTo(offset: number, key: Key | null, reason: string, sync = true) {
    const before = current()
    const total = options.total()
    const limit = limitOf(total)
    const next = Math.max(0, Math.min(limit, offset))
    if (!sync && next === before) {
      return SCROLL_IGNORED
    }
    const stored = options.offset.get()
    let asked = false
    if (next !== before || next !== stored) {
      const changed = options.offset.set(next, reason, key)
      if (options.offset.canceled?.() === true) {
        return SCROLL_VETOED
      }
      if (!changed && next !== stored) {
        return SCROLL_VETOED
      }
      asked = true
    }
    const after = options.offset.get()
    if (after === next) {
      shown = next
      reported = next
      shownTotal = total
      sticking = next >= limit
      given = after
    }
    revealAt = -1
    if (current() !== before) {
      return SCROLL_MOVED
    }
    return asked && next !== before && after !== next ? SCROLL_REQUESTED : SCROLL_IGNORED
  }

  /**
   * Scrolls to `offset`, clamped to the content. Returns false when the view didn't move or its
   * controlled owner canceled the change.
   */
  function scrollTo(
    offset: number,
    key: Key | null = null,
    reason = key === null ? "imperative" : "keyboard",
  ) {
    outcome = moveTo(offset, key, reason)
    return outcome === SCROLL_MOVED
  }

  /** Moves for a key or wheel input, leaving a stale offset alone when the drawn row is asked for. */
  function inputTo(offset: number, key: Key, reason: string) {
    outcome = moveTo(offset, key, reason, false)
    return outcome === SCROLL_MOVED
  }

  /** Records an attempt that asked for nothing, and reports it as one that didn't move. */
  function ignored() {
    outcome = SCROLL_IGNORED
    return false
  }

  return {
    view: {
      /** Settles the first row for a view `viewportRows` tall and returns it. */
      settle,
      /** The first row in view. */
      offset: current,
      /** Reveals an item on the next settle, even when it didn't move the highlight. */
      reveal(index: number) {
        revealAt = index < 0 ? -1 : index
      },
      /** Scrolls so an item is visible now, and returns the first row in view. */
      scrollToIndex(index: number, viewportRows?: number) {
        const height = viewportRows === undefined ? rows : Math.max(0, Math.floor(viewportRows))
        const start = settle(height)
        if (index < 0) {
          return start
        }
        const next = scrollIntoView(start, index, height, options.total())
        if (next !== start) {
          scrollTo(next, null, "imperative")
        }
        return current()
      },
      /** Scrolls so `offset` is the first row in view, clamped to the content. */
      scrollTo,
      /** Scrolls to the first row. */
      scrollToStart() {
        return scrollTo(0, null, "imperative")
      },
      /** Scrolls to the last page: the newest row of a log. */
      scrollToEnd() {
        return scrollTo(options.total(), null, "imperative")
      },
      /** Whether the first row is in view. */
      isAtStart() {
        return current() === 0
      },
      /** Whether the last row is in view. */
      isAtEnd() {
        return current() >= limitOf(options.total())
      },
      /** What a key does to the view: arrows by a row, page keys by a page, End to the end. */
      keys(key: Key) {
        const next = scrollByKey(current(), key, rows, options.total())
        return next === null ? ignored() : inputTo(next, key, "keyboard")
      },
      /**
       * What a wheel report does: `wheelRows` rows, or one row as an arrow when `wheelAsArrows`
       * is set. Returns false at a boundary, so the wheel can bubble to an outer view.
       */
      wheel(key: Key, fallbackStep: number) {
        const ticks = wheelSteps(key)
        if (ticks === 0) {
          return ignored()
        }
        if (options.wheelAsArrows?.() === true) {
          return inputTo(current() + ticks, key, "wheel")
        }
        const step = options.wheelRows ? options.wheelRows() : fallbackStep
        return inputTo(wheelOffset(current(), ticks, rows, options.total(), step), key, "wheel")
      },
      /**
       * The scrollbar thumb in viewport rows, or null when the content fits. The returned object
       * is reused: read `top` and `height` before the next call. It settles the view even when
       * the content fits, so a view that draws itself still knows how tall it is.
       */
      thumb(viewportRows: number) {
        const height = Math.max(0, Math.floor(viewportRows))
        const offset = settle(height)
        const total = options.total()
        if (total <= height) {
          return null
        }
        const most = total - height
        const size = Math.max(1, Math.round((height * height) / total))
        thumbValue.top = most === 0 ? 0 : Math.max(0, Math.round(((height - size) * offset) / most))
        thumbValue.height = size
        return thumbValue
      },
    },
    /** What the last `scrollTo`, `keys` or `wheel` did, for a component that takes an event. */
    lastOutcome() {
      return outcome
    },
  }
}

export {
  anchoredOffset,
  createScroll,
  createScrollState,
  SCROLL_IGNORED,
  SCROLL_MOVED,
  SCROLL_REQUESTED,
  SCROLL_VETOED,
  scrollByKey,
  scrollConsumed,
  scrollIntoView,
  type ScrollAnchor,
  type ScrollOptions,
  type ScrollThumb,
  wheelKey,
  wheelOffset,
  wheelSteps,
}
