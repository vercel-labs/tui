import type { Rect } from "../cells/cells.ts"
import type { Frame } from "../app/frame.ts"
import type { Key } from "../terminal/keys.ts"
import type { Controllable, LayerOptions } from "../primitive/primitive.ts"
import { createDismiss, type DismissAttempt } from "./dismiss.ts"
import { createFocusTrap } from "./focus-trap.ts"
import { positionRect, type PositionOptions, type PositionedRect } from "./position.ts"

/** @experimental */
interface PopupOptions {
  /** Whether it is open, controlled or held by the caller. */
  open: Controllable<boolean>
  /** Whether it blocks keys, clicks, and focus behind it. True unless set. */
  modal?: () => boolean
  /** Whether Escape closes it. True unless set. */
  dismissible?: () => boolean
  /** Whether a press outside it closes it. False unless set. */
  closeOnOutsidePress?: () => boolean
  /** Runs when a dismissal was refused. */
  onDismissAttempt?: (details: DismissAttempt) => void
  /** Its own keys before Escape, such as a search field's. True when it took the key. */
  keysFirst?: (key: Key) => boolean
  /** The part or component to focus when it opens. */
  initialFocus?: () => string | undefined
  /** The part or component to focus when it closes. */
  finalFocus?: () => string | undefined
  /** Whether the previous part gets the focus back. True unless set. */
  restoreFocus?: () => boolean
  /** Where it prefers to sit beside its anchor. */
  placement?: () => PositionOptions | undefined
}

/**
 * An open layer over the view: open state, Escape and outside-press dismissal, focus, and cell
 * placement. It composes `createDismiss`, `createFocusTrap`, and `positionRect`; the caller
 * draws the popup and supplies its anchor and size.
 * @experimental
 */
function createPopup(options: PopupOptions) {
  const dismiss = createDismiss({
    open: () => options.open.get(),
    close: (reason, key) => options.open.set(false, reason, key),
    dismissible: () => options.dismissible?.() ?? true,
    closeOnOutsidePress: () => options.closeOnOutsidePress?.() === true,
    onDismissAttempt: (details) => options.onDismissAttempt?.(details),
    keysFirst: (key) => options.keysFirst?.(key) === true,
  })
  const trap = createFocusTrap({
    initialFocus: () => options.initialFocus?.() ?? "",
    finalFocus: () => options.finalFocus?.() ?? "",
    restoreFocus: () => options.restoreFocus?.() !== false,
    modal: () => options.modal?.() !== false,
  })
  function isOpen() {
    return options.open.get()
  }
  function open(reason = "imperative", key: Key | null = null) {
    return options.open.set(true, reason, key)
  }
  function close(reason = "imperative", key: Key | null = null) {
    return options.open.set(false, reason, key)
  }
  function toggle(reason = "imperative", key: Key | null = null) {
    return isOpen() ? close(reason, key) : open(reason, key)
  }
  /** The rect for a popup of `size` beside `anchor` inside `bounds`. */
  function place(
    anchor: Rect | { x: number; y: number },
    size: { columns: number; rows: number },
    bounds: Rect,
  ): PositionedRect {
    return positionRect(anchor, size, bounds, options.placement?.())
  }
  /**
   * The settings a slot's `trap` takes: live modal, focus, Escape and outside-press rules.
   * Pass `(part) => part.api.popup.trap()` so a changing `modal()` reaches the layer.
   */
  function trapOptions(): LayerOptions {
    return {
      modalRule: () => options.modal?.() !== false,
      initialFocusRule: () => options.initialFocus?.() ?? "",
      finalFocusRule: () => options.finalFocus?.() ?? "",
      restoreFocusRule: () => options.restoreFocus?.() !== false,
      keysFirst: (key) => options.keysFirst?.(key) === true,
      escape: (key) => dismiss.escape(key),
      outsidePress: (key) => dismiss.outside(key),
    }
  }
  /** Adds the open popup to this frame's layers. Call it while drawing the popup. */
  function register(
    frame: Frame,
    config: {
      id: string
      owner: string
      rect: Rect
      contains?: (x: number, y: number) => boolean
    },
  ) {
    const settings = trap.config()
    const modal = settings.modal
    const initialFocus = settings.initialFocus
    const finalFocus = settings.finalFocus
    const restoreFocus = settings.restoreFocus
    return dismiss.register(frame, {
      id: config.id,
      owner: config.owner,
      rect: config.rect,
      modal,
      contains: config.contains,
      initialFocus,
      finalFocus,
      restoreFocus,
    })
  }
  return { isOpen, open, close, toggle, place, trap: trapOptions, register }
}

export { createPopup, type PopupOptions }
