import type { Key } from "../terminal/keys.ts"

/** @experimental */
interface TypeaheadOptions {
  /** How long keys typed one after another add up, in milliseconds. 500 unless set. */
  timeout?: number
  /** The clock. `Date.now` unless set. */
  now?: () => number
}

/** One letter typed again asks for the next item that starts with it. */
function prefixOf(needle: string) {
  let repeated = needle.length > 1
  for (let index = 1; repeated && index < needle.length; index++) {
    if (needle[index] !== needle[0]) {
      repeated = false
    }
  }
  return repeated ? needle[0] : needle
}

/** The value that starts with the query, searching from `current`, or null. */
function searchValues(
  values: readonly string[],
  labelOf: (value: string) => string,
  current: string,
  needle: string,
  isDisabled?: (value: string) => boolean,
) {
  const prefix = prefixOf(needle.toLowerCase())
  const at = values.indexOf(current)
  const start = Math.max(0, at)
  // One letter starts after the highlight, so typing it again moves on.
  const offset = prefix.length === 1 && at >= 0 ? 1 : 0
  for (let step = 0; step < values.length; step++) {
    const value = values[(start + offset + step) % values.length]
    if (isDisabled && isDisabled(value)) {
      continue
    }
    if (labelOf(value).toLowerCase().startsWith(prefix)) {
      return value
    }
  }
  return null
}
/** The index that starts with the query, searching from index `at`, or null. */
function searchIndex(
  count: number,
  labelAt: (index: number) => string,
  at: number,
  needle: string,
  isDisabled?: (index: number) => boolean,
) {
  const prefix = prefixOf(needle.toLowerCase())
  const start = Math.max(0, at)
  const offset = prefix.length === 1 && at >= 0 ? 1 : 0
  for (let step = 0; step < count; step++) {
    const index = (start + offset + step) % count
    if (isDisabled && isDisabled(index)) {
      continue
    }
    if (labelAt(index).toLowerCase().startsWith(prefix)) {
      return index
    }
  }
  return null
}

/**
 * Finds an item by typing the start of its label. Keys typed within `timeout` milliseconds of
 * each other add up; one letter typed again cycles through the items it starts. Items that
 * cannot be chosen are skipped.
 * @experimental
 */
function createTypeahead(options: TypeaheadOptions = {}) {
  const timeout = options.timeout ?? 500
  const now = options.now ?? (() => Date.now())
  let query = ""
  let last = 0

  /** The query with this key added, or null when the key does not type. */
  function typed(key: Key) {
    if (key.name !== "char" || key.ctrl || key.alt || key.text === " ") {
      return null
    }
    const time = now()
    query = time - last > timeout ? key.text : query + key.text
    last = time
    return query
  }
  function find(
    values: readonly string[],
    labelOf: (value: string) => string,
    current: string,
    key: Key,
    isDisabled?: (value: string) => boolean,
  ) {
    if (!values.length) {
      return null
    }
    const needle = typed(key)
    if (needle === null) {
      return null
    }
    const found = searchValues(values, labelOf, current, needle, isDisabled)
    if (found !== null || needle.length === 1) {
      return found
    }
    // Nothing starts with all of it: start over from the last letter.
    query = key.text
    return searchValues(values, labelOf, current, query, isDisabled)
  }

  function findIndex(
    count: number,
    labelAt: (index: number) => string,
    at: number,
    key: Key,
    isDisabled?: (index: number) => boolean,
  ) {
    if (!count) {
      return null
    }
    const needle = typed(key)
    if (needle === null) {
      return null
    }
    const found = searchIndex(count, labelAt, at, needle, isDisabled)
    if (found !== null || needle.length === 1) {
      return found
    }
    query = key.text
    return searchIndex(count, labelAt, at, query, isDisabled)
  }

  /** Whether a query of more than one letter is still within the timeout. */
  function isTyping() {
    return query.length > 1 && now() - last <= timeout
  }

  function reset() {
    query = ""
    last = 0
  }

  return {
    /** The value whose label starts with the typed query, or null. */
    find,
    /** The index whose label starts with the typed query, or null. */
    findIndex,
    /** Whether a query of more than one letter is still within the timeout. */
    isTyping,
    /** Forgets the query, so the next key starts it. */
    reset,
  }
}

export { createTypeahead, type TypeaheadOptions }
