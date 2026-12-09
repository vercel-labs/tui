import type { LayerOptions } from "../primitive/primitive.ts"

/** @experimental */
interface FocusTrapOptions {
  /** The part or component to focus when the trap opens. The first part unless set. */
  initialFocus?: () => string | undefined
  /** The part or component to focus when it closes. The part that had it before unless set. */
  finalFocus?: () => string | undefined
  /** Whether the focus goes back to where it was when the trap closes. True unless set. */
  restoreFocus?: () => boolean
  /** Whether the trap blocks keys, clicks, and the focus behind it. True unless set. */
  modal?: () => boolean
}

/** The settings a trap gives its slot or layer. @experimental */
interface FocusTrapConfig {
  modal: boolean
  initialFocus: string
  finalFocus: string
  restoreFocus: boolean
}

/**
 * The focus settings for a modal layer or a slot's `trap`: where focus starts when it opens,
 * where it goes when it closes, and whether the part that had it gets it back. The loop does the
 * containment; this reads the answers from functions each time the layer opens or closes.
 * @experimental
 */
function createFocusTrap(options: FocusTrapOptions = {}) {
  function config(): FocusTrapConfig {
    return {
      get modal() {
        return options.modal?.() !== false
      },
      get initialFocus() {
        return options.initialFocus?.() ?? ""
      },
      get finalFocus() {
        return options.finalFocus?.() ?? ""
      },
      get restoreFocus() {
        return options.restoreFocus?.() !== false
      },
    }
  }
  return {
    /** The settings now, ready for `slot(..., { trap })` or a layer. */
    config,
    /** The part or component id to focus when it opens, or "" for the default. */
    initialFocus: () => options.initialFocus?.() ?? "",
    /** The part or component id to focus when it closes, or "" for the default. */
    finalFocus: () => options.finalFocus?.() ?? "",
  }
}

/** The settings a slot's `trap` takes from `createFocusTrap`. */
type FocusTrapLayerOptions = Pick<
  LayerOptions,
  "modal" | "initialFocus" | "finalFocus" | "restoreFocus"
>

export { createFocusTrap, type FocusTrapConfig, type FocusTrapLayerOptions, type FocusTrapOptions }
