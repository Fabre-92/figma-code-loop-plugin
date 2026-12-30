// Reads from Figma what the diff needs (the only part using the API; the comparison lives in diff.ts).
import { editableNumbers, type FigmaState } from './diff'
import type { TokenTree } from './tokens'

export type StateApi = Pick<PluginAPI, 'variables'>

/** "indigo/9" → "indigo". Role aliases point to step 9 of a family. */
export function familyOfVariableName(name: string): string | null {
  const m = /^([a-z][a-z0-9-]*)\/9$/.exec(name)
  return m ? m[1] : null
}

export async function readFigmaState(api: StateApi, tree: TokenTree): Promise<{ state: FigmaState; warnings: string[] }> {
  const warnings: string[] = []
  const collections = await api.variables.getLocalVariableCollectionsAsync()
  const floats = await api.variables.getLocalVariablesAsync('FLOAT')
  const colors = await api.variables.getLocalVariablesAsync('COLOR')

  const numbers: FigmaState['numbers'] = {}
  for (const t of editableNumbers(tree)) {
    const col = collections.find((c) => c.name === t.collection)
    const v = col && floats.find((x) => x.variableCollectionId === col.id && x.name === t.name)
    const raw = v && col && v.valuesByMode[col.modes[0].modeId]
    if (typeof raw === 'number') numbers[`${t.collection}/${t.name}`] = raw
  }

  // Roles: ONE collection is read (Roles, or Roles Light if there are two). A role = the "<role>/9" variable and its target.
  const rolesCol = collections.find((c) => c.name === 'Roles') ?? collections.find((c) => c.name === 'Roles Light')
  const roles: FigmaState['roles'] = {}
  if (rolesCol) {
    for (const v of colors.filter((x) => x.variableCollectionId === rolesCol.id)) {
      const m = /^([a-z][a-z0-9-]*)\/9$/.exec(v.name)
      if (!m) continue
      const families = new Set<string | null>()
      for (const mode of rolesCol.modes) {
        const val = v.valuesByMode[mode.modeId] as { type?: string; id?: string } | undefined
        if (val && val.type === 'VARIABLE_ALIAS' && val.id) {
          const target = await api.variables.getVariableByIdAsync(val.id)
          families.add(target ? familyOfVariableName(target.name) : null)
        } else families.add(null)
      }
      if (families.size > 1) warnings.push(`Role "${m[1]}" points to different families depending on the mode: the first one is used`)
      roles[m[1]] = [...families][0]
    }
  } else warnings.push('There is no roles collection in Figma: roles are skipped')
  return { state: { numbers, roles, rolesCollection: rolesCol?.name }, warnings }
}
