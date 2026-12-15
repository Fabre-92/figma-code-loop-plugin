// CÓDIGO PRINCIPAL — sandbox de Figma. Único sitio con `figma.*`. Sin DOM ni red.
import { COLOR_THEMES, importColorTokens, type ColorTheme } from './color-import'
import { calcScale, DEFAULT_FAMILIES, flattenColors, flattenTokens, SCALE_TARGETS, selectFamilies, type ScaleTarget, type TokenTree } from './tokens'

figma.showUI(__html__, { width: 360, height: 760 })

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

/** Importa todo el árbol de tokens: una colección por grupo, una variable por token. */
async function importTokens(tree: TokenTree, colorTheme: ColorTheme, families: string[]) {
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

  const color = await importColorTokens(figma.variables, selectFamilies(flattenColors(tree), families), colorTheme)
  return {
    created: created + color.created,
    updated: updated + color.updated,
    collections: [...collections, ...color.collections],
    notes: [...(families.length ? [`${families.length} tonos de color: ${families.join(', ')}`] : ['Sin tonos de color seleccionados: solo se importaron los tokens numéricos.']), ...color.notes],
  }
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
  | { type: 'import-tokens'; tokens: TokenTree; colorTheme: ColorTheme; families: string[] }
  | { type: 'get-defaults' }
  | { type: 'calc-scale'; base: number; ratio: number; steps: number; below: number }
  | { type: 'apply-scale'; target: ScaleTarget; base: number; ratio: number; steps: number; below: number }

figma.ui.onmessage = async (msg: UiMessage) => {
  try {
    if (msg.type === 'import-tokens') {
      if (!COLOR_THEMES.includes(msg.colorTheme)) throw new Error(`Tema de color desconocido: ${msg.colorTheme}`)
      if (!Array.isArray(msg.families) || !msg.families.every((f) => typeof f === 'string')) throw new Error('Lista de tonos no válida')
      const result = await importTokens(msg.tokens, msg.colorTheme, msg.families)
      figma.notify(`Tokens importados: ${result.created} nuevos, ${result.updated} actualizados`)
      figma.ui.postMessage({ type: 'import-result', ...result })
    } else if (msg.type === 'get-defaults') {
      figma.ui.postMessage({ type: 'defaults', targets: SCALE_TARGETS, families: DEFAULT_FAMILIES })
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
