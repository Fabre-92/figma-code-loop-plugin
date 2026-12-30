// Start: `npm run server` (Claude) or `npm run server:mock` (no AI, no cost).
import { fileURLToPath } from 'node:url'
import { claudeProposer, explainClaudeError, MODEL } from './claude.ts'
import { createPatchServer } from './http.ts'
import { mockProposer } from './mock.ts'
import { createPr } from './pr.ts'

const PORT = 3000 // the one in devAllowedDomains in manifest.json
const mock = process.argv.includes('--mock')
const repoDir = process.env.DS_REPO ?? fileURLToPath(new URL('../../design-system-source', import.meta.url))
const mode = mock ? 'simulado' : MODEL

// The Claude client is created on the first request: if the credential is missing, the error reaches the plugin.
const propose = mock ? mockProposer : ((...args) => claudeProposer()(...args)) satisfies typeof mockProposer

createPatchServer({ repoDir, propose, explain: explainClaudeError, mode, openPr: createPr }).listen(PORT, '127.0.0.1', () => {
  console.log(`Patch service at http://localhost:${PORT} · mode: ${mode}\nCode repo: ${repoDir}\nCtrl+C to stop.`)
})
