// Times Markdown layout on a document like a chat's and on text full of unclosed emphasis
// openers, and reports how often laying it out collects: a count of garbage collections per
// layout, so a change that allocates more than before shows.

import { PerformanceObserver } from "node:perf_hooks"
import { createMarkdown, createStyles } from "../packages/tui/src/index.ts"

const styles = createStyles()

const paragraph =
  "The **quick** _brown_ fox jumps over the `lazy` dog, [again](https://example.com/docs) and " +
  "again, with snake_case_name and ~~struck~~ text that wraps at the width. 漢字 and 😀 too.\n\n"
const normal = paragraph.repeat(300)

const shapes: [string, string][] = [
  ["openers, no closer *", "*a ".repeat(16_000)],
  ["openers, no closer _", "_a ".repeat(16_000)],
  ["strong openers, no closer", "**a ".repeat(12_000)],
  ["openers and one far closer", "*a ".repeat(16_000) + "b*"],
]

/** One layout of `source`, on its own Markdown so nothing is cached from the last one. */
function layout(source: string) {
  createMarkdown(styles).lines(source, 80)
}

function milliseconds(source: string) {
  let best = Infinity
  for (let round = 0; round < 5; round++) {
    const start = process.hrtime.bigint()
    layout(source)
    const took = Number(process.hrtime.bigint() - start) / 1e6
    if (took < best) {
      best = took
    }
  }
  return best
}

/** Scavenges per layout of `source`: one collection is one measure of the garbage it makes. */
async function scavengesPerLayout(source: string, count: number) {
  let scavenges = 0
  const observer = new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      if ((entry as { detail?: { kind?: number } }).detail?.kind === 1) {
        scavenges++
      }
    }
  })
  observer.observe({ entryTypes: ["gc"] })
  // Let the observer start, then lay out, then wait for its last notifications.
  await new Promise((resolve) => setTimeout(resolve, 0))
  for (let index = 0; index < count; index++) {
    layout(source)
  }
  await new Promise((resolve) => setTimeout(resolve, 50))
  observer.disconnect()
  return scavenges / count
}

console.log(`normal document (${Math.round(normal.length / 1024)} KB, ms)`)
console.log(`  ${milliseconds(normal).toFixed(1)}`)

console.log("unclosed emphasis (ms)")
for (const [label, source] of shapes) {
  console.log(`  ${label.padEnd(28)} ${milliseconds(source).toFixed(1)}`)
}

console.log("allocations (scavenges/layout)")
console.log(`  normal document ${(await scavengesPerLayout(normal, 200)).toFixed(2)}`)
