import { createListNavigation, runApp, text } from "tui"

const values = ["Chat", "Files", "Logs"]
const disabled = new Set(["Files"])
const navigation = createListNavigation({ orientation: "horizontal", loop: true })
let current = "Chat"

runApp({
  view: (frame) => {
    for (let index = 0; index < values.length; index++) {
      const value = values[index]
      const label = value === current ? `[${value}]` : ` ${value} `
      text(frame, index * 8, 0, label, disabled.has(value) ? frame.theme.disabled : undefined)
    }
  },
  keys: (key) => {
    const next = navigation.move(values, current, key, (value) => disabled.has(value))
    if (next === null) {
      return false
    }
    current = next
    return true
  },
})
