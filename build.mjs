// Build:
//   src/code.ts -> dist/code.js    (esbuild; es2020 because the Figma sandbox understands nothing newer)
//   src/ui.ts + src/ui.html -> dist/ui.html   (the UI JS is bundled and inserted into the template)
import { build, context } from 'esbuild'
import { mkdir, readFile, writeFile } from 'node:fs/promises'

const watch = process.argv.includes('--watch')
await mkdir('dist', { recursive: true })

const codeOptions = { entryPoints: ['src/code.ts'], outfile: 'dist/code.js', bundle: true, target: 'es2020', logLevel: 'info' }

// The UI is compiled in memory and a plugin inserts it into the HTML template.
const inlineUi = {
  name: 'inline-ui',
  setup(b) {
    b.onEnd(async (result) => {
      if (result.errors.length) return
      const js = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script') // don't close the <script> by accident
      const html = (await readFile('src/ui.html', 'utf8')).replace('<!-- UI_SCRIPT -->', () => `<script>\n${js}</script>`)
      await writeFile('dist/ui.html', html)
    })
  },
}
const uiOptions = { entryPoints: ['src/ui.ts'], bundle: true, write: false, format: 'iife', target: 'es2020', outdir: 'dist', plugins: [inlineUi], logLevel: 'info' }

if (watch) {
  await (await context(codeOptions)).watch()
  await (await context(uiOptions)).watch()
  console.log('watching… (changes to src/ui.html apply on restart)')
} else {
  await build(codeOptions)
  await build(uiOptions)
}
