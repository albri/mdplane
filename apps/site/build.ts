// Builds the site into dist/, which the Worker serves as static assets. Scripts, styles and fonts
// are bundled into dist/assets/ under content-hashed names, so they can be cached for good. Pages
// are filled in from src/pages: `{{> name}}` includes partials/name.html or something drawn here,
// and `{{file}}` becomes the hashed URL of that output, such as `{{main.css}}` or `{{landing.js}}`.
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { basename, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, type BuildOptions, type Metafile } from 'esbuild'
import {
  agentInstructions,
  entryLine,
  fileView,
  highlight,
  opening,
  reflow,
} from './src/agent-view.ts'
import { figures } from './src/figures.ts'
import { problemPage } from './src/problems.ts'
import { sampleSession } from './src/sample.ts'
import { TITLES } from '../worker/src/http.ts'

const root = new URL('.', import.meta.url)
const dist = new URL('dist/', root)
const pages = new URL('src/pages/', root)

// Each build writes to a folder of its own and swaps it in when it's done. The dev server rebuilds
// on every change, so builds overlap, and in one shared folder they delete each other's files.
const outDir = relative(fileURLToPath(root), mkdtempSync(fileURLToPath(new URL('.dist-', root))))
const out = new URL(`${outDir}/`, root)
process.on('exit', () => rmSync(out, { recursive: true, force: true }))

const common = {
  absWorkingDir: root.pathname,
  bundle: true,
  minify: true,
  sourcemap: 'linked',
  // The oldest browsers with everything the pages use, such as light-dark() and popovers.
  target: ['chrome123', 'edge123', 'firefox125', 'safari17.5'],
  outdir: `${outDir}/assets`,
  entryNames: '[name]-[hash]',
  chunkNames: 'chunk-[hash]',
  assetNames: '[name]-[hash]',
  legalComments: 'linked',
  metafile: true,
  logLevel: 'warning',
} satisfies BuildOptions

cpSync(new URL('public/', root), out, { recursive: true })

const [modules, classic] = await Promise.all([
  build({
    ...common,
    entryPoints: [
      'src/landing.ts',
      'src/demo.ts',
      'src/link.ts',
      'src/page.ts',
      'src/styles/main.css',
    ],
    format: 'esm',
    splitting: true,
    loader: { '.woff2': 'file' },
  }),
  // A classic script, run before the stylesheet applies so a chosen theme doesn't flash.
  build({ ...common, entryPoints: ['src/theme.ts'], format: 'iife' }),
  // Named without a hash, since the browser looks for a new version at the same URL, and at the
  // root, since a service worker can't reach above its own folder.
  build({
    ...common,
    entryPoints: ['sw/sw.ts'],
    format: 'iife',
    outdir: outDir,
    entryNames: '[name]',
  }),
])
const outputs: Metafile['outputs'] = { ...modules.metafile.outputs, ...classic.metafile.outputs }
const url = (file: string) => `/${relative(outDir, file)}`

// Entry points by their source name, and fonts by their file name.
const assets = new Map<string, string>()
for (const [file, output] of Object.entries(outputs)) {
  const source = output.entryPoint ?? (file.endsWith('.woff2') ? Object.keys(output.inputs)[0] : '')
  if (source) assets.set(basename(source).replace(/\.ts$/, '.js'), url(file))
}

// Chunks a module imports, so the page can fetch them alongside it instead of after it.
const preloads = (src: string) =>
  (outputs[`${outDir}${src}`]?.imports ?? [])
    .filter((i) => i.kind === 'import-statement' && !i.external)
    .map((i) => `<link rel="modulepreload" href="${url(i.path)}" />`)

const read = (path: string) => readFileSync(new URL(path, pages), 'utf8')

// What the landing page shows that never changes, so no script has to draw it.
const sample = await sampleSession()
// One entry of each kind, in the order they were posted. The sample has no step or stuck, so the page
// writes its own.
const ENTRIES = { task: 5, claim: 17, comment: 18, response: 20, cancel: 21 }
const [greeting, instructions] = opening(reflow(agentInstructions(sample)), 3)
const drawn = new Map([
  ...Object.entries(figures).map(([name, svg]) => [`figure-${name}`, svg] as const),
  ['agent-file', highlight(fileView(sample))],
  ['agent-greeting', highlight(greeting)],
  ['agent-instructions', highlight(instructions)],
  ...Object.entries(ENTRIES).map(
    ([type, seq]) => [`entry-${type}`, entryLine(sample, seq)] as const,
  ),
])

function include(html: string): string {
  return html.replace(/(^[ \t]*)?\{\{> ([\w-]+)\}\}/gm, (_, indent = '', name: string) =>
    (drawn.get(name) ?? include(read(`partials/${name}.html`)))
      .trimEnd()
      .replace(/^(?=.)/gm, indent),
  )
}

function fill(html: string): string {
  return html
    .replace(/\{\{([\w.-]+)\}\}/g, (_, name: string) => {
      const found = assets.get(name)
      if (!found) throw new Error(`No built file for {{${name}}}`)
      return found
    })
    .replace(
      /^([ \t]*)(<script type="module" src="([^"]+)"><\/script>)$/gm,
      (_, indent: string, tag: string, src: string) =>
        [tag, ...preloads(src)].map((line) => `${indent}${line}`).join('\n'),
    )
}

for (const page of readdirSync(pages).filter((name) => name.endsWith('.html'))) {
  writeFileSync(new URL(page, out), fill(include(read(page))))
}

cpSync(new URL('../../packages/contract/openapi.yaml', root), new URL('openapi.yaml', out))

// A file for each error code, at the path in its problem's `type`.
mkdirSync(new URL('problems/', out))
for (const [code, title] of Object.entries(TITLES)) {
  writeFileSync(new URL(`problems/${code}`, out), problemPage(code, title))
}

// The fonts' licences travel with them.
mkdirSync(new URL('licenses/', out))
for (const [font, pkg] of [
  ['schibsted-grotesk', '@fontsource-variable/schibsted-grotesk'],
  ['fragment-mono', '@fontsource/fragment-mono'],
]) {
  cpSync(new URL(`node_modules/${pkg}/LICENSE`, root), new URL(`licenses/${font}.txt`, out))
}

// The last build to finish wins. Renames are atomic where deletes aren't, so the old build moves
// aside under this build's own name and is deleted from there. If another build lands in between,
// that one moves aside too.
const isCode = (error: unknown, ...codes: string[]) =>
  error instanceof Error && 'code' in error && codes.includes(String(error.code))
const target = fileURLToPath(dist).replace(/\/$/, '')
const retired: string[] = []
for (;;) {
  const aside = `${fileURLToPath(out).replace(/\/$/, '')}-old-${retired.length}`
  try {
    renameSync(target, aside)
    retired.push(aside)
  } catch (error) {
    if (!isCode(error, 'ENOENT')) throw error
  }
  try {
    renameSync(out, target)
    break
  } catch (error) {
    if (!isCode(error, 'ENOTEMPTY', 'EEXIST')) throw error
  }
}
for (const path of retired) rmSync(path, { recursive: true, force: true })
