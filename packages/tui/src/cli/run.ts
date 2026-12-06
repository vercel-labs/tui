import { spawn } from "node:child_process"
import { existsSync, rmSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, relative } from "node:path"
import { exampleFile } from "./examples.ts"
import { copyExamples, examplesDirectory } from "./files.ts"

// The copy of the examples this process runs them from, made once.
let copy: Promise<string> | null = null
let copied = ""

function removeNow() {
  if (copied) {
    rmSync(copied, { recursive: true, force: true })
    copied = ""
  }
}

/**
 * The examples, copied outside the package so Node.js can run their TypeScript, with their
 * library imports pointed at the running package. The copy is made once and removed by
 * `removeExamples`, or as the process exits.
 * @internal
 */
function prepareExamples() {
  if (!copy) {
    const examples = examplesDirectory()
    if (!examples) {
      return Promise.reject(new Error("cannot find the examples"))
    }
    copy = (async () => {
      const directory = await mkdtemp(join(tmpdir(), "tui-example-"))
      copied = directory
      process.once("exit", removeNow)
      await copyExamples(examples, directory)
      return directory
    })()
  }
  return copy
}

/** Removes the copy `prepareExamples` made. @internal */
async function removeExamples() {
  const made = copy
  copy = null
  if (!made) {
    return
  }
  try {
    await rm(await made, { recursive: true, force: true })
  } catch {
    removeNow()
  }
  copied = ""
  process.off("exit", removeNow)
}

/** The file an example runs from, in the copy. @internal */
async function preparedExample(name: string) {
  const examples = examplesDirectory()
  if (!examples) {
    throw new Error("cannot find the examples")
  }
  const file = exampleFile(examples, name)
  if (!file || !existsSync(file)) {
    throw new Error(`no example named "${name}"`)
  }
  return join(await prepareExamples(), relative(examples, file))
}

/**
 * Runs one example in a child process, in the terminal it is called from, and resolves with its
 * exit code.
 * @internal
 */
async function runExample(name: string) {
  const file = await preparedExample(name)
  const child = spawn(process.execPath, [file], { stdio: "inherit" })
  return await new Promise<number>((resolve, reject) => {
    child.on("error", reject)
    child.on("exit", (code, signal) => resolve(code ?? (signal ? 1 : 0)))
  })
}

export { preparedExample, prepareExamples, removeExamples, runExample }
