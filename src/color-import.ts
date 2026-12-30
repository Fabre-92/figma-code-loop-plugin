// Color importer. Takes the Variables API as a parameter so it can be tested
// in Node with a fake Figma (including each plan's mode limit).
import type { FlatColor } from './tokens'

export type VariablesApi = typeof figma.variables

/** A color collection with its variables by name ("indigo/9"): this is what the role aliases point to. */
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

/** Figma answers "Limited to N modes only" when the plan allows no more modes per collection. */
const isModeLimit = (e: unknown) => /limited to \d+ modes?/i.test(e instanceof Error ? e.message : String(e))

type Slot = { modeId: string; key: 'light' | 'dark' }

/** Which theme(s) to import: both (as modes), Light only or Dark only. */
export type ColorTheme = 'both' | 'light' | 'dark'
export const COLOR_THEMES: readonly ColorTheme[] = ['both', 'light', 'dark']

/**
 * theme = 'both':
 *   plan with several modes -> one "Color" collection with Light and Dark modes.
 *   1-mode plan             -> two collections, "Color Light" and "Color Dark", with one mode each.
 * theme = 'light' | 'dark': only "Color Light" or only "Color Dark" (1 mode; does not touch "Color").
 * Idempotent: looked up by collection + variable name.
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

  // --- Targets: [collection, modes it receives] ---
  const targets: { collection: VariableCollection; slots: Slot[] }[] = []

  // A single-mode collection ("Color Light" / "Color Dark").
  const singleThemeTarget = (key: 'light' | 'dark') => {
    const label = key === 'light' ? 'Light' : 'Dark'
    const { collection, created } = ensure(`Color ${label}`)
    if (created) collection.renameMode(collection.modes[0].modeId, label)
    return { collection, slots: [{ modeId: collection.modes[0].modeId, key }] as Slot[] }
  }

  if (theme !== 'both') {
    targets.push(singleThemeTarget(theme))
  } else {
    // 1) Do both modes fit in one collection?
    const { collection: single, created: singleCreated } = ensure('Color')
    let lightModeId = single.modes.find((m) => m.name === 'Light')?.modeId
    if (!lightModeId) {
      if (!singleCreated) throw new Error('The "Color" collection exists but has no mode called "Light"')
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
          single.remove() // we have just created it and it is empty: leave no junk
          collections.splice(collections.indexOf(single), 1)
        } else {
          notes.push('There is a leftover single-mode "Color" collection (from an earlier attempt): you can delete it if it is empty.')
        }
      }
    }

    // 2) Targets
    if (darkModeId) {
      targets.push({ collection: single, slots: [{ modeId: lightModeId, key: 'light' }, { modeId: darkModeId, key: 'dark' }] })
    } else {
      notes.push('Your Figma plan allows 1 mode per collection: Light and Dark colors go in two collections ("Color Light" and "Color Dark").')
      targets.push(singleThemeTarget('light'), singleThemeTarget('dark'))
    }
  }

  // --- 3) Variables: a single query and in-memory lookup (there are hundreds) ---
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
