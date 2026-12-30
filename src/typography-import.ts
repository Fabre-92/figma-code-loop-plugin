// Tipografía: variables numéricas (colección `Typography`) + estilos de texto ligados a ellas.
// Recibe la API de Figma por parámetro (como color-import.ts) para probarse en Node con una Figma simulada.
import { flattenTypography, type TokenTree } from './tokens'

export type TypographyApi = Pick<PluginAPI, 'variables' | 'createTextStyle' | 'getLocalTextStylesAsync' | 'loadFontAsync'>

/** Solo Inter (decisión del proyecto). El estilo de la fuente sale del peso. */
export const FONT_FAMILY = 'Inter'
export const WEIGHT_STYLES = { regular: 'Regular', medium: 'Medium', bold: 'Bold' } as const
export const COLLECTION = 'Typography'
const STEPS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const

export interface TextStyleDef { name: string; family: string; style: string; fontSize: string; lineHeight: string; letterSpacing: string; weight: string }

/** Text/N/<Peso> (interlineado de texto) y Heading/N/<Peso> (interlineado propio de heading): referencias a variables de Typography. */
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
  if (vars.length === 0) return { created: 0, updated: 0, collections: [] as string[], notes: ['Sin tipografía en el manifest (¿manifest antiguo?): no se crearon variables ni estilos de texto.'] }
  let created = 0
  let updated = 0
  const notes: string[] = []

  // 1) Variables (una colección, un modo). Idempotente: si existe se actualiza, nunca se borra nada.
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
 * Estilos de texto a partir de las variables que YA existen en la colección `Typography` (no usa la red).
 * Fuente literal (Inter); tamaño, interlineado, espaciado y peso LIGADOS a las variables. Idempotente: no borra nada.
 */
export async function generateTextStyles(api: TypographyApi) {
  const collections = await api.variables.getLocalVariableCollectionsAsync()
  const col = collections.find((c) => c.name === COLLECTION)
  if (!col) throw new Error('No existe la colección "Typography": pulsa antes "Importar tokens del repo".')
  const modeId = col.modes[0].modeId
  const byName = new Map<string, Variable>(
    (await api.variables.getLocalVariablesAsync('FLOAT')).filter((v) => v.variableCollectionId === col.id).map((v) => [v.name, v]),
  )
  const notes: string[] = []
  // 2) Estilos de texto: fuente literal (Inter) y tamaño / interlineado / espaciado / peso LIGADOS a las variables.
  const defs = textStyleDefs()
  const missing = defs.flatMap((d) => [d.fontSize, d.lineHeight, d.letterSpacing, d.weight]).filter((n) => !byName.has(n))
  if (missing.length) throw new Error(`Faltan variables de tipografía: ${[...new Set(missing)].slice(0, 8).join(', ')}. Pulsa antes "Importar tokens del repo".`)
  await Promise.all(Object.values(WEIGHT_STYLES).map((style) => api.loadFontAsync({ family: FONT_FAMILY, style })))
  const styles = new Map((await api.getLocalTextStylesAsync()).map((s) => [s.name, s]))
  let weightUnbound = false
  let styleCreated = 0
  let styleUpdated = 0
  // Antes Heading solo tenía bold y se llamaba "Heading/N": se renombra (mismo estilo, las capas que lo usan no cambian).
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
      weightUnbound = true // el peso queda fijo en el estilo (Regular/Medium/Bold); el resto sigue ligado
    }
  }
  if (weightUnbound) notes.push('El peso no se pudo ligar a una variable: queda fijo en cada estilo.')
  notes.push(`Tipografía: ${defs.length} estilos de texto (${styleCreated} nuevos, ${styleUpdated} actualizados), solo ${FONT_FAMILY}.`)
  return { created: styleCreated, updated: styleUpdated, total: defs.length, notes }
}
