import { describe, expect, test, vi } from "vitest"
import { createFirstFrameHold } from "./first-frame"

const ENTER = "\x1b[?1049h\x1b[H\x1b[2J"
const FRAME = "\x1b[?2026h\x1b[?25l\x1b[H\x1b[2Jhello\x1b[?2026l"

describe("first frame hold", () => {
  test("holds a cleared screen until the run's first frame is whole", () => {
    const sent: string[] = []
    const hold = createFirstFrameHold((data) => sent.push(data), 5000)
    hold.begin()
    hold.write(ENTER)
    expect(sent).toEqual([])
    hold.write(FRAME)
    expect(sent).toEqual([ENTER + FRAME])
  })

  test("holds a frame split across writes until its end arrives", () => {
    const sent: string[] = []
    const hold = createFirstFrameHold((data) => sent.push(data), 5000)
    hold.begin()
    hold.write(ENTER)
    hold.write(FRAME.slice(0, 12))
    expect(sent).toEqual([])
    hold.write(FRAME.slice(12))
    expect(sent).toEqual([ENTER + FRAME])
  })

  test("sends a run's later output straight through", () => {
    const sent: string[] = []
    const hold = createFirstFrameHold((data) => sent.push(data), 5000)
    hold.begin()
    hold.write(FRAME)
    hold.write("next")
    expect(sent).toEqual([FRAME, "next"])
  })

  test("releases what it holds before a frame, such as on exit", () => {
    const sent: string[] = []
    const hold = createFirstFrameHold((data) => sent.push(data), 5000)
    hold.begin()
    hold.write(ENTER)
    hold.release()
    expect(sent).toEqual([ENTER])
  })

  test("releases after the hold time when no frame comes", () => {
    vi.useFakeTimers()
    try {
      const sent: string[] = []
      const hold = createFirstFrameHold((data) => sent.push(data), 5000)
      hold.begin()
      hold.write(ENTER)
      vi.advanceTimersByTime(4999)
      expect(sent).toEqual([])
      vi.advanceTimersByTime(1)
      expect(sent).toEqual([ENTER])
    } finally {
      vi.useRealTimers()
    }
  })

  test("holds again when a run starts", () => {
    const sent: string[] = []
    const hold = createFirstFrameHold((data) => sent.push(data), 5000)
    hold.begin()
    hold.write(FRAME)
    hold.begin()
    hold.write(ENTER)
    expect(sent).toEqual([FRAME])
    hold.write(FRAME)
    expect(sent).toEqual([FRAME, ENTER + FRAME])
  })
})
