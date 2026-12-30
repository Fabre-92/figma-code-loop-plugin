// Applies and VERIFIES the patch the AI proposes. Pure module. The AI proposes; this decides whether it is valid.
// Rule: the result must contain exactly the requested changes and nothing else.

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

/** Validates the request against the CURRENT state of the repo: shape, existing families and a `from` that is not stale. */
export function checkChanges(input: unknown, files: Files, families: readonly string[]): Change[] {
  if (!Array.isArray(input) || input.length === 0) throw new Error('There are no changes to apply')
  if (input.length > 20) throw new Error('Too many changes in a single request (maximum 20)')
  const roles = JSON.parse(files[ROLES_FILE]) as Record<string, string>
  const seen = new Set<string>()
  return input.map((raw) => {
    const c = raw as Record<string, unknown>
    const path = c?.path
    if (typeof path !== 'string' || seen.has(path)) throw new Error('Change with no path, or repeated')
    seen.add(path)
    if (c.kind === 'number') {
      if (typeof c.cssVar !== 'string' || !VAR_RE.test(c.cssVar) || !/^[a-z][a-zA-Z.-]*$/.test(path)) throw new Error(`Invalid numeric change: ${path}`)
      if (typeof c.to !== 'number' || !Number.isFinite(c.to) || typeof c.from !== 'number') throw new Error(`${path}: value is not a number`)
      const now = Number(declValue(files[CSS_FILE], c.cssVar))
      if (now !== c.from) throw new Error(`${path}: the local repo has ${now}, not ${c.from}. Update the repo (git pull) and compare again`)
      return { kind: 'number', path, file: CSS_FILE, cssVar: c.cssVar, from: c.from, to: c.to }
    }
    if (c.kind === 'role-family' || c.kind === 'role-added') {
      if (!ROLE_RE.test(path)) throw new Error(`Invalid role name: ${path}`)
      if (typeof c.to !== 'string' || !families.includes(c.to)) throw new Error(`${path}: "${String(c.to)}" is not a known color family`)
      const role = ROLE_RE.exec(path)![1]
      const now = Object.hasOwn(roles, role) ? roles[role] : null
      const from = c.kind === 'role-added' ? null : c.from
      if (now !== from) throw new Error(`${path}: the local repo has ${now ?? 'no value'}. Update the repo (git pull) and compare again`)
      return { kind: c.kind, path, file: ROLES_FILE, from, to: c.to } as Change
    }
    throw new Error(`Unknown change type in ${path}`)
  })
}

export function applyEdits(files: Files, edits: readonly Edit[]): Files {
  const out: Files = { ...files }
  for (const e of edits) {
    if (!(EDITABLE_FILES as readonly string[]).includes(e.file)) throw new Error(`The patch touches a file that is not allowed: ${e.file}`)
    const parts = e.old_text ? out[e.file].split(e.old_text) : []
    if (parts.length !== 2) throw new Error(`The text to replace in ${e.file} does not appear exactly once`)
    out[e.file] = parts.join(e.new_text)
  }
  return out
}

const canonical = (o: Record<string, unknown>) => JSON.stringify(Object.keys(o).sort().map((k) => [k, o[k]]))

export function verifyPatch(before: Files, after: Files, changes: readonly Change[]): void {
  // CSS: each requested variable has the requested value, and with those values masked the file is identical.
  let a = before[CSS_FILE]
  let b = after[CSS_FILE]
  for (const c of changes) {
    if (c.kind !== 'number') continue
    if (declValue(b, c.cssVar) !== String(c.to)) throw new Error(`The patch does not set ${c.cssVar} to ${c.to}`)
    a = a.replace(declRe(c.cssVar), '$1§$3')
    b = b.replace(declRe(c.cssVar), '$1§$3')
  }
  if (a !== b) throw new Error(`The patch changes something else in ${CSS_FILE}`)

  // Roles: the resulting JSON is the previous one with exactly the requested changes.
  const expected = JSON.parse(before[ROLES_FILE]) as Record<string, string>
  let roleChanges = 0
  for (const c of changes) if (c.kind !== 'number') { expected[roleOf(c)] = c.to; roleChanges++ }
  if (roleChanges === 0 && after[ROLES_FILE] !== before[ROLES_FILE]) throw new Error(`The patch touches ${ROLES_FILE} without being asked to`)
  let got: Record<string, unknown>
  try { got = JSON.parse(after[ROLES_FILE]) } catch { throw new Error(`The patch leaves ${ROLES_FILE} with invalid JSON`) }
  // A repeated key is invisible after parsing the JSON (the last one wins): count the keys in the text.
  const written = after[ROLES_FILE].match(/"(?:[^"\\]|\\.)*"\s*:/g)?.length ?? 0
  if (written !== Object.keys(got).length) throw new Error(`The patch leaves repeated keys in ${ROLES_FILE}`)
  if (canonical(got) !== canonical(expected)) throw new Error(`The patch does not leave ${ROLES_FILE} with exactly the requested changes`)
}

/** View of the lines that change (to review them in the plugin). */
export function lineDiff(before: string, after: string): string {
  const a = before.split('\n')
  const b = after.split('\n')
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let end = 0
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  return [...a.slice(start, a.length - end).map((l) => '- ' + l), ...b.slice(start, b.length - end).map((l) => '+ ' + l)].join('\n')
}
