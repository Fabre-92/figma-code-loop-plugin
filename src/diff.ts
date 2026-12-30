// Phase 3, step 1: Figma → code diff. PURE module: compares what is in Figma with the repo manifest.
// Only looks at what the manifest marks `editable` (the code is the source of truth for everything else).
import { flattenTokens, type TokenTree } from './tokens'

/** What the plugin reads from Figma, already reduced to plain data. */
export interface FigmaState {
  /** "Collection/variable" → numeric value (only the editable ones in the manifest). */
  numbers: Record<string, number>
  /** role → family its alias points to (null if the value is no longer an alias). */
  roles: Record<string, string | null>
  /** Name of the collection the roles were read from (absent if there was none). */
  rolesCollection?: string
}

export interface Change {
  kind: 'number' | 'role-family' | 'role-added'
  /** Path in the manifest: "radius.factor", "roles.primary". */
  path: string
  /** Repo file that would need to change. */
  file: string
  cssVar?: string
  from: string | number | null
  to: string | number
  label: string
}

export interface DiffResult { changes: Change[]; warnings: string[]; checked: number }

const EPS = 1e-9

/** How many editable tokens there are and which (to know what to read from Figma). */
export function editableNumbers(tree: TokenTree) {
  return flattenTokens(tree).filter((t) => t.editable)
}

export function computeDiff(tree: TokenTree, state: FigmaState): DiffResult {
  const changes: Change[] = []
  const warnings: string[] = []
  let checked = 0

  for (const t of editableNumbers(tree)) {
    const key = `${t.collection}/${t.name}`
    const now = state.numbers[key]
    if (now === undefined) { warnings.push(`${key}: does not exist in Figma (import the tokens)`); continue }
    checked++
    if (Math.abs(now - t.value) > EPS)
      changes.push({
        kind: 'number', path: t.collection.toLowerCase() === t.name.toLowerCase() ? t.name : `${t.collection.toLowerCase()}.${t.name}`,
        file: 'src/tokens.css', cssVar: t.cssVar, from: t.value, to: now, label: `${key}: ${t.value} → ${now}`,
      })
  }

  const repoRoles = ((tree as Record<string, unknown>).roles ?? {}) as Record<string, { $value: string }>
  for (const [role, family] of Object.entries(state.roles)) {
    const repo = repoRoles[role]?.$value
    if (family === null) { warnings.push(`Role "${role}" is no longer an alias of a family (loose value): it cannot be translated into code`); continue }
    checked++
    if (repo === undefined)
      changes.push({ kind: 'role-added', path: `roles.${role}`, file: 'tokens/roles.json', from: null, to: family, label: `new role "${role}" → ${family}` })
    else if (repo !== family)
      changes.push({ kind: 'role-family', path: `roles.${role}`, file: 'tokens/roles.json', from: repo, to: family, label: `role "${role}": ${repo} → ${family}` })
  }
  // A repo role missing from Figma is not a change (it may simply not be imported), but it is reported.
  if (state.rolesCollection) {
    const absent = Object.keys(repoRoles).filter((r) => !(r in state.roles))
    if (absent.length) warnings.push(`"${state.rolesCollection}" is missing repo roles: ${absent.join(', ')} (not compared; import the tokens to create them)`)
  }
  return { changes, warnings, checked }
}
