import assert from "node:assert/strict"
import { test } from "node:test"
import {
  asciiGlyphs,
  CheckboxGroup,
  createTestApp,
  type Frame,
  Listbox,
  Slider,
  Tabs,
} from "../src/index.ts"

function screenAt(width: number, columns: number, rows: number, draw: (frame: Frame) => void) {
  const app = createTestApp({
    columns,
    rows,
    glyphs: asciiGlyphs,
    view: (frame) => {
      frame.cells.ambiguousWidth = width
      draw(frame)
    },
  })
  return app.screen()
}

const drawSlider = (f: Frame) =>
  Slider.Root(f, { id: "s", label: "Vol", defaultValue: 50, format: (v) => `±${v}` }, (r) =>
    Slider.Content(r, f.rect),
  )

test("a slider measures its label and value at the frame's ambiguous character width", () => {
  assert.deepEqual(screenAt(1, 12, 1, drawSlider), ["Vol ==O- ±50"])
  assert.deepEqual(screenAt(2, 12, 1, drawSlider), ["Vol =O- ±50"])
})

test("tabs measure their labels at the frame's ambiguous character width", () => {
  const tabs = [
    { value: "a", label: "ΩΩΩΩ" },
    { value: "b", label: "two" },
  ]
  const draw = (f: Frame) => Tabs.Root(f, { id: "t", items: tabs }, (r) => Tabs.List(r, f.rect))
  assert.deepEqual(screenAt(1, 20, 1, draw), [" ΩΩΩΩ  two"])
  assert.deepEqual(screenAt(2, 20, 1, draw), [" ΩΩΩΩ  two"])
})

test("a listbox measures its rows at the frame's ambiguous character width", () => {
  const short = [{ value: "a", label: "ΩΩ" }]
  const draw = (f: Frame) =>
    Listbox.Root(f, { id: "l", defaultValue: "a", items: short }, (r) => Listbox.Content(r, f.rect))
  assert.deepEqual(screenAt(1, 12, 1, draw), [" ΩΩ       *"])
  assert.deepEqual(screenAt(2, 12, 1, draw), [" ΩΩ     *"])
})

test("a checkbox group truncates at the frame's ambiguous character width", () => {
  const long = [{ value: "a", label: "ΩΩΩΩΩΩ" }]
  const draw = (f: Frame) =>
    CheckboxGroup.Root(f, { id: "c", items: long }, (r) => CheckboxGroup.Content(r, f.rect))
  assert.deepEqual(screenAt(1, 12, 1, draw), ["[ ] ΩΩΩΩΩΩ"])
  assert.deepEqual(screenAt(2, 12, 1, draw), ["[ ] ΩΩΩ…"])
})
