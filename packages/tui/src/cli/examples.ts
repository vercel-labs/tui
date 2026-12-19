import { readdirSync } from "node:fs"
import { join } from "node:path"

/** The groups the launcher lists examples in, in order. One with no group here goes last. @internal */
const GROUPS = [
  "Graphics",
  "Dashboards",
  "Apps",
  "Components",
  "Prompts",
  "Input",
  "Agents",
  "Games",
  "More",
]

/**
 * What's known about each example in the repository's `examples` directory, keyed by its file
 * name without `.ts`: its group, a few words for a narrow list, and one line about it. Most
 * examples draw a header on their first row, which the launcher's pane leaves out; an entry that
 * ends in a number says how many rows its header takes instead, and 0 says its first row is
 * content. A file with no entry here is still listed.
 * @internal
 */
const catalog: Record<
  string,
  readonly [group: string, brief: string, line: string, header?: number]
> = {
  earth: [
    "Graphics",
    "A lit Earth with clouds",
    "A lit Earth with clouds, city lights, and requests between cities.",
  ],
  fireworks: [
    "Graphics",
    "Fireworks over a bay",
    "Fireworks over a bay at night, with a skyline and its reflection in the water.",
    0,
  ],
  fluid: [
    "Graphics",
    "Ink in a fluid, stirred",
    "A fluid simulation that carries colored ink, stirred by the pointer.",
  ],
  globe: [
    "Graphics",
    "A globe in braille dots",
    "A globe in braille dots, with requests arcing between cities.",
  ],
  image: ["Graphics", "A Mandelbrot image", "A Mandelbrot image from a pixel buffer.", 0],
  ink: ["Graphics", "Ink flowing over paper", "A fluid simulation that carries ink over paper.", 0],
  koi: [
    "Graphics",
    "A pond of koi to feed",
    "A pond seen from above. Click to drop food and the fish swim to it.",
    0,
  ],
  radar: [
    "Graphics",
    "A weather radar",
    "A weather radar with a storm, a sweeping beam, lightning, and wind barbs.",
    0,
  ],
  shader: [
    "Graphics",
    "Ray marching and plasma",
    "A ray marched torus, a tunnel, and a plasma, at a frame rate.",
    0,
  ],
  dashboard: [
    "Dashboards",
    "A live dashboard",
    "A live dashboard, every pixel drawn again each frame.",
  ],
  graph: ["Dashboards", "Packages on springs", "A monorepo's packages as a graph on springs.", 0],
  regions: [
    "Dashboards",
    "A deploy across a globe",
    "A deployment reaching six regions as arcs over a lit globe, with each region's latency.",
    0,
  ],
  ridgeline: [
    "Dashboards",
    "Ridges of latency",
    "Latency histograms as ridges of braille dots that move back as new ones arrive.",
  ],
  rollout: [
    "Dashboards",
    "A rolling deploy in blocks",
    "A rolling deploy across nine nodes, drawn as blocks seen from above.",
    0,
  ],
  trace: [
    "Dashboards",
    "A trace on a timeline",
    "A request's trace as spans on a timeline. The wheel zooms, a drag pans, and hovering names a span.",
  ],
  chat: [
    "Apps",
    "A growing textarea and log",
    "A textarea that grows with its text, and a Markdown transcript that follows the newest lines.",
    0,
  ],
  desktop: [
    "Apps",
    "Windows you can drag",
    "Four overlapping windows, dragged by their title bars.",
    0,
  ],
  disk: [
    "Apps",
    "Where the space went",
    "The current directory as a tree with sizes beside a treemap. Both follow the same selection.",
  ],
  finder: [
    "Apps",
    "A palette over 12,480 files",
    "A palette over 12,480 files and commands, searched on every key.",
    3,
  ],
  hello: [
    "Apps",
    "The smallest chat",
    "A chat with an input at the bottom and a log that stays at its newest line.",
    0,
  ],
  logs: [
    "Apps",
    "A filtered request log",
    "A live request log in columns, filtered as you type.",
    2,
  ],
  million: [
    "Apps",
    "A million lines, filtered",
    "A million-line log that adds lines and filters while you type.",
    0,
  ],
  table: [
    "Apps",
    "A table with a copied value",
    "A table of runs, with a row picked and a value copied to the clipboard.",
    0,
  ],
  components: [
    "Components",
    "Five components, one screen",
    "A Listbox, Tabs, an Input, a Table, and a Dialog on one screen.",
    0,
  ],
  glide: [
    "Components",
    "Springs and transitions",
    "Springs and transitions: a gliding highlight, a sliding panel, counting numbers, and moving rows.",
  ],
  layout: [
    "Components",
    "Split, inset, and center",
    "Every rect on the screen from split, inset, and center, sized as it flows each frame.",
    0,
  ],
  markdown: [
    "Components",
    "Markdown as it streams",
    "A message that streams in as Markdown: a heading, lists, a code block, and a table.",
  ],
  motion: [
    "Components",
    "Canvas, chart, and meter",
    "Balls on a canvas, a chart, a meter, a sparkline, and movement while keys are held.",
    0,
  ],
  picker: [
    "Components",
    "Input, list, tabs, dialog",
    "An input that filters a list, tabs, a scroll log, a dialog that adds an item, and an agent server.",
    0,
  ],
  rendering: [
    "Components",
    "Each changed cell, lit",
    "The whole screen drawn again every frame, with each changed cell lit and counted.",
    0,
  ],
  deploy: [
    "Prompts",
    "An inline deploy command",
    "An inline command: a list, checkboxes, an input, then steps with their timings.",
    0,
  ],
  prompt: [
    "Prompts",
    "Prompts and their answers",
    "Text, select, confirm, and spinner prompts, then their answers.",
    0,
  ],
  prompts: [
    "Prompts",
    "Prompts, spinners, progress",
    "Text, select, and confirm prompts, then spinners and progress bars, below the cursor.",
    0,
  ],
  events: [
    "Input",
    "Keys, pastes, and the mouse",
    "Every key with its modifiers, pastes, clicks, and the wheel.",
  ],
  keys: [
    "Input",
    "The terminal without runApp",
    "The terminal and cells without runApp: a box, a line being typed, and every key that arrives.",
    0,
  ],
  selection: [
    "Input",
    "Select and copy text",
    "Select text in a field or a conversation. Press F2 to turn selection on or off in each one.",
    0,
  ],
  unicode: [
    "Input",
    "Wide and joined characters",
    "Wide characters, emoji sequences, flags, keycaps, and combining marks, one cluster to a cell.",
  ],
  agent: [
    "Agents",
    "An app driven through MCP",
    "A list app that agents can read and act on through MCP.",
    0,
  ],
  "agent-chat": [
    "Agents",
    "A coding agent's chat",
    "A coding agent's chat: tools that run, and an answer that streams in as Markdown.",
  ],
  assistant: [
    "Agents",
    "A streamed Markdown answer",
    "A chat that asks a question and streams a Markdown answer.",
    2,
  ],
  driven: [
    "Agents",
    "An agent using a picker",
    "A file picker, and an agent using it through snapshot and act.",
    0,
  ],
  ember: [
    "Games",
    "A cave shooter in pixel art",
    "A cave shooter in pixel art: sprites, a tilemap, a camera, collision, and a fixed step.",
  ],
  maze: [
    "Games",
    "A raycast hall of light",
    "A first-person walk through a hall of light, raycast and shaded per pixel.",
    0,
  ],
  runner: [
    "Games",
    "A run down a server aisle",
    "A run down a server aisle, steered with Left and Right.",
    0,
  ],
  shooter: [
    "Games",
    "A first-person shooter",
    "A first-person shooter, raycast per pixel. Walk with W, turn with A and D, fire with Space.",
    0,
  ],
  twenty48: [
    "Games",
    "A sliding tile puzzle",
    "2048: slide the tiles, merge equal numbers, and make a 2048 tile.",
    0,
  ],
}

/** An example, as the launcher and `init` list it. @internal */
interface ExampleInfo {
  /** The file's name without `.ts`, and what `npx tui <name>` takes. */
  name: string
  /** The name in a list: `hello` is `Hello`, `agent-chat` is `Agent chat`. */
  title: string
  /** One line about what it shows. */
  description: string
  /** A few words about it, for a narrow list. */
  brief: string
  /** The group the launcher lists it in. */
  group: string
  /** The rows its header takes at the top of its screen, which the launcher's pane leaves out. */
  header: number
  /** Its file. */
  file: string
}

/** @internal */
function titleOf(name: string) {
  const words = name.replace(/-/g, " ")
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** @internal */
function describe(name: string, directory: string = ""): ExampleInfo {
  const known = catalog[name]
  return {
    name,
    title: titleOf(name),
    description: known?.[2] ?? "",
    brief: known?.[1] ?? "",
    group: known?.[0] ?? "More",
    header: known?.[3] ?? 1,
    file: directory ? join(directory, `${name}.ts`) : "",
  }
}

/** The examples in a directory, group by group and in name order within each. @internal */
function listExamples(directory: string) {
  const entries = readdirSync(directory, { withFileTypes: true })
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".ts"))
    .map((entry) => describe(entry.name.slice(0, -3), directory))
    .toSorted(
      (a, b) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group) || a.name.localeCompare(b.name),
    )
}

/** The example's file in a directory, or null when the name isn't one of its files. @internal */
function exampleFile(directory: string, name: string) {
  const trimmed = name.endsWith(".ts") ? name.slice(0, -3) : name
  return /^[a-z0-9][a-z0-9-]*$/i.test(trimmed) ? join(directory, `${trimmed}.ts`) : null
}

export { describe, exampleFile, type ExampleInfo, GROUPS, listExamples, titleOf }
