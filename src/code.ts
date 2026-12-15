// CÓDIGO PRINCIPAL — sandbox de Figma. Único sitio con `figma.*`. Sin DOM ni red.
import { flattenTokens, type TokenTree } from './tokens'

figma.showUI(__html__, { width: 340, height: 320 })

type UiMessage = { type: 'import-tokens'; tokens: TokenTree }

/** Crea o actualiza una colección por grupo y una variable FLOAT por token. */
async function importTokens(tree: TokenTree) {
  const flat = flattenTokens(tree)
  const collections = await figma.variables.getLocalVariableCollectionsAsync()
  const variables = await figma.variables.getLocalVariablesAsync('FLOAT')
  let created = 0
  let updated = 0

  for (const token of flat) {
    // 1) colección (si no existe, se crea con un único modo "Default")
    let collection = collections.find((c) => c.name === token.collection)
    if (!collection) {
      collection = figma.variables.createVariableCollection(token.collection)
      collection.renameMode(collection.modes[0].modeId, 'Default')
      collections.push(collection)
    }

    // 2) variable (idempotente: se busca por colección + nombre)
    const id = collection.id
    let variable = variables.find((v) => v.variableCollectionId === id && v.name === token.name)
    if (variable) {
      updated++
    } else {
      variable = figma.variables.createVariable(token.name, collection, 'FLOAT')
      variables.push(variable)
      created++
    }

    // 3) valor, descripción y vínculo con el código
    variable.setValueForMode(collection.modes[0].modeId, token.value)
    variable.description = token.description ?? ''
    if (token.cssVar) variable.setPluginData('cssVar', token.cssVar)
    variable.setPluginData('editable', String(token.editable))
    // Los derivados de radius solo tienen sentido como radio de esquina.
    if (token.collection === 'Radius' && !token.editable) variable.scopes = ['CORNER_RADIUS']
  }

  return { created, updated, collections: [...new Set(flat.map((t) => t.collection))] }
}

figma.ui.onmessage = async (msg: UiMessage) => {
  if (msg.type !== 'import-tokens') return
  try {
    const result = await importTokens(msg.tokens)
    figma.notify(`Tokens importados: ${result.created} nuevos, ${result.updated} actualizados`)
    figma.ui.postMessage({ type: 'import-result', ...result })
  } catch (e) {
    figma.ui.postMessage({ type: 'error', message: e instanceof Error ? e.message : String(e) })
  }
}
