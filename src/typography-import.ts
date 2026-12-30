// Typography: numeric variables (`Typography` collection) + text styles bound to them.
// Takes the Figma API as a parameter (like color-import.ts) to be tested in Node with a fake Figma.
import { flattenTypography, type TokenTree } from './tokens'

export type TypographyApi = Pick<PluginAPI, 'variables' | 'createTextStyle' | 'getLocalTextStylesAsync' | 'loadFontAsync'>

/** Inter only (project decision). The font style comes from the weight. */
export const FONT_FAMILY = 'Inter'
export const WEIGHT_STYLES = { regular: 'Regular', medium: 'Medium', bold: 'Bold' } as const
export const COLLECTION = 'Typography'
const STEPS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const

export interface TextStyleDef { name: string; family: string; style: string; fontSize: string; lineHeight: string; letterSpacing: string; weight: string }

/** Text/N/<Weight> (text line height) and Heading/N/<Weight> (heading's own line height): references to Typography variables. */
export function textStyleDefs(): TextStyleDef[] {
  const out: TextStyleDef[] = []
  for (const [group, lineHeight] of [['Text', 'line-height'], ['Heading', 'heading-line-height']])
    for (const n of STEPS)
      for (const [w, style] of Object.entries(WEIGHT_STYLES))
        out.push({ name: `${group}/${n}/${style}`, family: FONT_FAMILY, style, fontSize: `font-size/${n}`, lineHeight: `${lineHeight}/${n}`, letterSpacing: `letter-spacing/${n}`, weight: `font-weight/${w}` })
  return out
}

const SCOPES: Record<string, VariableScope[]> = {
  'font-size': ['FONT_SIZE'], 'line-height': ['LINE_HEIGHT'], 'heading-line-height': ['LINE_HEIGHT'], 'letter-spacing': ['LETTER_SPACING'], 'font-weight': ['FONT_WEIGHT'],
}

export async function importTypography(api: TypographyApi, tree: TokenTree) {
  const vars = flattenTypography(tree)
  if (vars.length === 0) return { created: 0, updated: 0, collections: [] as string[], notes: ['No typography in the manifest (old manifest?): no variables or text styles were created.'] }
  let created = 0
  let updated = 0
  const notes: string[] = []

  // 1) Variables (one collection, one mode). Idempotent: existing ones are updated, nothing is ever deleted.
  const collections = await api.variables.getLocalVariableCollectionsAsync()
  let col = collections.find((c) => c.name === COLLECTION)
  if (!col) {
    col = api.variables.createVariableCollection(COLLECTION)
    col.renameMode(col.modes[0].modeId, 'Default')
  }
  const existing = (await api.variables.getLocalVariablesAsync('FLOAT')).filter((v) => v.variableCollectionId === col!.id)
  const byName = new Map<string, Variable>(existing.map((v) => [v.name, v]))
  for (const t of vars) {
    let v = byName.get(t.name)
    if (v) updated++
    else {
      v = api.variables.createVariable(t.name, col, 'FLOAT')
      v.scopes = SCOPES[t.name.split('/')[0]] ?? ['ALL_SCOPES']
      byName.set(t.name, v)
      created++
    }
    v.setValueForMode(col.modes[0].modeId, t.value)
    if (t.cssVar) v.setPluginData('cssVar', t.cssVar)
    v.setPluginData('editable', 'false')
  }

  const styleResult = await generateTextStyles(api)
  notes.push(...styleResult.notes)
  return { created: created + styleResult.created, updated: updated + styleResult.updated, collections: [COLLECTION], notes }
}

/**
 * Text styles from the variables ALREADY in the `Typography` collection (no network).
 * Literal font (Inter); size, line height, spacing and weight BOUND to the variables. Idempotent: deletes nothing.
 */
export async function generateTextStyles(api: TypographyApi) {
  const collections = await api.variables.getLocalVariableCollectionsAsync()
  const col = collections.find((c) => c.name === COLLECTION)
  if (!col) throw new Error('The "Typography" collection does not exist: click "Import tokens from the repo" first.')
  const modeId = col.modes[0].modeId
  const byName = new Map<string, Variable>(
    (await api.variables.getLocalVariablesAsync('FLOAT')).filter((v) => v.variableCollectionId === col.id).map((v) => [v.name, v]),
  )
  const notes: string[] = []
  // 2) Text styles: literal font (Inter) with size / line height / spacing / weight BOUND to the variables.
  const defs = textStyleDefs()
  const missing = defs.flatMap((d) => [d.fontSize, d.lineHeight, d.letterSpacing, d.weight]).filter((n) => !byName.has(n))
  if (missing.length) throw new Error(`Missing typography variables: ${[...new Set(missing)].slice(0, 8).join(', ')}. Click "Import tokens from the repo" first.`)
  await Promise.all(Object.values(WEIGHT_STYLES).map((style) => api.loadFontAsync({ family: FONT_FAMILY, style })))
  const styles = new Map((await api.getLocalTextStylesAsync()).map((s) => [s.name, s]))
  let weightUnbound = false
  let styleCreated = 0
  let styleUpdated = 0
  // Heading used to be bold only, named "Heading/N": it is renamed (same style, layers using it don't change).
  for (const n of STEPS) {
    const old = styles.get(`Heading/${n}`)
    if (!old || styles.has(`Heading/${n}/Bold`)) continue
    old.name = `Heading/${n}/Bold`
    styles.delete(`Heading/${n}`)
    styles.set(old.name, old)
  }
  for (const d of defs) {
    let s = styles.get(d.name)
    if (s) styleUpdated++
    else {
      s = api.createTextStyle()
      s.name = d.name
      styleCreated++
    }
    const val = (n: string) => byName.get(n)!.valuesByMode[modeId] as number
    s.fontName = { family: d.family, style: d.style }
    s.fontSize = val(d.fontSize)
    s.lineHeight = { unit: 'PIXELS', value: val(d.lineHeight) }
    s.letterSpacing = { unit: 'PERCENT', value: val(d.letterSpacing) }
    s.setBoundVariable('fontSize', byName.get(d.fontSize)!)
    s.setBoundVariable('lineHeight', byName.get(d.lineHeight)!)
    s.setBoundVariable('letterSpacing', byName.get(d.letterSpacing)!)
    try {
      s.setBoundVariable('fontWeight', byName.get(d.weight)!)
    } catch {
      weightUnbound = true // the weight stays fixed in the style (Regular/Medium/Bold); the rest stays bound
    }
  }
  if (weightUnbound) notes.push('The weight could not be bound to a variable: it stays fixed in each style.')
  notes.push(`Typography: ${defs.length} text styles (${styleCreated} new, ${styleUpdated} updated), ${FONT_FAMILY} only.`)
  return { created: styleCreated, updated: styleUpdated, total: defs.length, notes }
}
