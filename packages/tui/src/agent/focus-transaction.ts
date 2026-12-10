import type { Focusable, Frame, Layer } from "../app/frame.ts"

const FOCUS_HOPS = 8

interface FocusEvent {
  part: Focusable | null
  root: string
  reason: string
  chain: number
}

interface LayerSnapshot {
  layers: Layer[]
  saved: Map<string, string>
}

/** What a focus transaction needs from the app loop. @internal */
interface FocusHooks {
  getHeard: () => Focusable | null
  reason: () => string
  setHeard: (part: Focusable | null) => void
  setReason: (reason: string) => void
  deliver: (allowed?: (root: string) => boolean) => boolean
  compose: () => void
  snapshot: () => LayerSnapshot
  restore: (snapshot: LayerSnapshot) => void
}

interface Transaction {
  focused: string
  heard: string
  snapshot: LayerSnapshot
  queue: FocusEvent[]
  last: string
  recording: boolean
}

interface FocusTransactionApi {
  begin: () => void
  end: (allowed: (root: string) => boolean, settle: () => void) => boolean
  record: () => boolean
}

/** Installs the agent focus transaction on a frame, once. @internal */
function installFocusTransaction(frame: Frame) {
  if (frame.focusTransaction) {
    return
  }
  const hooks = frame.focusHooks
  if (!hooks) {
    return
  }
  const available = hooks as FocusHooks
  let transaction: Transaction | null = null

  function record() {
    const tx = transaction
    if (!tx) {
      return false
    }
    if (!tx.recording || frame.focused === tx.last) {
      return true
    }
    tx.last = frame.focused
    const part = frame.focusables.find((item) => item.id === frame.focused) ?? null
    tx.queue.push({ part, root: part ? part.root : "", reason: available.reason(), chain: 0 })
    return true
  }

  function begin() {
    const heard = available.getHeard()
    transaction = {
      focused: frame.focused,
      heard: heard ? heard.id : "",
      snapshot: available.snapshot(),
      queue: [],
      last: frame.focused,
      recording: true,
    }
  }

  function rollback(tx: Transaction, settle: () => void) {
    tx.recording = false
    available.restore(tx.snapshot)
    frame.focused = tx.focused
    available.setHeard(
      tx.heard ? (frame.focusables.find((item) => item.id === tx.heard) ?? null) : null,
    )
    frame.redraw()
    settle()
    available.setHeard(frame.focusables.find((item) => item.id === frame.focused) ?? null)
    available.setReason("auto")
    transaction = null
  }

  function end(allowed: (root: string) => boolean, settle: () => void) {
    const tx = transaction
    if (!tx) {
      return false
    }
    try {
      settle()
      const checked = new Map<string, boolean>()
      const check = (root: string) => {
        if (!root) {
          return true
        }
        const known = checked.get(root)
        if (known !== undefined) {
          return known
        }
        const allowedRoot = allowed(root)
        checked.set(root, allowedRoot)
        return allowedRoot
      }
      const firstHeard = tx.heard
        ? (frame.focusables.find((item) => item.id === tx.heard) ?? null)
        : null
      for (const event of tx.queue) {
        if (event.part && !check(event.root)) {
          rollback(tx, settle)
          return false
        }
      }
      let heard = firstHeard
      let index = 0
      while (index < tx.queue.length) {
        const event = tx.queue[index]
        index++
        const queued = tx.queue.length
        if (event.part) {
          if (!check(event.root)) {
            rollback(tx, settle)
            return false
          }
          if ((heard?.id ?? "") !== event.part.id) {
            if (heard && check(heard.root)) {
              heard.onBlur?.({ id: heard.root, part: heard.id, reason: event.reason })
            }
            event.part.onFocus?.({
              id: event.part.root,
              part: event.part.id,
              reason: event.reason,
            })
            heard = event.part
          }
        } else if (heard) {
          if (check(heard.root)) {
            heard.onBlur?.({ id: heard.root, part: heard.id, reason: event.reason })
          }
          heard = null
        }
        settle()
        const chain = event.chain + 1
        for (let added = queued; added < tx.queue.length; added++) {
          tx.queue[added].chain = Math.max(tx.queue[added].chain, chain)
          if (tx.queue[added].chain >= FOCUS_HOPS) {
            rollback(tx, settle)
            return false
          }
        }
      }
      available.setHeard(heard)
      available.setReason("auto")
      transaction = null
      return true
    } catch (failure) {
      try {
        rollback(tx, settle)
      } catch {
        // The original failure is the one to report.
      }
      transaction = null
      throw failure
    }
  }

  frame.focusTransaction = { begin, end, record } satisfies FocusTransactionApi
}

export { installFocusTransaction, type FocusHooks, type FocusTransactionApi }
