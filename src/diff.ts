// Fase 3, paso 1: diff Figma → código. Módulo PURO: compara lo que hay en Figma con el manifest del repo.
// Solo mira lo que el manifest marca `editable` (el código es la fuente de verdad de todo lo demás).
import { flattenTokens, type TokenTree } from './tokens'

/** Lo que el plugin lee de Figma, ya reducido a datos simples. */
export interface FigmaState {
  /** "Colección/variable" → valor numérico (solo las editables del manifest). */
  numbers: Record<string, number>
  /** rol → familia a la que apunta su alias (null si el valor ya no es un alias). */
  roles: Record<string, string | null>
  /** Nombre de la colección de la que se leyeron los roles (no está si no había ninguna). */
  rolesCollection?: string
}

export interface Change {
  kind: 'number' | 'role-family' | 'role-added'
  /** Ruta en el manifest: "radius.factor", "roles.primary". */
  path: string
  /** Archivo del repo que habría que tocar. */
  file: string
  cssVar?: string
  from: string | number | null
  to: string | number
  label: string
}

export interface DiffResult { changes: Change[]; warnings: string[]; checked: number }

const EPS = 1e-9

/** Cuántos tokens editables hay y cuáles (para saber qué leer de Figma). */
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
    if (now === undefined) { warnings.push(`${key}: no existe en Figma (importa los tokens)`); continue }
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
    if (family === null) { warnings.push(`El rol «${role}» ya no es un alias de una familia (valor suelto): no se puede traducir a código`); continue }
    checked++
    if (repo === undefined)
      changes.push({ kind: 'role-added', path: `roles.${role}`, file: 'tokens/roles.json', from: null, to: family, label: `rol nuevo «${role}» → ${family}` })
    else if (repo !== family)
      changes.push({ kind: 'role-family', path: `roles.${role}`, file: 'tokens/roles.json', from: repo, to: family, label: `rol «${role}»: ${repo} → ${family}` })
  }
  // Un rol del repo que no está en Figma no es un cambio (puede estar simplemente sin importar), pero se avisa.
  if (state.rolesCollection) {
    const absent = Object.keys(repoRoles).filter((r) => !(r in state.roles))
    if (absent.length) warnings.push(`En «${state.rolesCollection}» faltan roles del repo: ${absent.join(', ')} (no se comparan; importa los tokens para crearlos)`)
  }
  return { changes, warnings, checked }
}
