// CÓDIGO PRINCIPAL — sandbox de Figma. Único sitio con `figma.*`. Sin DOM ni red.
import { calcScale, flattenTokens, type TokenTree } from './tokens'

figma.showUI(__html__, { width: 340, height: 440 })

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
  return { created, updated, collections: [...new Set(flat.map((t) => t.collection))] }
}

/** Escribe la escala calculada en Radius/1…6. */
async function applyRadiusScale(base: number, ratio: number) {
  const values = calcScale({ base, ratio })
  for (let i = 0; i < values.length; i++) await upsertFloat('Radius', String(i + 1), values[i])
  return values
}

type UiMessage =
  | { type: 'import-tokens'; tokens: TokenTree }
  | { type: 'calc-scale'; base: number; ratio: number }
  | { type: 'apply-radius-scale'; base: number; ratio: number }

figma.ui.onmessage = async (msg: UiMessage) => {
  try {
    if (msg.type === 'import-tokens') {
      const result = await importTokens(msg.tokens)
      figma.notify(`Tokens importados: ${result.created} nuevos, ${result.updated} actualizados`)
      figma.ui.postMessage({ type: 'import-result', ...result })
    } else if (msg.type === 'calc-scale') {
      // Vista previa: solo cálculo, no toca el documento.
      try {
        figma.ui.postMessage({ type: 'scale-preview', values: calcScale(msg) })
      } catch (e) {
        figma.ui.postMessage({ type: 'scale-preview', error: e instanceof Error ? e.message : String(e) })
      }
    } else if (msg.type === 'apply-radius-scale') {
      const values = await applyRadiusScale(msg.base, msg.ratio)
      figma.notify(`Escala de radius aplicada: ${values.join(', ')}`)
      figma.ui.postMessage({ type: 'scale-applied', values })
    }
  } catch (e) {
    figma.ui.postMessage({ type: 'error', message: e instanceof Error ? e.message : String(e) })
  }
}
