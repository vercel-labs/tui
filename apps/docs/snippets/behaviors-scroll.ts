import { createScroll, runApp, text } from "tui"

const lines = Array.from({ length: 100 }, (_, index) => `line ${index}`)
let offset = 0

const log = createScroll({
  total: () => lines.length,
  offset: {
    get: () => offset,
    set: (next) => {
      const changed = next !== offset
      offset = next
      return changed
    },
  },
  stickToEnd: () => true,
})

runApp({
  view: (frame) => {
    const first = log.settle(frame.rect.rows)
    for (let row = 0; row < frame.rect.rows && first + row < lines.length; row++) {
      text(frame, frame.rect.x, frame.rect.y + row, lines[first + row])
    }
  },
  keys: (key) => log.keys(key),
})
