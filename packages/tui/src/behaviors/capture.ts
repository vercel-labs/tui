import type { Frame } from "../app/frame.ts"
import type { Key } from "../terminal/keys.ts"

/**
 * How a pointer capture ends without a release.
 * @experimental
 */
interface PointerCaptureOptions {
  /** Runs when the terminal loses focus, or Escape cancels the capture. */
  onCancel?: () => void
  /** Whether Escape ends the capture first: a dialog behind it and the app never see the key. */
  cancelOnEscape?: boolean
}

/**
 * Takes every drag, move and release report from a press until the button is released,
 * wherever the pointer goes: a one-row track or one-column divider keeps dragging outside
 * it. Call it from a part's `mouse` handler while it takes the press. `handler` gets each
 * report and returns whether it took it; the capture ends after the release reaches it.
 * Losing the terminal's focus ends it, and with `cancelOnEscape` Escape ends it before an
 * open dialog or the app sees the key. `onCancel` runs for either.
 * @experimental
 */
function capturePointer(
  frame: Frame,
  handler: (key: Key) => boolean,
  options?: PointerCaptureOptions,
): void {
  const root = frame.pointerRoot
  const onCancel = options?.onCancel
  const cancelOnEscape = options?.cancelOnEscape === true
  let active = true
  /** Whether an agent step may reach the component that owns the capture. */
  const allowed = () => {
    const check = frame.keysFirstAllowed
    return !check || (root !== "" && check(root))
  }
  const cancel = () => {
    active = false
    frame.captureKey = null
    onCancel?.()
  }
  frame.captureKey = (key) => {
    if (!active) {
      return 0
    }
    const mouse = key.mouse
    if (mouse) {
      const action = mouse.action
      if (action === "drag" || action === "move" || action === "release") {
        frame.pointer.x = mouse.x
        frame.pointer.y = mouse.y
        const handled = handler(key)
        if (action === "release") {
          active = false
          frame.captureKey = null
        }
        return handled ? 1 : 0
      }
      return 0
    }
    if (key.name === "blur" && allowed()) {
      cancel()
    } else if (key.name === "escape" && cancelOnEscape && allowed()) {
      cancel()
      return 2
    }
    return 0
  }
}

/**
 * Stops the frame's capture without running its `onCancel`, as a drag that refuses itself does.
 * @experimental
 */
function releasePointer(frame: Frame): void {
  frame.captureKey = null
}

export { capturePointer, releasePointer, type PointerCaptureOptions }
