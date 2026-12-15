// Build:
//   src/code.ts -> dist/code.js    (esbuild; es2020 porque el sandbox de Figma no entiende más)
//   src/ui.ts + src/ui.html -> dist/ui.html   (el JS de la UI se empaqueta e inserta en la plantilla)
import { build, context } from 'esbuild'
import { mkdir, readFile, writeFile } from 'node:fs/promises'

const watch = process.argv.includes('--watch')
await mkdir('dist', { recursive: true })

const codeOptions = { entryPoints: ['src/code.ts'], outfile: 'dist/code.js', bundle: true, target: 'es2020', logLevel: 'info' }

// La UI se compila en memoria y un plugin la inserta en la plantilla HTML.
const inlineUi = {
  name: 'inline-ui',
  setup(b) {
    b.onEnd(async (result) => {
      if (result.errors.length) return
      const js = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script') // no cerrar el <script> por accidente
      const html = (await readFile('src/ui.html', 'utf8')).replace('<!-- UI_SCRIPT -->', () => `<script>\n${js}</script>`)
      await writeFile('dist/ui.html', html)
    })
  },
}
const uiOptions = { entryPoints: ['src/ui.ts'], bundle: true, write: false, format: 'iife', target: 'es2020', outdir: 'dist', plugins: [inlineUi], logLevel: 'info' }

if (watch) {
  await (await context(codeOptions)).watch()
  await (await context(uiOptions)).watch()
  console.log('watching… (los cambios en src/ui.html se aplican al reiniciar)')
} else {
  await build(codeOptions)
  await build(uiOptions)
}
