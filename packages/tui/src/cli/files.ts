import { existsSync, readFileSync } from "node:fs"
import { cp, readFile, readdir, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

// The CLI runs from `src/cli` in a checkout, and from `dist/cli` in the published package. The
// library entries and the examples move with it.
const source = import.meta.url.endsWith(".ts")
const packageRoot = fileURLToPath(new URL("../../", import.meta.url))

/** The library entries the examples import, as file URLs. @internal */
const entries = {
  tui: new URL(source ? "../index.ts" : "../index.js", import.meta.url).href,
  agent: new URL(source ? "../agent/index.ts" : "../agent/index.js", import.meta.url).href,
  prompt: new URL(source ? "../prompt/prompt.ts" : "../prompt/prompt.js", import.meta.url).href,
}

/** The package's version, or "" when its manifest can't be read. @internal */
function packageVersion() {
  try {
    const manifest = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8")) as {
      version?: string
    }
    return manifest.version ?? ""
  } catch {
    return ""
  }
}

/**
 * The examples directory: shipped with the package, or the repository's when running from a
 * checkout. Null when neither has one.
 * @internal
 */
function examplesDirectory() {
  const shipped = join(packageRoot, "examples")
  if (existsSync(join(shipped, "hello.ts"))) {
    return shipped
  }
  const repository = resolve(packageRoot, "..", "..", "examples")
  return existsSync(join(repository, "hello.ts")) ? repository : null
}

const MAIN = /(["'])(?:\.\.\/)+packages\/tui\/src\/index\.ts\1/g
const AGENT = /(["'])(?:\.\.\/)+packages\/tui\/src\/agent\/(?:agent|index)\.ts\1/g
const PROMPT = /(["'])(?:\.\.\/)+packages\/tui\/src\/prompt\/prompt\.ts\1/g
const PACKAGE_MAIN = /(\bfrom\s*)(["'])tui\2/g
const PACKAGE_AGENT = /(\bfrom\s*)(["'])tui\/agent\2/g
const PACKAGE_PROMPT = /(\bfrom\s*)(["'])tui\/prompt\2/g

/** Imports the examples' library paths replace with the package's entries, as file URLs. @internal */
function toEntryImports(text: string) {
  return text
    .replace(MAIN, (_match, quote: string) => `${quote}${entries.tui}${quote}`)
    .replace(AGENT, (_match, quote: string) => `${quote}${entries.agent}${quote}`)
    .replace(PROMPT, (_match, quote: string) => `${quote}${entries.prompt}${quote}`)
    .replace(
      PACKAGE_AGENT,
      (_match, from: string, quote: string) => `${from}${quote}${entries.agent}${quote}`,
    )
    .replace(
      PACKAGE_PROMPT,
      (_match, from: string, quote: string) => `${from}${quote}${entries.prompt}${quote}`,
    )
    .replace(
      PACKAGE_MAIN,
      (_match, from: string, quote: string) => `${from}${quote}${entries.tui}${quote}`,
    )
}

/** The examples' library imports, as the package's own entries: `"tui"`, `"tui/agent"`, `"tui/prompt"`. @internal */
function toPackageImports(text: string) {
  return text.replace(MAIN, '"tui"').replace(AGENT, '"tui/agent"').replace(PROMPT, '"tui/prompt"')
}

async function typescriptFiles(directory: string) {
  const files = await readdir(directory, { recursive: true, withFileTypes: true })
  return files
    .filter((entry) => entry.isFile() && entry.name.endsWith(".ts"))
    .map((entry) => join(entry.parentPath ?? directory, entry.name))
}

/** Copies the examples and points every library import at the running package's entries. @internal */
async function copyExamples(from: string, to: string) {
  await cp(from, to, { recursive: true })
  await Promise.all(
    (await typescriptFiles(to)).map(async (path) => {
      const text = await readFile(path, "utf8")
      const rewritten = toEntryImports(text)
      if (rewritten !== text) {
        await writeFile(path, rewritten)
      }
    }),
  )
}

export {
  copyExamples,
  examplesDirectory,
  packageVersion,
  toEntryImports,
  toPackageImports,
  typescriptFiles,
}
