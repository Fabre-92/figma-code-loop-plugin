// Importador de color. Recibe la API de Variables como parámetro para poder probarlo
// en Node con una Figma simulada (incluido el límite de modos de cada plan).
import type { FlatColor } from './tokens'

export type VariablesApi = typeof figma.variables

/** Una colección de color con sus variables por nombre ("indigo/9"): es a lo que apuntan los alias de los roles. */
export interface ColorTarget {
  collection: VariableCollection
  variables: Map<string, Variable>
}

export interface ColorImportResult {
  created: number
  updated: number
  collections: string[]
  notes: string[]
  targets: ColorTarget[]
}

/** Figma responde "Limited to N modes only" cuando el plan no permite más modos por colección. */
const isModeLimit = (e: unknown) => /limited to \d+ modes?/i.test(e instanceof Error ? e.message : String(e))

type Slot = { modeId: string; key: 'light' | 'dark' }

/** Qué tema(s) importar: ambos (como modos), solo Light o solo Dark. */
export type ColorTheme = 'both' | 'light' | 'dark'
export const COLOR_THEMES: readonly ColorTheme[] = ['both', 'light', 'dark']

/**
 * theme = 'both':
 *   plan con varios modos -> una colección "Color" con modos Light y Dark.
 *   plan de 1 modo        -> dos colecciones, "Color Light" y "Color Dark", de un modo cada una.
 * theme = 'light' | 'dark': solo "Color Light" o solo "Color Dark" (1 modo; no toca "Color").
 * Idempotente: se busca por colección + nombre de variable.
 */
export async function importColorTokens(
  api: VariablesApi,
  colors: FlatColor[],
  theme: ColorTheme = 'both',
): Promise<ColorImportResult> {
  if (colors.length === 0) return { created: 0, updated: 0, collections: [], notes: [], targets: [] }
  const notes: string[] = []
  const collections = await api.getLocalVariableCollectionsAsync()

  const ensure = (name: string) => {
    let collection = collections.find((c) => c.name === name)
    let created = false
    if (!collection) {
      collection = api.createVariableCollection(name)
      collections.push(collection)
      created = true
    }
    return { collection, created }
  }

  // --- Destinos: [colección, modos que recibe] ---
  const targets: { collection: VariableCollection; slots: Slot[] }[] = []

  // Una colección de un solo modo ("Color Light" / "Color Dark").
  const singleThemeTarget = (key: 'light' | 'dark') => {
    const label = key === 'light' ? 'Light' : 'Dark'
    const { collection, created } = ensure(`Color ${label}`)
    if (created) collection.renameMode(collection.modes[0].modeId, label)
    return { collection, slots: [{ modeId: collection.modes[0].modeId, key }] as Slot[] }
  }

  if (theme !== 'both') {
    targets.push(singleThemeTarget(theme))
  } else {
    // 1) ¿Caben los dos modos en una sola colección?
    const { collection: single, created: singleCreated } = ensure('Color')
    let lightModeId = single.modes.find((m) => m.name === 'Light')?.modeId
    if (!lightModeId) {
      if (!singleCreated) throw new Error('La colección "Color" existe pero no tiene un modo llamado "Light"')
      lightModeId = single.modes[0].modeId
      single.renameMode(lightModeId, 'Light')
    }
    let darkModeId = single.modes.find((m) => m.name === 'Dark')?.modeId
    if (!darkModeId) {
      try {
        darkModeId = single.addMode('Dark')
      } catch (e) {
        if (!isModeLimit(e)) throw e
        if (singleCreated) {
          single.remove() // la acabamos de crear y está vacía: no dejamos basura
          collections.splice(collections.indexOf(single), 1)
        } else {
          notes.push('Sobra una colección "Color" de un solo modo (de un intento anterior): puedes borrarla si está vacía.')
        }
      }
    }

    // 2) Destinos
    if (darkModeId) {
      targets.push({ collection: single, slots: [{ modeId: lightModeId, key: 'light' }, { modeId: darkModeId, key: 'dark' }] })
    } else {
      notes.push('Tu plan de Figma permite 1 modo por colección: el color Light y Dark va en dos colecciones ("Color Light" y "Color Dark").')
      targets.push(singleThemeTarget('light'), singleThemeTarget('dark'))
    }
  }

  // --- 3) Variables: una sola consulta y búsqueda en memoria (son cientos) ---
  const allColorVars = await api.getLocalVariablesAsync('COLOR')
  let created = 0
  let updated = 0
  const resultTargets: ColorTarget[] = []
  for (const { collection, slots } of targets) {
    const existing = new Map(allColorVars.filter((v) => v.variableCollectionId === collection.id).map((v) => [v.name, v] as const))
    for (const c of colors) {
      let variable = existing.get(c.name)
      if (variable) updated++
      else {
        variable = api.createVariable(c.name, collection, 'COLOR')
        existing.set(c.name, variable)
        created++
      }
      for (const slot of slots) variable.setValueForMode(slot.modeId, c[slot.key])
      if (c.cssVar) variable.setPluginData('cssVar', c.cssVar)
      variable.setPluginData('editable', 'false')
      variable.setPluginData('neutral', String(c.neutral))
    }
    resultTargets.push({ collection, variables: existing })
  }
  return { created, updated, collections: targets.map((t) => t.collection.name), notes, targets: resultTargets }
}
