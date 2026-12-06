#!/usr/bin/env node
import { existsSync } from "node:fs"
import { fileURLToPath, pathToFileURL } from "node:url"

// The published package runs the compiled CLI; a checkout runs the TypeScript sources, which
// Node.js strips as it loads them.
const dist = fileURLToPath(new URL("../dist/cli/main.js", import.meta.url))
const source = fileURLToPath(new URL("../src/cli/main.ts", import.meta.url))
const { main } = await import(pathToFileURL(existsSync(dist) ? dist : source).href)

await main(process.argv.slice(2))
