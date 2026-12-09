import type { Frame, Layer } from "../app/frame.ts"
import type { Rect } from "../cells/cells.ts"
import type { Key } from "../terminal/keys.ts"

/** Why a layer closed. @experimental */
type DismissReason = "escape-key" | "outside-press"

/** What a refused dismissal heard. @experimental */
interface DismissAttempt {
  reason: DismissReason
  key: Key | null
}

/** @experimental */
interface DismissOptions {
  /** Whether the layer is open now. A closed layer registers nothing. */
  open: () => boolean
  /** Closes it. True when it closed, so the key or press is taken. */
  close: (reason: DismissReason, key: Key | null) => boolean
  /** Whether Escape closes it. True unless set. */
  dismissible?: () => boolean
  /** Whether a press outside it closes it. False unless set. */
  closeOnOutsidePress?: () => boolean
  /** Runs when a dismissal was refused by `dismissible` or `closeOnOutsidePress`. */
  onDismissAttempt?: (details: DismissAttempt) => void
  /** Its own keys before Escape, such as a dialog's `keys` prop. True when it took the key. */
  keysFirst?: (key: Key) => boolean
}

/**
 * The dismissal shared by dialogs, menus, selects and other layers: Escape, and a press outside
 * the layer. It registers the layer on `frame.layers` while it is open, so the top layer hears
 * those first, and it can run as a pure Escape handler outside a frame.
 * @experimental
 */
function createDismiss(options: DismissOptions) {
  function refuse(reason: DismissReason, key: Key | null) {
    options.onDismissAttempt?.({ reason, key })
    return false
  }
  /** Handles a press outside the layer. False when it leaves the press alone. */
  function outside(key: Key) {
    const closes = options.closeOnOutsidePress?.()
    if (closes !== true) {
      return closes === false ? refuse("outside-press", key) : false
    }
    return options.close("outside-press", key)
  }
  function escape(key: Key) {
    if (!options.open() || key.name !== "escape") {
      return false
    }
    if (options.dismissible?.() === false) {
      return refuse("escape-key", key)
    }
    return options.close("escape-key", key)
  }
  /** Registers the open layer for this frame. Call it while drawing the layer. */
  function register(
    frame: Frame,
    config: {
      id: string
      owner: string
      rect: Rect
      modal: boolean
      contains?: (x: number, y: number) => boolean
      /** The part or component to focus when it opens. The first part unless set. */
      initialFocus?: string
      /** The part or component to focus when it closes. */
      finalFocus?: string
      /** Whether the focus goes back where it was when it closes. True unless set. */
      restoreFocus?: boolean
    },
  ) {
    if (!options.open()) {
      return undefined
    }
    const layer: Layer = {
      id: config.id,
      owner: config.owner,
      rect: config.rect,
      modal: config.modal,
      contains: config.contains ?? null,
      keysFirst: options.keysFirst ?? null,
      keysFirstOwner: config.owner,
      keys: null,
      keysOwner: "",
      onEscape: escape,
      onEscapeOwner: config.owner,
      onOutsidePress: outside,
      onOutsidePressOwner: config.owner,
      initialFocus: config.initialFocus ?? "",
      finalFocus: config.finalFocus ?? "",
      restoreFocus: config.restoreFocus !== false,
    }
    frame.layers.push(layer)
    return layer
  }
  return { register, escape, outside }
}

export { createDismiss, type DismissAttempt, type DismissOptions, type DismissReason }
