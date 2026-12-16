// Variables de rol: "primary/9" es un ALIAS de "indigo/9". Cambiar de tono = repuntar el alias.
// Recibe la API de Variables por parámetro para poder probarse en Node con una Figma simulada.
import type { ColorTarget, VariablesApi } from './color-import'
import type { Role } from './tokens'

/**
 * Pasos que expone cada rol: la escala sólida 1-12, la escala alfa a1-a12 (fondos translúcidos, p. ej. el
 * de la variante soft = a3) `contrast` (el color del texto sobre el paso 9, variante solid) y `surface` (fondo de la variante surface).
 */
export const ROLE_STEPS: readonly string[] = [
  ...Array.from({ length: 12 }, (_, i) => String(i + 1)),
  ...Array.from({ length: 12 }, (_, i) => `a${i + 1}`),
  'contrast',
  'surface', // fondo translúcido de la variante surface
]

/** "Color" -> "Roles"; "Color Light" -> "Roles Light"; "Color Dark" -> "Roles Dark". */
const rolesCollectionName = (colorCollection: string) => (colorCollection === 'Color' ? 'Roles' : colorCollection.replace(/^Color /, 'Roles '))

export interface RoleImportResult { created: number; updated: number; collections: string[]; notes: string[] }

/**
 * Por cada colección de color importada hay una de roles que la sigue:
 *   "Color" (modos Light/Dark)  -> "Roles"        (un modo: el tema lo da la colección Color)
 *   "Color Light" / "Color Dark" -> "Roles Light" / "Roles Dark"
 * Idempotente. No borra roles antiguos: avisa de los que quedan sin usar.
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
            `No existe ${role.family}/${step} en "${target.collection.name}" para el rol "${role.name}" (¿manifest antiguo sin alfa/contrast/surface? regenera tokens.json)`,
          )
        const varName = `${role.name}/${step}`
        let variable = existing.get(varName)
        if (variable) result.updated++
        else {
          variable = api.createVariable(varName, collection, 'COLOR')
          result.created++
        }
        variable.setValueForMode(modeId, api.createVariableAlias(source))
        // Vínculo con el código (Fase 3): el rol vive como --ds-<rol>-<paso> y apunta a --<familia>-<paso>.
        variable.setPluginData('role', role.name)
        variable.setPluginData('cssVar', `--ds-${role.name}-${step}`)
        variable.setPluginData('source', `--${role.family}-${step}`)
        variable.setPluginData('editable', 'true')
      }
    }

    const stale = [...new Set([...existing.keys()].map((n) => n.split('/')[0]))].filter((r) => !wanted.has(r))
    if (stale.length) result.notes.push(`Roles sin usar en "${name}" (no se borran): ${stale.join(', ')}`)
    result.collections.push(name)
  }
  return result
}
