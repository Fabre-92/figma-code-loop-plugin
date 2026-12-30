// MAIN CODE — Figma sandbox. The only place with `figma.*`. No DOM and no network.
import { COLOR_THEMES, importColorTokens, type ColorTheme } from './color-import'
import { CODELOOP_KEY, generateComponentSet } from './component-gen'
import { computeDiff } from './diff'
import { readFigmaState } from './figma-state'
import { nextPosition } from './placement'
import { importRoleTokens } from './roles-import'
import { generateTextStyles, importTypography } from './typography-import'
import { calcMasterScale, DEFAULT_ROLES, familiesOf, flattenColors, flattenTokens, RADIUS_FULL, SCALE_DEFAULTS, selectFamilies, validateRoles, type MasterScaleInput, type Role, type TokenTree } from './tokens'

figma.showUI(__html__, { width: 460, height: 900 })

/** Places the newly created component in the 4-per-row grid (see placement.ts). */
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

/** Creates or updates (idempotent) a FLOAT variable in a collection, creating it if needed. */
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
  // Values derived from radius only make sense as a corner radius.
  if (isNew && collectionName === 'Radius' && name !== 'factor') variable.scopes = ['CORNER_RADIUS']
  return isNew
}

/** `Radius/full` = 999: the pill radius. Fixed and owned by the plugin (not from the scale or the manifest). */
const upsertRadiusFull = () =>
  upsertFloat('Radius', 'full', RADIUS_FULL, {
    editable: false,
    description: `Full radius (pill): ${RADIUS_FULL}. Fixed value, independent of the scale.`,
  })

/** Imports the whole token tree: one collection per group, one variable per token. */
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
  // Radius/full always exists alongside Radius/1…6 (if it wasn't there, it counts as new).
  if (await upsertRadiusFull()) created++
  else updated++
  const collections = [...new Set([...flat.map((t) => t.collection), 'Radius'])]

  const typography = await importTypography(figma, tree)

  // Primitives: the families the roles use. Then the roles as aliases of those primitives.
  const color = await importColorTokens(figma.variables, selectFamilies(flattenColors(tree), familiesOf(roles)), colorTheme)
  const rolesResult = await importRoleTokens(figma.variables, roles, color.targets)
  const summary = roles.length
    ? `${roles.length} roles: ${roles.map((r) => `${r.name}→${r.family}`).join(', ')}`
    : 'No active roles: only the numeric tokens were imported.'
  return {
    created: created + typography.created + color.created + rolesResult.created,
    updated: updated + typography.updated + color.updated + rolesResult.updated,
    collections: [...collections, ...typography.collections, ...color.collections, ...rolesResult.collections],
    notes: [summary, ...typography.notes, ...color.notes, ...rolesResult.notes],
  }
}

/** Writes <collection>/1…N. Does not delete extras (they may be in use): returns which ones are left above. */
async function writeScale(collection: 'Radius' | 'Space', values: number[]) {
  for (let i = 0; i < values.length; i++) await upsertFloat(collection, String(i + 1), values[i])
  const collections = await figma.variables.getLocalVariableCollectionsAsync()
  const col = collections.find((c) => c.name === collection)
  const all = await figma.variables.getLocalVariablesAsync('FLOAT')
  return all
    .filter((v) => col && v.variableCollectionId === col.id && /^\d+$/.test(v.name) && Number(v.name) > values.length)
    .map((v) => v.name)
}

/** Master scale: one base and one ratio write Radius (+ full) and Space. Validates everything before writing. */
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
      if (!COLOR_THEMES.includes(msg.colorTheme)) throw new Error(`Unknown color theme: ${msg.colorTheme}`)
      if (!Array.isArray(msg.roles) || !msg.roles.every((r) => typeof r?.name === 'string' && typeof r?.family === 'string'))
        throw new Error('Invalid role list')
      validateRoles(msg.roles)
      const result = await importTokens(msg.tokens, msg.colorTheme, msg.roles)
      figma.notify(`Tokens imported: ${result.created} new, ${result.updated} updated`)
      figma.ui.postMessage({ type: 'import-result', ...result })
    } else if (msg.type === 'get-defaults') {
      figma.ui.postMessage({ type: 'defaults', scale: SCALE_DEFAULTS, roles: DEFAULT_ROLES })
    } else if (msg.type === 'list-collections') {
      // Role collections that exist in the document (Roles, Roles Light, Roles Dark): the generator uses one.
      const cols = await figma.variables.getLocalVariableCollectionsAsync()
      figma.ui.postMessage({ type: 'collections', rolesCollections: cols.map((c) => c.name).filter((n) => /^Roles( |$)/.test(n)) })
    } else if (msg.type === 'diff-request') {
      // Read-only: does not touch the document. Compares the editable values in Figma with the repo manifest.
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
        figma.notify(`Text styles: ${r.created} new, ${r.updated} updated`)
        figma.ui.postMessage({ type: 'text-styles-generated', ...r })
      } catch (e) {
        figma.ui.postMessage({ type: 'text-styles-error', message: e instanceof Error ? e.message : String(e) })
      }
    } else if (msg.type === 'generate-component') {
      try {
        if (typeof msg.rolesCollection !== 'string' || !Array.isArray(msg.roles) || !msg.roles.every((r) => typeof r === 'string'))
          throw new Error('Invalid generation request')
        const r = await generateComponentSet(figma, msg.descriptor, msg.rolesCollection, msg.roles)
        placeInGrid(r.name)
        figma.notify(`${r.name} generated: ${r.variants} variants`)
        figma.ui.postMessage({ type: 'component-generated', ...r })
      } catch (e) {
        figma.ui.postMessage({ type: 'component-error', message: e instanceof Error ? e.message : String(e) })
      }
    } else if (msg.type === 'calc-scale') {
      // Preview: calculation only, does not touch the document.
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
