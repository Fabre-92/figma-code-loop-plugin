// Arranque: `npm run server` (Claude) o `npm run server:mock` (sin IA ni coste).
import { fileURLToPath } from 'node:url'
import { claudeProposer, explainClaudeError, MODEL } from './claude.ts'
import { createPatchServer } from './http.ts'
import { mockProposer } from './mock.ts'
import { createPr } from './pr.ts'

const PORT = 3000 // el de devAllowedDomains en manifest.json
const mock = process.argv.includes('--mock')
const repoDir = process.env.DS_REPO ?? fileURLToPath(new URL('../../design-system-source', import.meta.url))
const mode = mock ? 'simulado' : MODEL

// El cliente de Claude se crea en la primera petición: si falta la credencial, el error llega al plugin.
const propose = mock ? mockProposer : ((...args) => claudeProposer()(...args)) satisfies typeof mockProposer

createPatchServer({ repoDir, propose, explain: explainClaudeError, mode, openPr: createPr }).listen(PORT, '127.0.0.1', () => {
  console.log(`Servicio de parches en http://localhost:${PORT} · modo: ${mode}\nRepo de código: ${repoDir}\nCtrl+C para parar.`)
})
