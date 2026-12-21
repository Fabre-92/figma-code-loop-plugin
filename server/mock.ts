// Proponente SIMULADO: hace las sustituciones sin IA ni credencial, para probar el circuito plugin ↔ servicio.
import { CSS_FILE, ROLES_FILE } from './patch.ts'
import type { Proposer } from './translate.ts'

export const mockProposer: Proposer = async (changes, files) => {
  const edits = []
  let roles = files[ROLES_FILE]
  for (const c of changes) {
    if (c.kind === 'number') {
      const decl = new RegExp(`${c.cssVar}\\s*:\\s*[^;]*;`).exec(files[CSS_FILE])![0]
      edits.push({ file: CSS_FILE, old_text: decl, new_text: `${c.cssVar}: ${c.to};` })
    } else {
      const json = JSON.parse(roles) as Record<string, string>
      json[c.path.slice('roles.'.length)] = c.to
      roles = JSON.stringify(json, null, 2) + '\n'
    }
  }
  if (roles !== files[ROLES_FILE]) edits.push({ file: ROLES_FILE, old_text: files[ROLES_FILE], new_text: roles })
  return { summary: '(SIMULADO, sin IA) ' + changes.map((c) => `${c.path}: ${c.from ?? '—'} → ${c.to}`).join('; '), edits }
}
