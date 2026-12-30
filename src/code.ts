// CÓDIGO PRINCIPAL — sandbox de Figma. Único sitio con `figma.*`. Sin DOM ni red.
import { COLOR_THEMES, importColorTokens, type ColorTheme } from './color-import'
import { CODELOOP_KEY, generateComponentSet } from './component-gen'
import { computeDiff } from './diff'
import { readFigmaState } from './figma-state'
import { nextPosition } from './placement'
import { importRoleTokens } from './roles-import'
import { generateTextStyles, importTypography } from './typography-import'
import { calcMasterScale, DEFAULT_ROLES, familiesOf, flattenColors, flattenTokens, RADIUS_FULL, SCALE_DEFAULTS, selectFamilies, validateRoles, type MasterScaleInput, type Role, type TokenTree } from './tokens'

figma.showUI(__html__, { width: 460, height: 900 })

/** Coloca el componente recién creado en la rejilla de 4 por fila (ver placement.ts). */
function placeInGrid(name: string) {
  const set = figma.currentPage.children.find((n) => n.type === 'COMPONENT_SET' && n.getPluginData(CODELOOP_KEY) === name)
  if (!set) return
  const rest = figma.currentPage.children.filter((n) => n !== set)
  const generated = rest.filter((n) => n.type === 'COMPONENT_SET' && n.getPluginData(CODELOOP_KEY) !== '')
  const { x, y } = nextPosition(generated, rest)
  set.x = x
  set.y = y
  figma.viewport.scrollAndZoomIntoView([set])
}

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

  const typography = await importTypography(figma, tree)

  // Primitivas: las familias que usan los roles. Después, los roles como alias de esas primitivas.
  const color = await importColorTokens(figma.variables, selectFamilies(flattenColors(tree), familiesOf(roles)), colorTheme)
  const rolesResult = await importRoleTokens(figma.variables, roles, color.targets)
  const summary = roles.length
    ? `${roles.length} roles: ${roles.map((r) => `${r.name}→${r.family}`).join(', ')}`
    : 'Sin roles activos: solo se importaron los tokens numéricos.'
  return {
    created: created + typography.created + color.created + rolesResult.created,
    updated: updated + typography.updated + color.updated + rolesResult.updated,
    collections: [...collections, ...typography.collections, ...color.collections, ...rolesResult.collections],
    notes: [summary, ...typography.notes, ...color.notes, ...rolesResult.notes],
  }
}

/** Escribe <colección>/1…N. No borra sobrantes (pueden estar en uso): devuelve cuáles quedaron por encima. */
async function writeScale(collection: 'Radius' | 'Space', values: number[]) {
  for (let i = 0; i < values.length; i++) await upsertFloat(collection, String(i + 1), values[i])
  const collections = await figma.variables.getLocalVariableCollectionsAsync()
  const col = collections.find((c) => c.name === collection)
  const all = await figma.variables.getLocalVariablesAsync('FLOAT')
  return all
    .filter((v) => col && v.variableCollectionId === col.id && /^\d+$/.test(v.name) && Number(v.name) > values.length)
    .map((v) => v.name)
}

/** Escala maestra: una base y una escala escriben Radius (+ full) y Space. Valida todo antes de escribir. */
async function applyMasterScale(input: MasterScaleInput) {
  const { radius, space } = calcMasterScale(input)
  const leftoverRadius = await writeScale('Radius', radius)
  await upsertRadiusFull()
  const leftoverSpace = await writeScale('Space', space)
  return { radius, space, leftover: { Radius: leftoverRadius, Space: leftoverSpace } }
}

type UiMessage =
  | { type: 'import-tokens'; tokens: TokenTree; colorTheme: ColorTheme; roles: Role[] }
  | { type: 'get-defaults' }
  | { type: 'list-collections' }
  | { type: 'generate-text-styles' }
  | { type: 'diff-request'; tokens: TokenTree }
  | { type: 'generate-component'; descriptor: unknown; rolesCollection: string; roles: string[] }
  | ({ type: 'calc-scale' } & MasterScaleInput)
  | ({ type: 'apply-scale' } & MasterScaleInput)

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
      figma.ui.postMessage({ type: 'defaults', scale: SCALE_DEFAULTS, roles: DEFAULT_ROLES })
    } else if (msg.type === 'list-collections') {
      // Colecciones de roles que existen en el documento (Roles, Roles Light, Roles Dark): el generador usa una.
      const cols = await figma.variables.getLocalVariableCollectionsAsync()
      figma.ui.postMessage({ type: 'collections', rolesCollections: cols.map((c) => c.name).filter((n) => /^Roles( |$)/.test(n)) })
    } else if (msg.type === 'diff-request') {
      // Solo lectura: no toca el documento. Compara lo editable de Figma con el manifest del repo.
      try {
        const { state, warnings } = await readFigmaState(figma, msg.tokens)
        const d = computeDiff(msg.tokens, state)
        figma.ui.postMessage({ type: 'diff-result', changes: d.changes, warnings: [...warnings, ...d.warnings], checked: d.checked })
      } catch (e) {
        figma.ui.postMessage({ type: 'diff-error', message: e instanceof Error ? e.message : String(e) })
      }
    } else if (msg.type === 'generate-text-styles') {
      try {
        const r = await generateTextStyles(figma)
        figma.notify(`Estilos de texto: ${r.created} nuevos, ${r.updated} actualizados`)
        figma.ui.postMessage({ type: 'text-styles-generated', ...r })
      } catch (e) {
        figma.ui.postMessage({ type: 'text-styles-error', message: e instanceof Error ? e.message : String(e) })
      }
    } else if (msg.type === 'generate-component') {
      try {
        if (typeof msg.rolesCollection !== 'string' || !Array.isArray(msg.roles) || !msg.roles.every((r) => typeof r === 'string'))
          throw new Error('Petición de generación no válida')
        const r = await generateComponentSet(figma, msg.descriptor, msg.rolesCollection, msg.roles)
        placeInGrid(r.name)
        figma.notify(`${r.name} generado: ${r.variants} variantes`)
        figma.ui.postMessage({ type: 'component-generated', ...r })
      } catch (e) {
        figma.ui.postMessage({ type: 'component-error', message: e instanceof Error ? e.message : String(e) })
      }
    } else if (msg.type === 'calc-scale') {
      // Vista previa: solo cálculo, no toca el documento.
      try {
        figma.ui.postMessage({ type: 'scale-preview', ...calcMasterScale(msg) })
      } catch (e) {
        figma.ui.postMessage({ type: 'scale-preview', error: e instanceof Error ? e.message : String(e) })
      }
    } else if (msg.type === 'apply-scale') {
      const r = await applyMasterScale(msg)
      figma.notify(`Escala aplicada. Radius: ${r.radius.join(', ')} (+ full) · Space: ${r.space.join(', ')}`)
      figma.ui.postMessage({ type: 'scale-applied', ...r })
    }
  } catch (e) {
    figma.ui.postMessage({ type: 'error', message: e instanceof Error ? e.message : String(e) })
  }
}
