import type { Key } from "../terminal/keys.ts"

/** @experimental */
interface PressOptions {
  /** Whether it can be pressed now. */
  disabled?: () => boolean
  /**
   * Runs when Enter, Space, a left click, or a program presses it. Returning false says the
   * control did not take the press, so a key bubbles to the app.
   */
  onPress: (key: Key | null) => unknown
  /** Whether Space presses it along with Enter. True unless set. */
  space?: () => boolean
}

/**
 * The activation shared by buttons, switches and triggers: Enter or Space, a left click, or a
 * program. Space can be turned off for a control that leaves it to its app.
 * @experimental
 */
function createPress(options: PressOptions) {
  function disabled() {
    return options.disabled?.() === true
  }
  function press(key: Key | null = null) {
    if (disabled()) {
      return false
    }
    const result = options.onPress(key)
    return !(typeof result === "boolean" && result === false)
  }
  function keys(key: Key) {
    if (disabled() || !key.alone) {
      return false
    }
    const space =
      options.space?.() !== false &&
      key.name === "char" &&
      key.text === " " &&
      !key.ctrl &&
      !key.alt
    const enter = key.name === "enter" && !key.ctrl && !key.alt && !key.shift
    if (!space && !enter) {
      return false
    }
    return press(key)
  }
  function mousePress(key: Key) {
    const mouse = key.mouse
    if (disabled() || mouse?.action !== "press" || mouse.button !== "left") {
      return false
    }
    press(key)
    return true
  }
  return {
    /** Whether it can be pressed now. */
    disabled,
    /** Enter or Space, on its own. False when the key is not a press. */
    keys,
    /** A left click. False when the key is not a press. */
    mouse: mousePress,
    /** Presses it from a program or an agent. False when it is disabled. */
    press,
  }
}

export { createPress, type PressOptions }
