// Aplica y VERIFICA el parche que propone la IA. Módulo puro. La IA propone; aquí se decide si vale.
// Regla: el resultado tiene que contener exactamente los cambios pedidos y ninguno más.

export const CSS_FILE = 'src/tokens.css'
export const ROLES_FILE = 'tokens/roles.json'
export const EDITABLE_FILES = [CSS_FILE, ROLES_FILE] as const

export type Change =
  | { kind: 'number'; path: string; file: typeof CSS_FILE; cssVar: string; from: number; to: number }
  | { kind: 'role-family'; path: string; file: typeof ROLES_FILE; from: string; to: string }
  | { kind: 'role-added'; path: string; file: typeof ROLES_FILE; from: null; to: string }

export interface Edit { file: string; old_text: string; new_text: string }
export type Files = Record<string, string>

const ROLE_RE = /^roles\.([a-z][a-z0-9-]{0,29})$/
const VAR_RE = /^--ds-[a-z0-9-]+$/

const roleOf = (c: Change) => ROLE_RE.exec(c.path)![1]
const declRe = (cssVar: string) => new RegExp(`(?<![\\w-])(${cssVar}\\s*:\\s*)([^;]*)(;)`, 'g')

function declValue(css: string, cssVar: string): string {
  const all = [...css.matchAll(declRe(cssVar))]
  if (all.length !== 1) throw new Error(`${cssVar} aparece ${all.length} veces en ${CSS_FILE} (esperaba 1)`)
  return all[0][2].trim()
}

/** Valida la petición contra el estado ACTUAL del repo: forma, familias existentes y que `from` no esté desfasado. */
export function checkChanges(input: unknown, files: Files, families: readonly string[]): Change[] {
  if (!Array.isArray(input) || input.length === 0) throw new Error('No hay cambios que aplicar')
  if (input.length > 20) throw new Error('Demasiados cambios en una sola petición (máximo 20)')
  const roles = JSON.parse(files[ROLES_FILE]) as Record<string, string>
  const seen = new Set<string>()
  return input.map((raw) => {
    const c = raw as Record<string, unknown>
    const path = c?.path
    if (typeof path !== 'string' || seen.has(path)) throw new Error('Cambio sin ruta o repetido')
    seen.add(path)
    if (c.kind === 'number') {
      if (typeof c.cssVar !== 'string' || !VAR_RE.test(c.cssVar) || !/^[a-z][a-zA-Z.-]*$/.test(path)) throw new Error(`Cambio numérico no válido: ${path}`)
      if (typeof c.to !== 'number' || !Number.isFinite(c.to) || typeof c.from !== 'number') throw new Error(`${path}: valor no numérico`)
      const now = Number(declValue(files[CSS_FILE], c.cssVar))
      if (now !== c.from) throw new Error(`${path}: el repo local tiene ${now}, no ${c.from}. Actualiza el repo (git pull) y vuelve a comparar`)
      return { kind: 'number', path, file: CSS_FILE, cssVar: c.cssVar, from: c.from, to: c.to }
    }
    if (c.kind === 'role-family' || c.kind === 'role-added') {
      if (!ROLE_RE.test(path)) throw new Error(`Nombre de rol no válido: ${path}`)
      if (typeof c.to !== 'string' || !families.includes(c.to)) throw new Error(`${path}: «${String(c.to)}» no es una familia de color conocida`)
      const role = ROLE_RE.exec(path)![1]
      const now = Object.hasOwn(roles, role) ? roles[role] : null
      const from = c.kind === 'role-added' ? null : c.from
      if (now !== from) throw new Error(`${path}: el repo local tiene ${now ?? 'ningún valor'}. Actualiza el repo (git pull) y vuelve a comparar`)
      return { kind: c.kind, path, file: ROLES_FILE, from, to: c.to } as Change
    }
    throw new Error(`Tipo de cambio desconocido en ${path}`)
  })
}

export function applyEdits(files: Files, edits: readonly Edit[]): Files {
  const out: Files = { ...files }
  for (const e of edits) {
    if (!(EDITABLE_FILES as readonly string[]).includes(e.file)) throw new Error(`El parche toca un archivo no permitido: ${e.file}`)
    const parts = e.old_text ? out[e.file].split(e.old_text) : []
    if (parts.length !== 2) throw new Error(`El texto a sustituir en ${e.file} no aparece exactamente una vez`)
    out[e.file] = parts.join(e.new_text)
  }
  return out
}

const canonical = (o: Record<string, unknown>) => JSON.stringify(Object.keys(o).sort().map((k) => [k, o[k]]))

export function verifyPatch(before: Files, after: Files, changes: readonly Change[]): void {
  // CSS: cada variable pedida vale lo pedido, y tapando esos valores el archivo es idéntico.
  let a = before[CSS_FILE]
  let b = after[CSS_FILE]
  for (const c of changes) {
    if (c.kind !== 'number') continue
    if (declValue(b, c.cssVar) !== String(c.to)) throw new Error(`El parche no deja ${c.cssVar} en ${c.to}`)
    a = a.replace(declRe(c.cssVar), '$1§$3')
    b = b.replace(declRe(c.cssVar), '$1§$3')
  }
  if (a !== b) throw new Error(`El parche cambia algo más en ${CSS_FILE}`)

  // Roles: el JSON resultante es el anterior con exactamente los cambios pedidos.
  const expected = JSON.parse(before[ROLES_FILE]) as Record<string, string>
  let roleChanges = 0
  for (const c of changes) if (c.kind !== 'number') { expected[roleOf(c)] = c.to; roleChanges++ }
  if (roleChanges === 0 && after[ROLES_FILE] !== before[ROLES_FILE]) throw new Error(`El parche toca ${ROLES_FILE} sin que se haya pedido`)
  let got: Record<string, unknown>
  try { got = JSON.parse(after[ROLES_FILE]) } catch { throw new Error(`El parche deja ${ROLES_FILE} con JSON no válido`) }
  // Una clave repetida no se ve al leer el JSON (gana la última): se cuentan las claves del texto.
  const written = after[ROLES_FILE].match(/"(?:[^"\\]|\\.)*"\s*:/g)?.length ?? 0
  if (written !== Object.keys(got).length) throw new Error(`El parche deja claves repetidas en ${ROLES_FILE}`)
  if (canonical(got) !== canonical(expected)) throw new Error(`El parche no deja ${ROLES_FILE} exactamente con los cambios pedidos`)
}

/** Vista de las líneas que cambian (para revisarlas en el plugin). */
export function lineDiff(before: string, after: string): string {
  const a = before.split('\n')
  const b = after.split('\n')
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let end = 0
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  return [...a.slice(start, a.length - end).map((l) => '- ' + l), ...b.slice(start, b.length - end).map((l) => '+ ' + l)].join('\n')
}
