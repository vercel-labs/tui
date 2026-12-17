import assert from "node:assert/strict"
import { test } from "node:test"
import { createTestApp, Slider } from "../src/index.ts"

test("a slider cuts its value to the room its label leaves", () => {
  const app = createTestApp({
    columns: 6,
    rows: 1,
    view: (frame) =>
      Slider.Root(
        frame,
        { id: "percent", label: "Vol", defaultValue: 100, format: (value) => `${value}%` },
        (root) => Slider.Content(root, { x: 0, y: 0, columns: 6, rows: 1 }),
      ),
  })
  assert.deepEqual(app.screen(), ["Vol 1…"])
})

test("a slider value wider than its rect shows its own digits, not the tail", () => {
  const app = createTestApp({
    columns: 3,
    rows: 1,
    view: (frame) =>
      Slider.Root(
        frame,
        {
          id: "percent",
          defaultValue: 100,
          spacing: { gap: 0 },
          format: (value) => `${value}%`,
        },
        (root) => Slider.Content(root, { x: 0, y: 0, columns: 3, rows: 1 }),
      ),
  })
  assert.deepEqual(app.screen(), ["10…"])
})

test("a slider whose value exactly fills the room keeps the gap", () => {
  const app = createTestApp({
    columns: 8,
    rows: 1,
    view: (frame) =>
      Slider.Root(
        frame,
        { id: "percent", label: "Vol", defaultValue: 100, format: (value) => `${value}%` },
        (root) => Slider.Content(root, { x: 0, y: 0, columns: 8, rows: 1 }),
      ),
  })
  assert.deepEqual(app.screen(), ["Vol 100%"])
})

test("a slider fits a wide value by its columns, not its length", () => {
  const app = createTestApp({
    columns: 5,
    rows: 1,
    view: (frame) =>
      Slider.Root(
        frame,
        { id: "wide", defaultValue: 50, spacing: { gap: 0 }, format: () => "日本語" },
        (root) => Slider.Content(root, { x: 0, y: 0, columns: 5, rows: 1 }),
      ),
  })
  assert.deepEqual(app.screen(), ["日本…"])
})

test("a slider hiding its value gives the whole rect to the track", () => {
  const app = createTestApp({
    columns: 10,
    rows: 1,
    view: (frame) =>
      Slider.Root(frame, { id: "quiet", defaultValue: 50, showValue: false }, (root) =>
        Slider.Content(root, { x: 0, y: 0, columns: 10, rows: 1 }),
      ),
  })
  assert.deepEqual(app.screen(), ["━━━━━●────"])
})
