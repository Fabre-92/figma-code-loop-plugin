// Card (superficie con título y descripción, solo neutra) y Separator (línea de 1 px).
import { CODELOOP_KEY, layoutGrid, type FigmaApi, type GenerateResult } from './component-gen'
import { parseRef, rolesFor, type ComponentDescriptor } from './descriptor'

export interface SurfaceDescriptor {
  name: string
  kind: 'surface'
  props: { variant: { values: string[] }; size: { values: string[] } }
  width: number
  fontFamily: string
  sizes: Record<string, { padding: string; gap: string; radius: string; textStyle: string }>
  variants: Record<string, { fill?: string; stroke?: string }>
  colors: { title: string; description: string }
}
export interface SeparatorDescriptor {
  name: string
  kind: 'separator'
  props: { orientation: { values: string[] }; size: { values: string[] }; color: { only?: string[] } }
  lengths: Record<string, number>
  color: string
}

const CORNERS = ['topLeftRadius', 'topRightRadius', 'bottomLeftRadius', 'bottomRightRadius'] as const
const PADDINGS = ['paddingLeft', 'paddingRight', 'paddingTop', 'paddingBottom'] as const

async function variableIndex(api: FigmaApi) {
  const collections = await api.variables.getLocalVariableCollectionsAsync()
  const all = [...(await api.variables.getLocalVariablesAsync('FLOAT')), ...(await api.variables.getLocalVariablesAsync('COLOR'))]
  const index = new Map<string, Variable>()
  for (const col of collections) for (const v of all) if (v.variableCollectionId === col.id) index.set(`${col.name}/${v.name}`, v)
  return index
}
function assertAll(index: Map<string, Variable>, needed: string[]) {
  const missing = [...new Set(needed)].filter((k) => !index.has(k))
  if (missing.length) throw new Error(`Faltan variables: ${missing.slice(0, 8).join(', ')}. Importa los tokens y aplica la escala antes de generar.`)
}
function assertNew(api: FigmaApi, name: string) {
  const existing = api.currentPage.findOne((n) => n.type === 'COMPONENT_SET' && n.getPluginData(CODELOOP_KEY) === name)
  if (existing) throw new Error(`Ya existe un componente "${name}" generado en esta página ("${existing.name}"). Bórralo para volver a generarlo.`)
}
const painter = (api: FigmaApi, index: Map<string, Variable>, collection: string) => (name: string) =>
  api.variables.setBoundVariableForPaint({ type: 'SOLID', color: { r: 0, g: 0, b: 0 } }, 'color', index.get(`${collection}/${name}`)!)

export async function generateSurfaceComponent(api: FigmaApi, descriptor: unknown, rolesCollection: string): Promise<GenerateResult> {
  const d = descriptor as SurfaceDescriptor
  if (!d?.name || !d.width || !d.fontFamily || !d.colors || !d.props?.variant?.values?.length || !d.props.size?.values?.length)
    throw new Error('Descriptor de superficie no válido: faltan name, width, fontFamily, colors o props')
  const plans = d.props.variant.values.flatMap((variant) => d.props.size.values.map((size) => {
    const s = d.sizes[size]
    const look = d.variants[variant]
    if (!s || !look) throw new Error(`Descriptor de ${d.name}: falta variants.${variant} o sizes.${size}`)
    return { name: `Variant=${variant}, Size=${size}`, look, padding: parseRef(s.padding), gap: parseRef(s.gap), radius: parseRef(s.radius), textStyle: s.textStyle }
  }))
  const index = await variableIndex(api)
  assertAll(index, plans.flatMap((p) => [
    ...[p.padding, p.gap, p.radius].map((r) => `${r.collection}/${r.name}`),
    ...[p.look.fill, p.look.stroke, d.colors.title, d.colors.description].filter((n): n is string => !!n).map((n) => `${rolesCollection}/${n}`),
  ]))
  const styles = new Map((await api.getLocalTextStylesAsync()).map((s) => [s.name, s]))
  const noStyle = [...new Set(plans.flatMap((p) => [`${p.textStyle}/Medium`, `${p.textStyle}/Regular`]))].filter((n) => !styles.has(n))
  if (noStyle.length) throw new Error(`Faltan estilos de texto: ${noStyle.join(', ')}. Pulsa antes "Generar estilos de texto".`)
  assertNew(api, d.name)
  for (const style of ['Regular', 'Medium']) await api.loadFontAsync({ family: d.fontFamily, style })

  const paint = painter(api, index, rolesCollection)
  const texts: { text: TextNode; property: 'Title' | 'Description' }[] = []
  const defaults = { Title: 'Título', Description: 'Descripción de la tarjeta' }
  const components: ComponentNode[] = []
  for (const p of plans) {
    const variable = (r: { collection: string; name: string }) => index.get(`${r.collection}/${r.name}`)!
    const c = api.createComponent()
    c.name = p.name
    c.layoutMode = 'VERTICAL'
    c.resizeWithoutConstraints(d.width, 64)
    c.primaryAxisSizingMode = 'AUTO' // tras redimensionar: la altura la dicta el texto
    c.counterAxisSizingMode = 'FIXED'
    for (const k of PADDINGS) c.setBoundVariable(k, variable(p.padding))
    c.setBoundVariable('itemSpacing', variable(p.gap))
    for (const corner of CORNERS) c.setBoundVariable(corner, variable(p.radius))
    c.fills = p.look.fill ? [paint(p.look.fill)] : []
    if (p.look.stroke) {
      c.strokes = [paint(p.look.stroke)]
      c.strokeWeight = 1
      c.strokeAlign = 'INSIDE'
    }
    for (const [property, style, color] of [['Title', 'Medium', d.colors.title], ['Description', 'Regular', d.colors.description]] as const) {
      const text = api.createText()
      text.name = property
      text.fontName = { family: d.fontFamily, style }
      text.characters = defaults[property]
      await text.setTextStyleIdAsync(styles.get(`${p.textStyle}/${style}`)!.id)
      text.fills = [paint(color)]
      c.appendChild(text)
      text.layoutSizingHorizontal = 'FILL'
      text.textAutoResize = 'HEIGHT'
      texts.push({ text, property })
    }
    components.push(c)
  }
  const set = api.combineAsVariants(components, api.currentPage)
  set.name = d.name
  set.setPluginData(CODELOOP_KEY, d.name)
  const keys = { Title: set.addComponentProperty('Title', 'TEXT', defaults.Title), Description: set.addComponentProperty('Description', 'TEXT', defaults.Description) }
  for (const t of texts) t.text.componentPropertyReferences = { characters: keys[t.property] }
  layoutGrid(set, plans.map((p) => p.name), d.props.size.values.length)
  api.viewport.scrollAndZoomIntoView([set])
  return { name: d.name, variants: plans.length, roles: ['neutral'], rolesCollection }
}

export async function generateSeparatorComponent(api: FigmaApi, descriptor: unknown, rolesCollection: string, activeRoles: readonly string[]): Promise<GenerateResult> {
  const d = descriptor as SeparatorDescriptor
  if (!d?.name || !d.color || !d.lengths || !d.props?.orientation?.values?.length || !d.props.size?.values?.length)
    throw new Error('Descriptor de separador no válido: faltan name, color, lengths o props')
  const roles = rolesFor(d as unknown as ComponentDescriptor, activeRoles)
  const plans = d.props.orientation.values.flatMap((orientation) => d.props.size.values.flatMap((size) => roles.map((role) => {
    const length = d.lengths[size]
    if (!length) throw new Error(`Descriptor de ${d.name}: falta lengths.${size}`)
    return { name: `Orientation=${orientation}, Size=${size}, Color=${role}`, vertical: orientation === 'vertical', length, color: parseRef(d.color, role).name }
  })))
  const index = await variableIndex(api)
  assertAll(index, plans.map((p) => `${rolesCollection}/${p.color}`))
  assertNew(api, d.name)

  const paint = painter(api, index, rolesCollection)
  const components = plans.map((p) => {
    const c = api.createComponent()
    c.name = p.name
    c.resizeWithoutConstraints(p.vertical ? 1 : p.length, p.vertical ? p.length : 1)
    c.fills = [paint(p.color)]
    return c
  })
  const set = api.combineAsVariants(components, api.currentPage)
  set.name = d.name
  set.setPluginData(CODELOOP_KEY, d.name)
  layoutGrid(set, plans.map((p) => p.name), d.props.size.values.length * roles.length)
  api.viewport.scrollAndZoomIntoView([set])
  return { name: d.name, variants: plans.length, roles, rolesCollection }
}
