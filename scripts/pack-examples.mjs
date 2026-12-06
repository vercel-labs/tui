// Copies the repository's examples into packages/tui/examples, which the published package ships
// so `npx tui` works offline. The package's CLI rewrites their library imports when it runs them.

import { cp, rm } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const from = join(root, "examples")
const to = join(root, "packages", "tui", "examples")

await rm(to, { recursive: true, force: true })
await cp(from, to, { recursive: true })
console.log("copied examples to packages/tui/examples")
