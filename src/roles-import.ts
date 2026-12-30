// Role variables: "primary/9" is an ALIAS of "indigo/9". Changing hue = repointing the alias.
// Takes the Variables API as a parameter so it can be tested in Node with a fake Figma.
import type { ColorTarget, VariablesApi } from './color-import'
import type { Role } from './tokens'

/**
 * Steps each role exposes: the solid scale 1-12, the alpha scale a1-a12 (translucent backgrounds, e.g.
 * the soft variant = a3), `contrast` (text color on step 9, solid variant) and `surface` (surface variant background).
 */
export const ROLE_STEPS: readonly string[] = [
  ...Array.from({ length: 12 }, (_, i) => String(i + 1)),
  ...Array.from({ length: 12 }, (_, i) => `a${i + 1}`),
  'contrast',
  'surface', // translucent background of the surface variant
]

/** "Color" -> "Roles"; "Color Light" -> "Roles Light"; "Color Dark" -> "Roles Dark". */
const rolesCollectionName = (colorCollection: string) => (colorCollection === 'Color' ? 'Roles' : colorCollection.replace(/^Color /, 'Roles '))

export interface RoleImportResult { created: number; updated: number; collections: string[]; notes: string[] }

/**
 * For each imported color collection there is a roles collection that follows it:
 *   "Color" (Light/Dark modes)   -> "Roles"        (one mode: the Color collection sets the theme)
 *   "Color Light" / "Color Dark" -> "Roles Light" / "Roles Dark"
 * Idempotent. Does not delete old roles: reports the ones left unused.
 */
export async function importRoleTokens(api: VariablesApi, roles: readonly Role[], targets: ColorTarget[]): Promise<RoleImportResult> {
  const result: RoleImportResult = { created: 0, updated: 0, collections: [], notes: [] }
  if (roles.length === 0 || targets.length === 0) return result

  const collections = await api.getLocalVariableCollectionsAsync()
  const colorVars = await api.getLocalVariablesAsync('COLOR')
  const wanted = new Set(roles.map((r) => r.name))

  for (const target of targets) {
    const name = rolesCollectionName(target.collection.name)
    let collection = collections.find((c) => c.name === name)
    if (!collection) {
      collection = api.createVariableCollection(name)
      collection.renameMode(collection.modes[0].modeId, 'Default')
      collections.push(collection)
    }
    const modeId = collection.modes[0].modeId
    const id = collection.id
    const existing = new Map(colorVars.filter((v) => v.variableCollectionId === id).map((v) => [v.name, v] as const))

    for (const role of roles) {
      for (const step of ROLE_STEPS) {
        const source = target.variables.get(`${role.family}/${step}`)
        if (!source)
          throw new Error(
            `${role.family}/${step} does not exist in "${target.collection.name}" for role "${role.name}" (old manifest without alpha/contrast/surface? regenerate tokens.json)`,
          )
        const varName = `${role.name}/${step}`
        let variable = existing.get(varName)
        if (variable) result.updated++
        else {
          variable = api.createVariable(varName, collection, 'COLOR')
          result.created++
        }
        variable.setValueForMode(modeId, api.createVariableAlias(source))
        // Link with the code (Phase 3): the role lives as --ds-<role>-<step> and points to --<family>-<step>.
        variable.setPluginData('role', role.name)
        variable.setPluginData('cssVar', `--ds-${role.name}-${step}`)
        variable.setPluginData('source', `--${role.family}-${step}`)
        variable.setPluginData('editable', 'true')
      }
    }

    const stale = [...new Set([...existing.keys()].map((n) => n.split('/')[0]))].filter((r) => !wanted.has(r))
    if (stale.length) result.notes.push(`Unused roles in "${name}" (not deleted): ${stale.join(', ')}`)
    result.collections.push(name)
  }
  return result
}
