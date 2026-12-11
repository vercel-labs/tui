import type { Key } from "../terminal/keys.ts"

/** @experimental */
interface TypeaheadOptions {
  /** How long keys typed one after another add up, in milliseconds. 500 unless set. */
  timeout?: number
  /** The clock. `Date.now` unless set. */
  now?: () => number
}

/** What a typeahead remembers between keys. @internal */
interface TypeaheadState {
  timeout: number
  now: () => number
  query: string
  last: number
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

/** The state a set of typeahead operations share. @internal */
function createTypeaheadState(options: TypeaheadOptions = {}): TypeaheadState {
  return {
    timeout: options.timeout ?? 500,
    now: options.now ?? (() => Date.now()),
    query: "",
    last: 0,
  }
}

/** The query with this key added, or null when the key does not type. */
function typed(state: TypeaheadState, key: Key) {
  if (key.name !== "char" || key.ctrl || key.alt || key.text === " ") {
    return null
  }
  const time = state.now()
  state.query = time - state.last > state.timeout ? key.text : state.query + key.text
  state.last = time
  return state.query
}

/** The value whose label starts with the typed query, or null. @internal */
function typeaheadFind(
  state: TypeaheadState,
  values: readonly string[],
  labelOf: (value: string) => string,
  current: string,
  key: Key,
  isDisabled?: (value: string) => boolean,
) {
  if (!values.length) {
    return null
  }
  const needle = typed(state, key)
  if (needle === null) {
    return null
  }
  const found = searchValues(values, labelOf, current, needle, isDisabled)
  if (found !== null || needle.length === 1) {
    return found
  }
  // Nothing starts with all of it: start over from the last letter.
  state.query = key.text
  return searchValues(values, labelOf, current, state.query, isDisabled)
}

/** The index whose label starts with the typed query, or null. @internal */
function typeaheadFindIndex(
  state: TypeaheadState,
  count: number,
  labelAt: (index: number) => string,
  at: number,
  key: Key,
  isDisabled?: (index: number) => boolean,
) {
  if (!count) {
    return null
  }
  const needle = typed(state, key)
  if (needle === null) {
    return null
  }
  const found = searchIndex(count, labelAt, at, needle, isDisabled)
  if (found !== null || needle.length === 1) {
    return found
  }
  state.query = key.text
  return searchIndex(count, labelAt, at, state.query, isDisabled)
}

/** Whether a query of more than one letter is still within the timeout. @internal */
function typeaheadIsTyping(state: TypeaheadState) {
  return state.query.length > 1 && state.now() - state.last <= state.timeout
}

/** Forgets the query, so the next key starts it. @internal */
function typeaheadReset(state: TypeaheadState) {
  state.query = ""
  state.last = 0
}

/** The typeahead operations `createTypeahead` returns. @experimental */
interface Typeahead {
  /** The value whose label starts with the typed query, or null. */
  find: (
    values: readonly string[],
    labelOf: (value: string) => string,
    current: string,
    key: Key,
    isDisabled?: (value: string) => boolean,
  ) => string | null
  /** The index whose label starts with the typed query, or null. */
  findIndex: (
    count: number,
    labelAt: (index: number) => string,
    at: number,
    key: Key,
    isDisabled?: (index: number) => boolean,
  ) => number | null
  /** Whether a query of more than one letter is still within the timeout. */
  isTyping: () => boolean
  /** Forgets the query, so the next key starts it. */
  reset: () => void
}

/**
 * Finds an item by typing the start of its label. Keys typed within `timeout` milliseconds of
 * each other add up; one letter typed again cycles through the items it starts. Items that
 * cannot be chosen are skipped.
 * @experimental
 */
function createTypeahead(options: TypeaheadOptions = {}) {
  const state = createTypeaheadState(options)
  return {
    /** The value whose label starts with the typed query, or null. */
    find: (
      values: readonly string[],
      labelOf: (value: string) => string,
      current: string,
      key: Key,
      isDisabled?: (value: string) => boolean,
    ) => typeaheadFind(state, values, labelOf, current, key, isDisabled),
    /** The index whose label starts with the typed query, or null. */
    findIndex: (
      count: number,
      labelAt: (index: number) => string,
      at: number,
      key: Key,
      isDisabled?: (index: number) => boolean,
    ) => typeaheadFindIndex(state, count, labelAt, at, key, isDisabled),
    /** Whether a query of more than one letter is still within the timeout. */
    isTyping: () => typeaheadIsTyping(state),
    /** Forgets the query, so the next key starts it. */
    reset: () => typeaheadReset(state),
  }
}

export {
  createTypeahead,
  createTypeaheadState,
  type Typeahead,
  type TypeaheadOptions,
  type TypeaheadState,
  typeaheadFind,
  typeaheadFindIndex,
  typeaheadIsTyping,
  typeaheadReset,
}
