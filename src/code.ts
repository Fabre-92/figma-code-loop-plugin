// CÓDIGO PRINCIPAL — sandbox de Figma. Único sitio con `figma.*`. Sin DOM ni red.
import { COLOR_THEMES, importColorTokens, type ColorTheme } from './color-import'
import { importRoleTokens } from './roles-import'
import { calcScale, DEFAULT_ROLES, familiesOf, flattenColors, flattenTokens, RADIUS_FULL, SCALE_TARGETS, selectFamilies, validateRoles, type Role, type ScaleTarget, type TokenTree } from './tokens'

figma.showUI(__html__, { width: 460, height: 820 })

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

/** `Radius/full` = 999: el radio de píldora. Fijo y propio del plugin (no sale de la escala ni del manifest). */
const upsertRadiusFull = () =>
  upsertFloat('Radius', 'full', RADIUS_FULL, {
    editable: false,
    description: `Radio completo (píldora): ${RADIUS_FULL}. Valor fijo, no depende de la escala.`,
  })

/** Importa todo el árbol de tokens: una colección por grupo, una variable por token. */
async function importTokens(tree: TokenTree, colorTheme: ColorTheme, roles: Role[]) {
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
  // Radius/full siempre existe junto a Radius/1…6 (si no estaba, cuenta como nuevo).
  if (await upsertRadiusFull()) created++
  else updated++
  const collections = [...new Set([...flat.map((t) => t.collection), 'Radius'])]

  // Primitivas: las familias que usan los roles. Después, los roles como alias de esas primitivas.
  const color = await importColorTokens(figma.variables, selectFamilies(flattenColors(tree), familiesOf(roles)), colorTheme)
  const rolesResult = await importRoleTokens(figma.variables, roles, color.targets)
  const summary = roles.length
    ? `${roles.length} roles: ${roles.map((r) => `${r.name}→${r.family}`).join(', ')}`
    : 'Sin roles activos: solo se importaron los tokens numéricos.'
  return {
    created: created + color.created + rolesResult.created,
    updated: updated + color.updated + rolesResult.updated,
    collections: [...collections, ...color.collections, ...rolesResult.collections],
    notes: [summary, ...color.notes, ...rolesResult.notes],
  }
}

/** Escribe la escala calculada en <destino>/1…N. No borra variables sobrantes: avisa de ellas. */
async function applyScale(target: ScaleTarget, base: number, ratio: number, steps: number, below: number) {
  if (!(target in SCALE_TARGETS)) throw new Error(`Destino desconocido: ${target}`)
  const values = calcScale({ base, ratio, steps, below, max: SCALE_TARGETS[target].max })
  const total = values.length
  for (let i = 0; i < values.length; i++) await upsertFloat(target, String(i + 1), values[i])
  if (target === 'Radius') await upsertRadiusFull()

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
  | { type: 'import-tokens'; tokens: TokenTree; colorTheme: ColorTheme; roles: Role[] }
  | { type: 'get-defaults' }
  | { type: 'calc-scale'; target?: ScaleTarget; base: number; ratio: number; steps: number; below: number }
  | { type: 'apply-scale'; target: ScaleTarget; base: number; ratio: number; steps: number; below: number }

figma.ui.onmessage = async (msg: UiMessage) => {
  try {
    if (msg.type === 'import-tokens') {
      if (!COLOR_THEMES.includes(msg.colorTheme)) throw new Error(`Tema de color desconocido: ${msg.colorTheme}`)
      if (!Array.isArray(msg.roles) || !msg.roles.every((r) => typeof r?.name === 'string' && typeof r?.family === 'string'))
        throw new Error('Lista de roles no válida')
      validateRoles(msg.roles)
      const result = await importTokens(msg.tokens, msg.colorTheme, msg.roles)
      figma.notify(`Tokens importados: ${result.created} nuevos, ${result.updated} actualizados`)
      figma.ui.postMessage({ type: 'import-result', ...result })
    } else if (msg.type === 'get-defaults') {
      figma.ui.postMessage({ type: 'defaults', targets: SCALE_TARGETS, roles: DEFAULT_ROLES })
    } else if (msg.type === 'calc-scale') {
      // Vista previa: solo cálculo, no toca el documento.
      try {
        const max = msg.target && msg.target in SCALE_TARGETS ? SCALE_TARGETS[msg.target].max : undefined
        figma.ui.postMessage({ type: 'scale-preview', values: calcScale({ ...msg, max }) })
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
