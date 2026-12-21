// Servidor HTTP local. Solo LEE el repo y devuelve el parche propuesto: no escribe nada.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { EDITABLE_FILES, type Files } from './patch.ts'
import { translate, type Proposer } from './translate.ts'

export interface ServerOptions { repoDir: string; propose: Proposer; explain: (e: unknown) => string; mode: string }

const MAX_BODY = 20_000

export function createPatchServer({ repoDir, propose, explain, mode }: ServerOptions) {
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
    if (req.method !== 'POST' || req.url !== '/patch') return reply(404, { error: 'No existe' })
    if (!req.headers['content-type']?.startsWith('application/json')) return reply(415, { error: 'Se esperaba JSON' })
    try {
      let raw = ''
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > MAX_BODY) return reply(413, { error: 'Petición demasiado grande' })
      }
      const body = JSON.parse(raw) as { changes?: unknown }
      const files: Files = {}
      for (const f of EDITABLE_FILES) files[f] = await readFile(join(repoDir, f), 'utf8')
      const tokens = JSON.parse(await readFile(join(repoDir, 'tokens/tokens.json'), 'utf8')) as { color: Record<string, unknown> }
      reply(200, { mode, ...(await translate(body.changes, files, Object.keys(tokens.color), propose)) })
    } catch (e) {
      reply(422, { error: explain(e) })
    }
  })
}
