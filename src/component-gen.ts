// Component set generator (approach B): builds the component with the Plugin API from a
// descriptor + the variables already in the document, and BINDS each visual property to its variable.
// Takes the API as a parameter (like color-import.ts) so it can be tested in Node with a fake Figma.
import { generateBlockquoteComponent, generateProgressComponent, generateSkeletonComponent } from './block-gen'
import { generateCardComponent } from './card-gen'
import { generateCheckComponent } from './check-gen'
import { generateChipComponent } from './chip-gen'
import { generateAvatarComponent, generateSpinnerComponent } from './display-gen'
import { generatePanelComponent, generateSelectContentComponent, generateTooltipComponent } from './float-gen'
import { generateMenuComponent, generateTabsComponent } from './nav-gen'
import { generateSegmentedComponent } from './segmented-gen'
import { generateSliderComponent } from './slider-gen'
import { generateSeparatorComponent, generateSurfaceComponent } from './surface-gen'
import { generateDataListComponent, generateTableComponent } from './table-gen'
import { generateTextComponent } from './text-gen'
import { expandVariants, requiredRefs, rolesFor, ROLES_LOGICAL, validateDescriptor, type VarRef } from './descriptor'

export type FigmaApi = Pick<PluginAPI, 'createComponent' | 'createText' | 'createVector' | 'createEllipse' | 'createRectangle' | 'createFrame' | 'loadFontAsync' | 'getLocalTextStylesAsync' | 'combineAsVariants' | 'variables' | 'currentPage' | 'viewport'>

/** Mark on the component set to recognize it later (regenerate, and in Phase 3 relate it to the code). */
export const CODELOOP_KEY = 'codeloop-component'

export interface GenerateResult { name: string; variants: number; roles: string[]; rolesCollection: string }

interface Resolved { variable: Variable; value: number | null }

const CORNERS = ['topLeftRadius', 'topRightRadius', 'bottomLeftRadius', 'bottomRightRadius'] as const
const GRID_GAP = 16
const GRID_PAD = 16
const PLACEHOLDER_PAINT: SolidPaint = { type: 'SOLID', color: { r: 0, g: 0, b: 0 } }

export async function generateComponentSet(api: FigmaApi, descriptor: unknown, rolesCollection: string, roles: readonly string[]): Promise<GenerateResult> {
  if ((descriptor as { kind?: string } | null)?.kind === 'text') return generateTextComponent(api, descriptor, rolesCollection, roles)
  if ((descriptor as { kind?: string } | null)?.kind === 'check') return generateCheckComponent(api, descriptor, rolesCollection, roles)
  if ((descriptor as { kind?: string } | null)?.kind === 'slider') return generateSliderComponent(api, descriptor, rolesCollection, roles)
  if ((descriptor as { kind?: string } | null)?.kind === 'segmented') return generateSegmentedComponent(api, descriptor, rolesCollection)
  if ((descriptor as { kind?: string } | null)?.kind === 'card') return generateCardComponent(api, descriptor, rolesCollection, roles)
  if ((descriptor as { kind?: string } | null)?.kind === 'chip') return generateChipComponent(api, descriptor, rolesCollection, roles)
  if ((descriptor as { kind?: string } | null)?.kind === 'surface') return generateSurfaceComponent(api, descriptor, rolesCollection)
  if ((descriptor as { kind?: string } | null)?.kind === 'separator') return generateSeparatorComponent(api, descriptor, rolesCollection, roles)
  if ((descriptor as { kind?: string } | null)?.kind === 'avatar') return generateAvatarComponent(api, descriptor, rolesCollection, roles)
  if ((descriptor as { kind?: string } | null)?.kind === 'spinner') return generateSpinnerComponent(api, descriptor, rolesCollection)
  if ((descriptor as { kind?: string } | null)?.kind === 'skeleton') return generateSkeletonComponent(api, descriptor, rolesCollection)
  if ((descriptor as { kind?: string } | null)?.kind === 'progress') return generateProgressComponent(api, descriptor, rolesCollection, roles)
  if ((descriptor as { kind?: string } | null)?.kind === 'blockquote') return generateBlockquoteComponent(api, descriptor, rolesCollection, roles)
  if ((descriptor as { kind?: string } | null)?.kind === 'data-list') return generateDataListComponent(api, descriptor, rolesCollection)
  if ((descriptor as { kind?: string } | null)?.kind === 'table') return generateTableComponent(api, descriptor, rolesCollection)
  if ((descriptor as { kind?: string } | null)?.kind === 'tabs') return generateTabsComponent(api, descriptor, rolesCollection, roles)
  if ((descriptor as { kind?: string } | null)?.kind === 'menu') return generateMenuComponent(api, descriptor, rolesCollection, roles)
  if (['dialog', 'popover', 'hover-card'].includes((descriptor as { kind?: string } | null)?.kind ?? '')) return generatePanelComponent(api, descriptor, rolesCollection)
  if ((descriptor as { kind?: string } | null)?.kind === 'tooltip') return generateTooltipComponent(api, descriptor, rolesCollection)
  if ((descriptor as { kind?: string } | null)?.kind === 'select-content') return generateSelectContentComponent(api, descriptor, rolesCollection, roles)
  validateDescriptor(descriptor)
  const d = descriptor
  const plans = expandVariants(d, roles)
  roles = rolesFor(d, roles) // the ones actually generated (the descriptor can limit them)

  // 1) Variables available in the document, indexed by "Collection:name".
  const collections = await api.variables.getLocalVariableCollectionsAsync()
  const variables = [...(await api.variables.getLocalVariablesAsync('FLOAT')), ...(await api.variables.getLocalVariablesAsync('COLOR'))]
  const index = new Map<string, Resolved>()
  for (const col of collections)
    for (const v of variables) {
      if (v.variableCollectionId !== col.id) continue
      const raw = v.valuesByMode[col.modes[0].modeId]
      index.set(`${col.name}:${v.name}`, { variable: v, value: typeof raw === 'number' ? raw : null })
    }
  const physical = (r: VarRef) => `${r.collection === ROLES_LOGICAL ? rolesCollection : r.collection}:${r.name}`

  // 2) All or nothing: if any variable is missing, say so BEFORE creating a single node.
  const missing = requiredRefs(plans).map(physical).filter((k) => !index.has(k)).map((k) => k.replace(':', '/'))
  if (missing.length)
    throw new Error(`${missing.length} variables are missing: ${missing.slice(0, 10).join(', ')}${missing.length > 10 ? '…' : ''}. Import the tokens and apply the scale before generating.`)
  const get = (r: VarRef) => index.get(physical(r))!

  // Text styles: also all or nothing (missing ones are listed before creating a single node).
  const textStyles = new Map((await api.getLocalTextStylesAsync()).map((st) => [st.name, st]))
  const missingStyles = [...new Set(plans.map((p) => p.textStyle).filter(Boolean))].filter((n) => !textStyles.has(n))
  if (missingStyles.length) throw new Error(`Missing text styles: ${missingStyles.join(', ')}. Click "Generate text styles" first.`)

  // 3) An already generated component is not overwritten (it may have instances in use): delete it by hand.
  const existing = api.currentPage.findOne((n) => n.type === 'COMPONENT_SET' && n.getPluginData(CODELOOP_KEY) === d.name)
  if (existing) throw new Error(`A "${d.name}" component was already generated on this page ("${existing.name}"). Delete it to generate it again.`)

  const font = d.iconOnly ? null : { family: d.text.fontFamily, style: d.text.fontStyle }
  if (font) await api.loadFontAsync(font)

  // 4) One variant = one component with auto layout, everything bound to variables.
  const components: ComponentNode[] = []
  const bound: { text: TextNode; property: string; characters: string }[] = []
  for (const p of plans) {
    const c = api.createComponent()
    c.name = p.name
    c.layoutMode = 'HORIZONTAL'
    c.primaryAxisSizingMode = d.width ? 'FIXED' : 'AUTO' // fixed width, or hugging the text
    const heightPx = d.sizes[p.size].heightPx
    c.counterAxisSizingMode = p.height || heightPx ? 'FIXED' : 'AUTO' // height bound to a variable, fixed, or hugging content
    c.primaryAxisAlignItems = d.icon === 'chevron-down' ? 'SPACE_BETWEEN' : d.width ? 'MIN' : 'CENTER'
    c.counterAxisAlignItems = d.multiline ? 'MIN' : 'CENTER'

    if (p.height) {
      const height = get(p.height)
      c.resizeWithoutConstraints(d.width ?? 1, height.value ?? 32)
      c.setBoundVariable('height', height.variable)
    } else if (heightPx) c.resizeWithoutConstraints(d.width ?? c.width, heightPx)
    else if (d.width) {
      c.resizeWithoutConstraints(d.width, c.height)
      c.counterAxisSizingMode = 'AUTO' // resizing fixes the height: set it to hug the content again
    }
    if (d.iconOnly) {
      c.primaryAxisSizingMode = 'FIXED'
      c.setBoundVariable('width', get(p.height!).variable) // square
    } else {
      c.setBoundVariable('paddingLeft', get(p.paddingX).variable)
      c.setBoundVariable('paddingRight', get(p.paddingX).variable)
      if (p.paddingY) {
        c.setBoundVariable('paddingTop', get(p.paddingY).variable)
        c.setBoundVariable('paddingBottom', get(p.paddingY).variable)
      }
      c.setBoundVariable('itemSpacing', get(p.gap).variable)
    }
    for (const corner of CORNERS) c.setBoundVariable(corner, get(p.radius).variable)
    // Fill and/or border (outline only has a border); the border goes inside, like the Radix inset.
    c.fills = p.fill ? [api.variables.setBoundVariableForPaint(PLACEHOLDER_PAINT, 'color', get(p.fill).variable)] : []
    if (p.stroke) {
      c.strokes = [api.variables.setBoundVariableForPaint(PLACEHOLDER_PAINT, 'color', get(p.stroke).variable)]
      c.strokeWeight = p.strokeWeight
      c.strokeAlign = p.strokeAlign
    }

    const ink = () => api.variables.setBoundVariableForPaint(PLACEHOLDER_PAINT, 'color', get(p.text).variable)
    if (d.icon === 'info') c.appendChild(infoIcon(api, ink))
    if (font) {
      const text = api.createText()
      text.fontName = font
      const content = (p.state && d.text.byState?.[p.state]) || d.text
      text.characters = content.characters
      await text.setTextStyleIdAsync(textStyles.get(p.textStyle)!.id) // size, line height, spacing and weight bound to variables
      text.fills = [api.variables.setBoundVariableForPaint(PLACEHOLDER_PAINT, 'color', get(p.text).variable)]
      c.appendChild(text)
      if (d.multiline) {
        text.layoutSizingHorizontal = 'FILL' // only possible after adding it to the auto layout
        text.textAutoResize = 'HEIGHT'
      }
      if (content.property) bound.push({ text, property: content.property, characters: content.characters })
    }
    if (d.icon === 'chevron-down') stroked(api, c, 'Chevron', 'M 0 0 L 4 4 L 8 0', ink())
    if (d.icon === 'plus') {
      const k = { '1': 10, '2': 12, '3': 14 }[p.size] ?? 12
      stroked(api, c, 'Icon', `M ${k / 2} 0 L ${k / 2} ${k} M 0 ${k / 2} L ${k} ${k / 2}`, ink())
    }
    components.push(c)
  }

  // 5) Combine them: Figma creates the variant properties from the names ("Variant=solid, Size=2, Color=primary").
  const set = api.combineAsVariants(components, api.currentPage)
  set.name = d.name
  set.setPluginData(CODELOOP_KEY, d.name)
  const keys = new Map<string, string>()
  for (const b of bound) {
    let key = keys.get(b.property)
    if (!key) keys.set(b.property, (key = set.addComponentProperty(b.property, 'TEXT', b.characters)))
    b.text.componentPropertyReferences = { characters: key }
  }

  // 6) Grid: one column per role, one row per variant × size.
  const cols = roles.length * (d.props.state?.values.length ?? 1) // states and roles in columns; variant × size in rows
  layoutGrid(set, plans.map((p) => p.name), cols)
  api.viewport.scrollAndZoomIntoView([set])

  return { name: d.name, variants: plans.length, roles: [...roles], rolesCollection }
}

/** Stroke-only vector (chevron, plus…) inside `parent`. */
function stroked(api: FigmaApi, parent: ComponentNode | FrameNode, name: string, data: string, paint: SolidPaint) {
  const v = api.createVector()
  v.name = name
  parent.appendChild(v)
  v.vectorPaths = [{ windingRule: 'NONE', data }]
  v.fills = []
  v.strokes = [paint]
  v.strokeWeight = 1.5
  v.strokeCap = 'ROUND'
  v.strokeJoin = 'ROUND'
  return v
}

/** 16 px ⓘ icon: circle, stem and dot, all in the text color. */
function infoIcon(api: FigmaApi, ink: () => SolidPaint) {
  const icon = api.createFrame()
  icon.name = 'Icon'
  icon.resize(16, 16)
  icon.fills = []
  icon.clipsContent = false
  const ring = api.createEllipse()
  icon.appendChild(ring)
  ring.resize(14, 14)
  ring.x = ring.y = 1
  ring.fills = []
  ring.strokes = [ink()]
  ring.strokeWeight = 1.5
  const stem = stroked(api, icon, 'Stem', 'M 0 0 L 0 4', ink())
  stem.x = 8
  stem.y = 7.5
  const dot = api.createEllipse()
  icon.appendChild(dot)
  dot.resize(2, 2)
  dot.x = 7
  dot.y = 4
  dot.fills = [ink()]
  return icon
}

/** Lays the variants out in a grid, in the order of `names`, and resizes the set. */
export function layoutGrid(set: ComponentSetNode, names: readonly string[], cols: number) {
  const byName = new Map(set.children.map((ch) => [ch.name, ch as ComponentNode]))
  const nodes = names.map((n) => byName.get(n)!)
  const colW = Array.from({ length: cols }, () => 0)
  const rowH = Array.from({ length: Math.ceil(nodes.length / cols) }, () => 0)
  nodes.forEach((c, i) => {
    colW[i % cols] = Math.max(colW[i % cols], c.width)
    rowH[Math.floor(i / cols)] = Math.max(rowH[Math.floor(i / cols)], c.height)
  })
  const offset = (sizes: number[], i: number) => GRID_PAD + sizes.slice(0, i).reduce((a, v) => a + v + GRID_GAP, 0)
  nodes.forEach((c, i) => {
    c.x = offset(colW, i % cols)
    c.y = offset(rowH, Math.floor(i / cols))
  })
  set.resizeWithoutConstraints(offset(colW, colW.length) - GRID_GAP + GRID_PAD, offset(rowH, rowH.length) - GRID_GAP + GRID_PAD)
}
