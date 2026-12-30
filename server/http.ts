// Servidor HTTP local. /patch solo LEE el repo y propone; /pr abre el Pull Request de una propuesta guardada.
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { EDITABLE_FILES, type Files } from './patch.ts'
import type { PrResult, Proposed } from './pr.ts'
import { translate, type Proposer } from './translate.ts'

export interface ServerOptions {
  repoDir: string; propose: Proposer; explain: (e: unknown) => string; mode: string
  openPr: (repoDir: string, proposed: Proposed) => Promise<PrResult>
}

const MAX_BODY = 20_000

export function createPatchServer({ repoDir, propose, explain, mode, openPr }: ServerOptions) {
  const proposals = new Map<string, Proposed>()
  let busy = false
  return createServer(async (req, res) => {
    const reply = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json', 'access-control-allow-origin': 'null' })
      res.end(JSON.stringify(body))
    }
    // Solo el plugin (su iframe manda Origin "null") o la línea de comandos (sin Origin): una web abierta
    // en el navegador no puede usar tu credencial. El Host se comprueba contra DNS rebinding.
    const origin = req.headers.origin
    if ((origin !== undefined && origin !== 'null') || !/^(localhost|127\.0\.0\.1):\d+$/.test(req.headers.host ?? '')) return reply(403, { error: 'Origen no permitido' })
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'access-control-allow-origin': 'null', 'access-control-allow-methods': 'GET, POST',
        'access-control-allow-headers': 'content-type', 'access-control-allow-private-network': 'true',
      })
      return res.end()
    }
    if (req.method === 'GET' && req.url === '/health') return reply(200, { ok: true, mode })
    if (req.method !== 'POST' || (req.url !== '/patch' && req.url !== '/pr')) return reply(404, { error: 'No existe' })
    if (!req.headers['content-type']?.startsWith('application/json')) return reply(415, { error: 'Se esperaba JSON' })
    try {
      let raw = ''
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > MAX_BODY) return reply(413, { error: 'Petición demasiado grande' })
      }
      const body = JSON.parse(raw) as { changes?: unknown; id?: unknown }
      if (req.url === '/pr') {
        const proposed = typeof body.id === 'string' ? proposals.get(body.id) : undefined
        if (!proposed) return reply(422, { error: 'Esa propuesta ya no existe: pulsa «Preparar cambios en el código» otra vez' })
        if (busy) return reply(409, { error: 'Ya se está creando un PR' })
        busy = true
        try {
          const result = await openPr(repoDir, proposed)
          proposals.delete(body.id as string)
          return reply(200, result)
        } catch (e) {
          return reply(422, { error: e instanceof Error ? e.message : String(e) })
        } finally {
          busy = false
        }
      }
      const files: Files = {}
      for (const f of EDITABLE_FILES) files[f] = await readFile(join(repoDir, f), 'utf8')
      const tokens = JSON.parse(await readFile(join(repoDir, 'tokens/tokens.json'), 'utf8')) as { color: Record<string, unknown> }
      const result = await translate(body.changes, files, Object.keys(tokens.color), propose)
      const id = randomUUID()
      const after: Files = { ...files }
      for (const f of result.files) after[f.file] = f.after
      proposals.set(id, { changes: result.changes, summary: result.summary, before: files, after, mode })
      if (proposals.size > 20) proposals.delete(proposals.keys().next().value!)
      reply(200, { id, mode, summary: result.summary, files: result.files })
    } catch (e) {
      reply(422, { error: explain(e) })
    }
  })
}
