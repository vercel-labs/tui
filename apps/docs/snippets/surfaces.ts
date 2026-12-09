import { Button, defaultTheme, Input, runApp, text } from "tui"

runApp({
  // A surface of the app's own, on any terminal: nothing is asked of the terminal's answer.
  theme: { ...defaultTheme, surface: { bg: "#2a2f3a" } },
  view: (frame) => {
    Input.Root(frame, { id: "city", placeholder: "City" }, (root) =>
      Input.Field(root, { x: 2, y: 1, columns: 24, rows: 1 }),
    )
    // This button keeps a fill of its own.
    Button.Root(frame, { id: "search", label: "Search", style: { bg: 4 } }, (root) =>
      Button.Content(root, { x: 2, y: 3, columns: 10, rows: 1 }),
    )
    if (frame.background !== null) {
      text(frame, 2, 5, `The terminal's background is ${frame.background}`)
    }
  },
})
