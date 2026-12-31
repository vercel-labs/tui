import type { Key } from "../terminal/keys.ts"

/** @experimental */
interface InputHistoryOptions {
  /** The entries, oldest first. */
  entries: () => readonly string[]
  /** The text in the field now. */
  read: () => string
  /** Puts text in the field. False when the field refused it. */
  write: (value: string, key: Key) => boolean | void
  /**
   * Whether Up or Down is free to leave the field: true at a single-line field, and at the
   * first or last row of a multiline one.
   */
  atEdge?: (direction: "up" | "down") => boolean
}

/**
 * Shell-style history recall for a text field: Up walks back through the entries, Down walks
 * forward, and coming past the newest restores the draft that was being typed. It only takes a
 * plain Up or Down when the field says that direction may leave it.
 * @experimental
 */
function createInputHistory(options: InputHistoryOptions) {
  /** The entry being shown, or -1 while the draft is showing. */
  let index = -1
  /** The draft that was in the field when history recall started. */
  let draft = ""

  function reset() {
    index = -1
    draft = ""
  }

  function keys(key: Key) {
    if (
      (key.name !== "up" && key.name !== "down") ||
      key.ctrl ||
      key.alt ||
      key.shift ||
      !key.alone
    ) {
      return false
    }
    const direction = key.name
    if (options.atEdge?.(direction) === false) {
      return false
    }
    const entries = options.entries()
    if (!entries.length && direction === "up") {
      return false
    }
    if (entries.length && index >= entries.length) {
      index = entries.length - 1
    }
    if (direction === "up") {
      let next = index
      if (index < 0) {
        draft = options.read()
        next = entries.length - 1
      } else if (index > 0) {
        next = index - 1
      } else {
        return false
      }
      if (options.write(entries[next] ?? "", key) === false) {
        return false
      }
      index = next
      return true
    }
    if (index < 0) {
      return false
    }
    if (index < entries.length - 1) {
      const next = index + 1
      if (options.write(entries[next] ?? "", key) === false) {
        return false
      }
      index = next
      return true
    }
    if (options.write(draft, key) === false) {
      return false
    }
    index = -1
    return true
  }

  return {
    /** Handles a plain Up or Down when the field is at that edge. */
    keys,
    /** Forgets the position and the draft, as a submit does. */
    reset,
  }
}

export { createInputHistory, type InputHistoryOptions }
