import type { Frame, PointerCaptureOptions } from "../app/frame.ts"
import type { Key } from "../terminal/keys.ts"

/**
 * Takes every drag, move and release report from a press until the button is released,
 * wherever the pointer goes: a one-row track or one-column divider keeps dragging outside
 * it. Call it from a part's `mouse` handler while it takes the press. `handler` gets each
 * report and returns whether it took it; the capture ends after the release reaches it.
 * Losing the terminal's focus ends it, and with `cancelOnEscape` Escape ends it before an
 * open dialog or the app sees the key. `onCancel` runs for either and when a modal opens over the
 * part, unless an agent step's policy doesn't reach the capture owner: then it ends with no
 * callback. Starting a capture cancels the one in force first, and gives way to a capture that
 * cancel starts.
 * @experimental
 */
function startCapture(
  frame: Frame,
  handler: (key: Key) => boolean,
  options?: PointerCaptureOptions,
) {
  const attempt = (frame.captureId ?? 0) + 1
  frame.captureId = attempt
  const cancelPrevious = frame.cancelPointer
  const previous = frame.captureEnd
  if (cancelPrevious || previous) {
    frame.captureEnd = null
    frame.captureKey = null
    frame.cancelPointer = undefined
    frame.captureTrap = ""
    if (cancelPrevious) {
      cancelPrevious()
    } else {
      previous?.(true)
    }
    if (frame.captureId !== attempt || frame.captureEnd) {
      return
    }
  }
  const root = frame.pointerRoot
  const onCancel = options?.onCancel
  const cancelOnEscape = options?.cancelOnEscape === true
  const button = options?.button
  let active = true
  /** Whether an agent step may reach the component that owns the capture. */
  const allowed = () => {
    const check = frame.keysFirstAllowed
    return !check || (root !== "" && check(root))
  }
  const end = (cancel: boolean) => {
    if (!active) {
      return
    }
    active = false
    if (frame.captureId === attempt) {
      frame.captureEnd = null
      frame.captureKey = null
      frame.cancelPointer = undefined
      frame.captureTrap = ""
    }
    if (cancel) {
      onCancel?.()
    }
  }
  const captureKey = (key: Key) => {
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
        if (action === "release" && (button === undefined || mouse.button === button)) {
          end(false)
        }
        return handled ? 1 : 3
      }
      return 0
    }
    if (key.name === "blur" && allowed()) {
      end(true)
    } else if (key.name === "escape" && cancelOnEscape && allowed()) {
      end(true)
      return 2
    }
    return 0
  }
  frame.captureTrap = frame.pointerTrap
  frame.cancelPointer = () => end(allowed())
  frame.captureKey = captureKey
  frame.captureEnd = end
}

/** Starts a capture, installing the behavior on the frame on first use. @experimental */
function capturePointer(
  frame: Frame,
  handler: (key: Key) => boolean,
  options?: PointerCaptureOptions,
) {
  installPointerCapture(frame)
  startCapture(frame, handler, options)
}

/**
 * Installs `frame.capturePointer` and `frame.releasePointer` on first use, so an app that never
 * captures the pointer does not link the behavior. Every capture entry point calls it.
 * @experimental
 */
function installPointerCapture(frame: Frame) {
  if (frame.capturePointer) {
    return
  }
  frame.capturePointer = (handler, options) => startCapture(frame, handler, options)
  frame.releasePointer = () => {
    releasePointer(frame)
  }
}

/**
 * Stops the frame's capture without running its `onCancel`, as a drag that refuses itself does.
 * @experimental
 */
function releasePointer(frame: Frame) {
  if (frame.captureEnd) {
    frame.captureEnd(false)
    return
  }
  frame.captureKey = null
  frame.cancelPointer = undefined
  frame.captureTrap = ""
}

export { capturePointer, installPointerCapture, releasePointer }
