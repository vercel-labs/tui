import { relative } from "node:path"
import { buildCommand } from "./build.ts"
import { checkCommand } from "./check.ts"
import { doctorCommand } from "./doctor.ts"
import { listExamples, type ExampleInfo } from "./examples.ts"
import { examplesDirectory, packageVersion } from "./files.ts"
import { scaffold } from "./init.ts"
import { runLauncher } from "./launcher.ts"
import { runNativeCommand } from "./run-native.ts"
import { removeExamples, runExample } from "./run.ts"
import { printable } from "./text.ts"

const HELP = `tui runs its examples, scaffolds projects, and builds apps.

Usage:
  npx tui                     Choose an example to run.
  npx tui <example>           Run one example.
  npx tui examples [name]     List the examples, or run one.
  npx tui init [directory]    Create a project.
  npx tui build [entry]       Build a native executable.
  npx tui run [entry]         Build and run it.
  npx tui check [entry]       Typecheck and check native compilation.
  npx tui doctor              Check the compiler, toolchain, and project.
  npx tui --help              Show this message.
  npx tui --version           Show the version.

Run npx tui <command> --help for a command's options.

tui dev and tui test arrive with the next compiler release.
`

const INIT_HELP = `Create a project with app.ts and package.json.

Usage:
  npx tui init [directory] [options]

Options:
  --example <name>   Start from one of the examples.
  -h, --help         Show this message.
`

const EXAMPLES_HELP = `List the examples, or run one.

Usage:
  npx tui examples            List the examples.
  npx tui examples <name>     Run one example.
`

const COMMANDS = ["init", "build", "run", "check", "doctor", "examples"]

/** @internal */
function help() {
  process.stdout.write(HELP)
}

/** @internal */
function allExamples() {
  const directory = examplesDirectory()
  if (!directory) {
    throw new Error("cannot find the examples")
  }
  return listExamples(directory)
}

/** @internal */
function printExamples(examples: readonly ExampleInfo[]) {
  const width = Math.max(...examples.map((example) => example.name.length))
  console.log("tui examples")
  let group = ""
  for (const example of examples) {
    if (example.group !== group) {
      group = example.group
      console.log(`\n${group}`)
    }
    console.log(`  ${example.name.padEnd(width)}  ${example.description}`)
  }
  console.log("\nRun one with: npx tui <name>")
  console.log("Start a project with: npx tui init [directory]")
}

/** @internal */
async function initCommand(args: readonly string[]) {
  if (args.includes("-h") || args.includes("--help")) {
    process.stdout.write(INIT_HELP)
    return 0
  }
  const positional: string[] = []
  let example: string | undefined
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]
    if (arg === "--example") {
      example = args[++index]
      if (!example) {
        throw new Error("--example takes a name")
      }
    } else if (arg.startsWith("--example=")) {
      example = arg.slice("--example=".length)
      if (!example) {
        throw new Error("--example takes a name")
      }
    } else if (arg.startsWith("-")) {
      throw new Error(`unknown option ${arg}`)
    } else {
      positional.push(arg)
    }
  }
  if (positional.length > 1) {
    throw new Error("takes one directory")
  }
  const directory = positional[0] ?? "."
  const written = await scaffold(directory, { example })
  const shown = relative(process.cwd(), directory) || "."
  console.log(`Created ${written.join(", ")} in ${printable(shown)}\n`)
  console.log("Next steps:")
  if (shown !== ".") {
    console.log(`  cd ${printable(shown)}`)
  }
  console.log("  npm install")
  console.log("  npm run dev      # run on Node.js 24 or later")
  console.log("  npm run build    # build a native executable")
  console.log("  npm run check    # typecheck and check native compilation")
  return 0
}

/** @internal */
async function runExampleCommand(name: string) {
  const examples = allExamples()
  const example = name.replace(/\.ts$/, "")
  if (!examples.some((candidate) => candidate.name === example)) {
    console.error(`tui: no example named "${printable(name)}"`)
    console.error("Run npx tui to list the examples.")
    return 1
  }
  try {
    return await runExample(example)
  } finally {
    await removeExamples()
  }
}

/** @internal */
async function examplesCommand(args: readonly string[]) {
  if (args.includes("-h") || args.includes("--help")) {
    process.stdout.write(EXAMPLES_HELP)
    return 0
  }
  if (args.length > 1) {
    throw new Error("takes one example name")
  }
  if (args[0]) {
    return await runExampleCommand(args[0])
  }
  printExamples(allExamples())
  return 0
}

/** The edit distance between two names. @internal */
function editDistance(a: string, b: string) {
  const previous = Array.from({ length: b.length + 1 }, (_, index) => index)
  for (let row = 1; row <= a.length; row++) {
    let diagonal = previous[0]
    previous[0] = row
    for (let column = 1; column <= b.length; column++) {
      const saved = previous[column]
      previous[column] = Math.min(
        previous[column] + 1,
        previous[column - 1] + 1,
        diagonal + (a[row - 1] === b[column - 1] ? 0 : 1),
      )
      diagonal = saved
    }
  }
  return previous[b.length]
}

/** @internal */
function suggestion(value: string) {
  let best: string | null = null
  let distance = 3
  for (const command of COMMANDS) {
    const next = editDistance(value, command)
    if (next < distance) {
      best = command
      distance = next
    }
  }
  return best
}

/** Runs the command line: examples, the launcher, and the project commands. @internal */
async function main(argv: readonly string[]) {
  try {
    const [command, ...rest] = argv
    if (command === undefined) {
      const examples = allExamples()
      // A terminal that takes no escape sequences gets the list as text, as a pipe does.
      if (process.stdin.isTTY && process.stdout.isTTY && process.env.TERM !== "dumb") {
        await runLauncher(examples)
      } else {
        printExamples(examples)
      }
      return
    }
    if (command === "-h" || command === "--help") {
      help()
      return
    }
    if (command === "-v" || command === "--version") {
      console.log(`tui ${packageVersion() || "unknown"}`)
      return
    }
    if (command === "init") {
      process.exitCode = await initCommand(rest)
      return
    }
    if (command === "build") {
      process.exitCode = await buildCommand(rest)
      return
    }
    if (command === "run") {
      process.exitCode = await runNativeCommand(rest)
      return
    }
    if (command === "check") {
      process.exitCode = await checkCommand(rest)
      return
    }
    if (command === "doctor") {
      process.exitCode = await doctorCommand(rest)
      return
    }
    if (command === "examples") {
      process.exitCode = await examplesCommand(rest)
      return
    }
    if (command === "dev" || command === "test") {
      console.error(
        `tui: "${printable(command)}" arrives with the next compiler release. Run "node app.ts" to run your app now.`,
      )
      process.exitCode = 1
      return
    }
    const examples = allExamples()
    const name = command.replace(/\.ts$/, "")
    if (examples.some((example) => example.name === name)) {
      process.exitCode = await runExampleCommand(command)
      return
    }
    const next = suggestion(command)
    if (next) {
      console.error(`tui: unknown command "${printable(command)}". Did you mean "${next}"?`)
    } else {
      console.error(`tui: unknown command or example "${printable(command)}".`)
      console.error('Run "npx tui --help" or "npx tui examples".')
    }
    process.exitCode = 1
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`tui: ${printable(message)}`)
    const exitCode = (error as { exitCode?: unknown }).exitCode
    process.exitCode = typeof exitCode === "number" ? exitCode : 1
  }
}

export { editDistance, main, suggestion }
