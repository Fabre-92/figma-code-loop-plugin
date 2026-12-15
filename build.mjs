// Build: code.ts -> dist/code.js (esbuild) y ui.html -> dist/ui.html (copia).
import { build, context } from 'esbuild'
import { mkdir, copyFile } from 'node:fs/promises'

const watch = process.argv.includes('--watch')
await mkdir('dist', { recursive: true })

const options = {
  entryPoints: ['src/code.ts'],
  outfile: 'dist/code.js',
  bundle: true,
  target: 'es2020', // el sandbox de Figma no entiende sintaxis más nueva
  logLevel: 'info',
}

const copyUi = () => copyFile('src/ui.html', 'dist/ui.html')

if (watch) {
  const ctx = await context(options)
  await ctx.watch()
  await copyUi()
  console.log('watching… (ui.html se copia solo al arrancar; reinicia si lo cambias)')
} else {
  await build(options)
  await copyUi()
}
