// A frame is written whole between these: the start comes before its first row and the end after
// its last.
const SYNC_START = "\x1b[?2026h"
const SYNC_END = "\x1b[?2026l"

/**
 * Holds a run's output until its first frame is whole, then gives it up in one write, so the
 * terminal never shows the run's screen cleared and empty. A run that writes no frames gives up
 * what it wrote after `holdMillis`.
 */
function createFirstFrameHold(send: (data: string) => void, holdMillis: number) {
  let held = ""
  let holding = false
  let timer: ReturnType<typeof setTimeout> | null = null

  function stop() {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }

  /** Gives up everything held. */
  function release() {
    stop()
    if (!holding) {
      return
    }
    holding = false
    const data = held
    held = ""
    if (data) {
      send(data)
    }
  }

  /** Holds what a run writes until its first whole frame, then sends everything at once. */
  function write(data: string) {
    if (!holding) {
      send(data)
      return
    }
    held += data
    const start = held.indexOf(SYNC_START)
    if (start !== -1 && held.indexOf(SYNC_END, start + SYNC_START.length) !== -1) {
      release()
      return
    }
    // The clock starts with the run's first output, so loading an example takes as long as it takes.
    if (timer === null) {
      timer = setTimeout(release, holdMillis)
    }
  }

  /** Starts holding, for one run. */
  function begin() {
    stop()
    held = ""
    holding = true
  }

  return { begin, write, release }
}

export { createFirstFrameHold }
