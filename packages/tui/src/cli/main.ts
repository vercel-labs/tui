import { relative } from "node:path"
import { listExamples, type ExampleInfo } from "./examples.ts"
import { examplesDirectory } from "./files.ts"
import { scaffold } from "./init.ts"
import { runLauncher } from "./launcher.ts"
import { removeExamples, runExample } from "./run.ts"

const HELP = `tui is a library you import. The tui command runs its examples and scaffolds projects.

Usage:
  npx tui                     Choose an example to run.
  npx tui <example>           Run one example.
  npx tui init [directory]    Create a project.
  npx tui --help              Show this message.

Options for init:
  --example <name>            Start from one of the examples instead of the minimal app.

Examples:
  npx tui
  npx tui hello
  npx tui init my-app
  npx tui init my-app --example dashboard
`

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
  console.log(`Created ${written.join(", ")} in ${shown}\n`)
  console.log("Next steps:")
  if (shown !== ".") {
    console.log(`  cd ${shown}`)
  }
  console.log("  npm install")
  console.log("  npm run dev      # run on Node.js 24 or later")
  console.log("  npm run build    # build a native executable with scriptc")
}

/** Runs the command line: examples, the launcher, `init`, and help. @internal */
async function main(argv: readonly string[]) {
  try {
    if (argv.includes("-h") || argv.includes("--help")) {
      help()
      return
    }
    if (argv.length === 0) {
      const examples = allExamples()
      // A terminal that takes no escape sequences gets the list as text, as a pipe does.
      if (process.stdin.isTTY && process.stdout.isTTY && process.env.TERM !== "dumb") {
        await runLauncher(examples)
      } else {
        printExamples(examples)
      }
      return
    }
    const [command, ...rest] = argv
    if (command === "init") {
      await initCommand(rest)
      return
    }
    const examples = allExamples()
    const name = command.replace(/\.ts$/, "")
    if (!examples.some((example) => example.name === name)) {
      console.error(`tui: no example named "${command}"`)
      console.error("Run npx tui to list the examples.")
      process.exitCode = 1
      return
    }
    try {
      process.exitCode = await runExample(name)
    } finally {
      await removeExamples()
    }
  } catch (error) {
    console.error(`tui: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  }
}

export { main }
