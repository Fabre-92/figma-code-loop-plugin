// CÓDIGO PRINCIPAL — sandbox de Figma. Único sitio con `figma.*`. Sin DOM ni red.
import { calcScale, flattenColors, flattenTokens, SCALE_TARGETS, type ScaleTarget, type TokenTree } from './tokens'

figma.showUI(__html__, { width: 340, height: 520 })

type VarMeta = { cssVar?: string; editable?: boolean; description?: string }

/** Crea o actualiza (idempotente) una variable FLOAT en una colección, creándola si hace falta. */
async function upsertFloat(collectionName: string, name: string, value: number, meta: VarMeta = {}) {
  const collections = await figma.variables.getLocalVariableCollectionsAsync()
  const variables = await figma.variables.getLocalVariablesAsync('FLOAT')

  let collection = collections.find((c) => c.name === collectionName)
  if (!collection) {
    collection = figma.variables.createVariableCollection(collectionName)
    collection.renameMode(collection.modes[0].modeId, 'Default')
  }
  const id = collection.id
  let variable = variables.find((v) => v.variableCollectionId === id && v.name === name)
  const isNew = !variable
  if (!variable) variable = figma.variables.createVariable(name, collection, 'FLOAT')

  variable.setValueForMode(collection.modes[0].modeId, value)
  if (meta.description !== undefined) variable.description = meta.description
  if (meta.cssVar) variable.setPluginData('cssVar', meta.cssVar)
  if (meta.editable !== undefined) variable.setPluginData('editable', String(meta.editable))
  // Los derivados de radius solo tienen sentido como radio de esquina.
  if (isNew && collectionName === 'Radius' && name !== 'factor') variable.scopes = ['CORNER_RADIUS']
  return isNew
}

/** Colección "Color": modos Light y Dark, una variable COLOR por token ("indigo/9"). Idempotente. */
async function importColors(tree: TokenTree) {
  const colors = flattenColors(tree)
  if (colors.length === 0) return { created: 0, updated: 0 }

  // Una sola consulta a Figma; después se busca en memoria (son cientos de variables).
  const collections = await figma.variables.getLocalVariableCollectionsAsync()
  let collection = collections.find((c) => c.name === 'Color')
  if (!collection) {
    collection = figma.variables.createVariableCollection('Color')
    collection.renameMode(collection.modes[0].modeId, 'Light')
  }
  let dark = collection.modes.find((m) => m.name === 'Dark')
  const light = collection.modes.find((m) => m.name === 'Light')
  if (!light) throw new Error('La colección "Color" existe pero no tiene un modo llamado "Light"')
  if (!dark) dark = { modeId: collection.addMode('Dark'), name: 'Dark' }

  const id = collection.id
  const existing = new Map(
    (await figma.variables.getLocalVariablesAsync('COLOR'))
      .filter((v) => v.variableCollectionId === id)
      .map((v) => [v.name, v] as const),
  )

  let created = 0
  let updated = 0
  for (const c of colors) {
    let variable = existing.get(c.name)
    if (variable) updated++
    else {
      variable = figma.variables.createVariable(c.name, collection, 'COLOR')
      created++
    }
    variable.setValueForMode(light.modeId, c.light)
    variable.setValueForMode(dark.modeId, c.dark)
    if (c.cssVar) variable.setPluginData('cssVar', c.cssVar)
    variable.setPluginData('editable', 'false')
    variable.setPluginData('neutral', String(c.neutral))
  }
  return { created, updated }
}

/** Importa todo el árbol de tokens: una colección por grupo, una variable por token. */
async function importTokens(tree: TokenTree) {
  const flat = flattenTokens(tree)
  let created = 0
  let updated = 0
  for (const t of flat) {
    const isNew = await upsertFloat(t.collection, t.name, t.value, {
      cssVar: t.cssVar,
      editable: t.editable,
      description: t.description ?? '',
    })
    if (isNew) created++
    else updated++
  }
  const collections = [...new Set(flat.map((t) => t.collection))]

  const color = await importColors(tree)
  if (color.created + color.updated > 0) collections.push('Color')
  return { created: created + color.created, updated: updated + color.updated, collections }
}

/** Escribe la escala calculada en <destino>/1…N. No borra variables sobrantes: avisa de ellas. */
async function applyScale(target: ScaleTarget, base: number, ratio: number, steps: number, below: number) {
  if (!(target in SCALE_TARGETS)) throw new Error(`Destino desconocido: ${target}`)
  const values = calcScale({ base, ratio, steps, below })
  const total = values.length
  for (let i = 0; i < values.length; i++) await upsertFloat(target, String(i + 1), values[i])

  // Variables numeradas que ya existían por encima del total (pueden estar en uso: no se tocan).
  const collections = await figma.variables.getLocalVariableCollectionsAsync()
  const col = collections.find((c) => c.name === target)
  const all = await figma.variables.getLocalVariablesAsync('FLOAT')
  const leftover = all
    .filter((v) => col && v.variableCollectionId === col.id && /^\d+$/.test(v.name) && Number(v.name) > total)
    .map((v) => v.name)
  return { target, values, leftover }
}

type UiMessage =
  | { type: 'import-tokens'; tokens: TokenTree }
  | { type: 'get-defaults' }
  | { type: 'calc-scale'; base: number; ratio: number; steps: number; below: number }
  | { type: 'apply-scale'; target: ScaleTarget; base: number; ratio: number; steps: number; below: number }

figma.ui.onmessage = async (msg: UiMessage) => {
  try {
    if (msg.type === 'import-tokens') {
      const result = await importTokens(msg.tokens)
      figma.notify(`Tokens importados: ${result.created} nuevos, ${result.updated} actualizados`)
      figma.ui.postMessage({ type: 'import-result', ...result })
    } else if (msg.type === 'get-defaults') {
      figma.ui.postMessage({ type: 'defaults', targets: SCALE_TARGETS })
    } else if (msg.type === 'calc-scale') {
      // Vista previa: solo cálculo, no toca el documento.
      try {
        figma.ui.postMessage({ type: 'scale-preview', values: calcScale(msg) })
      } catch (e) {
        figma.ui.postMessage({ type: 'scale-preview', error: e instanceof Error ? e.message : String(e) })
      }
    } else if (msg.type === 'apply-scale') {
      const r = await applyScale(msg.target, msg.base, msg.ratio, msg.steps, msg.below)
      figma.notify(`Escala de ${r.target} aplicada: ${r.values.join(', ')}`)
      figma.ui.postMessage({ type: 'scale-applied', ...r })
    }
  } catch (e) {
    figma.ui.postMessage({ type: 'error', message: e instanceof Error ? e.message : String(e) })
  }
}
