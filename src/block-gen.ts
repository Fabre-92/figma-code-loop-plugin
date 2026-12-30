// Skeleton (bloque gris de carga), Progress (barra con valor) y Blockquote (cita con barra lateral).
import { CODELOOP_KEY, layoutGrid, type FigmaApi, type GenerateResult } from './component-gen'
import { parseRef, rolesFor, type ComponentDescriptor } from './descriptor'

export interface SkeletonDescriptor {
  name: string
  kind: 'skeleton'
  props: { shape: { values: string[] }; size: { values: string[] } }
  shapes: Record<string, Record<string, [number, number]>>
  color: string
}
export interface ProgressDescriptor {
  name: string
  kind: 'progress'
  props: { variant: { values: string[] }; size: { values: string[] }; value: { values: string[] }; color: { only?: string[] } }
  width: number
  heights: Record<string, number>
  track: string
  variants: Record<string, { range: string }>
}
export interface BlockquoteDescriptor {
  name: string
  kind: 'blockquote'
  props: { size: { values: string[] }; color: { only?: string[] } }
  width: number
  barWidth: number
  text: { characters: string; fontFamily: string }
  sizes: Record<string, { padding: string; textStyle: string }>
  bar: string
  color: string
}

async function colorsOf(api: FigmaApi, collection: string, needed: string[]) {
  const col = (await api.variables.getLocalVariableCollectionsAsync()).find((c) => c.name === collection)
  const colors = new Map((await api.variables.getLocalVariablesAsync('COLOR')).filter((v) => v.variableCollectionId === col?.id).map((v) => [v.name, v]))
  const missing = [...new Set(needed)].filter((n) => !colors.has(n))
  if (missing.length) throw new Error(`Faltan variables en «${collection}»: ${missing.join(', ')}. Importa los tokens antes de generar.`)
  return (name: string) => api.variables.setBoundVariableForPaint({ type: 'SOLID', color: { r: 0, g: 0, b: 0 } }, 'color', colors.get(name)!)
}
function assertNew(api: FigmaApi, name: string) {
  const existing = api.currentPage.findOne((n) => n.type === 'COMPONENT_SET' && n.getPluginData(CODELOOP_KEY) === name)
  if (existing) throw new Error(`Ya existe un componente "${name}" generado en esta página ("${existing.name}"). Bórralo para volver a generarlo.`)
}
function toSet(api: FigmaApi, name: string, components: ComponentNode[], cols: number) {
  const names = components.map((c) => c.name)
  const set = api.combineAsVariants(components, api.currentPage)
  set.name = name
  set.setPluginData(CODELOOP_KEY, name)
  layoutGrid(set, names, cols)
  api.viewport.scrollAndZoomIntoView([set])
  return set
}
const need = <T>(value: T | undefined, what: string): T => {
  if (value === undefined) throw new Error(`Descriptor no válido: falta ${what}`)
  return value
}

export async function generateSkeletonComponent(api: FigmaApi, descriptor: unknown, rolesCollection: string): Promise<GenerateResult> {
  const d = descriptor as SkeletonDescriptor
  const color = parseRef(need(d?.color, 'color')).name
  const plans = need(d.props?.shape?.values, 'props.shape').flatMap((shape) => need(d.props.size?.values, 'props.size').map((size) => {
    const [w, h] = need(d.shapes?.[shape]?.[size], `shapes.${shape}.${size}`)
    return { name: `Shape=${shape}, Size=${size}`, shape, w, h }
  }))
  const paint = await colorsOf(api, rolesCollection, [color])
  assertNew(api, d.name)
  const components = plans.map((p) => {
    const c = api.createComponent()
    c.name = p.name
    c.resizeWithoutConstraints(p.w, p.h)
    c.cornerRadius = p.shape === 'circle' ? p.h / 2 : p.shape === 'text' ? 4 : 6
    c.fills = [paint(color)]
    return c
  })
  toSet(api, d.name, components, d.props.size.values.length)
  return { name: d.name, variants: components.length, roles: ['neutral'], rolesCollection }
}

export async function generateProgressComponent(api: FigmaApi, descriptor: unknown, rolesCollection: string, activeRoles: readonly string[]): Promise<GenerateResult> {
  const d = descriptor as ProgressDescriptor
  need(d?.width, 'width')
  const roles = rolesFor(d as unknown as ComponentDescriptor, activeRoles)
  const track = parseRef(need(d.track, 'track')).name
  const plans = d.props.variant.values.flatMap((variant) => d.props.size.values.flatMap((size) => d.props.value.values.flatMap((value) => roles.map((role) => ({
    name: `Variant=${variant}, Size=${size}, Value=${value}, Color=${role}`,
    height: need(d.heights?.[size], `heights.${size}`),
    at: Number(value) / 100,
    range: parseRef(need(d.variants?.[variant], `variants.${variant}`).range, role).name,
  })))))
  const paint = await colorsOf(api, rolesCollection, [track, ...plans.map((p) => p.range)])
  assertNew(api, d.name)
  const components = plans.map((p) => {
    const c = api.createComponent()
    c.name = p.name
    c.resizeWithoutConstraints(d.width, p.height)
    c.cornerRadius = p.height / 2
    c.clipsContent = true
    c.fills = [paint(track)]
    if (p.at > 0) {
      const r = api.createRectangle()
      r.name = 'Range'
      c.appendChild(r)
      r.resize(d.width * p.at, p.height)
      r.cornerRadius = p.height / 2
      r.fills = [paint(p.range)]
      r.constraints = { horizontal: p.at === 1 ? 'STRETCH' : 'SCALE', vertical: 'STRETCH' }
    }
    return c
  })
  toSet(api, d.name, components, d.props.value.values.length * roles.length)
  return { name: d.name, variants: components.length, roles, rolesCollection }
}

export async function generateBlockquoteComponent(api: FigmaApi, descriptor: unknown, rolesCollection: string, activeRoles: readonly string[]): Promise<GenerateResult> {
  const d = descriptor as BlockquoteDescriptor
  need(d?.text?.characters, 'text')
  const roles = rolesFor(d as unknown as ComponentDescriptor, activeRoles)
  const plans = d.props.size.values.flatMap((size) => roles.map((role) => {
    const s = need(d.sizes?.[size], `sizes.${size}`)
    return { name: `Size=${size}, Color=${role}`, padding: parseRef(s.padding), textStyle: s.textStyle, bar: parseRef(d.bar, role).name, ink: parseRef(d.color, role).name }
  }))
  const paint = await colorsOf(api, rolesCollection, plans.flatMap((p) => [p.bar, p.ink]))
  const space = (await api.variables.getLocalVariableCollectionsAsync()).find((c) => c.name === 'Space')
  const spaces = new Map((await api.variables.getLocalVariablesAsync('FLOAT')).filter((v) => v.variableCollectionId === space?.id).map((v) => [v.name, v]))
  const noSpace = [...new Set(plans.map((p) => p.padding.name))].filter((n) => !spaces.has(n))
  if (noSpace.length) throw new Error(`Faltan variables: ${noSpace.map((n) => 'Space/' + n).join(', ')}. Aplica la escala antes de generar.`)
  const styles = new Map((await api.getLocalTextStylesAsync()).map((s) => [s.name, s]))
  const noStyle = [...new Set(plans.map((p) => p.textStyle))].filter((n) => !styles.has(n))
  if (noStyle.length) throw new Error(`Faltan estilos de texto: ${noStyle.join(', ')}. Pulsa antes "Generar estilos de texto".`)
  assertNew(api, d.name)
  await api.loadFontAsync({ family: d.text.fontFamily, style: 'Regular' })

  const texts: TextNode[] = []
  const components: ComponentNode[] = []
  for (const p of plans) {
    const c = api.createComponent()
    c.name = p.name
    c.layoutMode = 'HORIZONTAL'
    c.resizeWithoutConstraints(d.width, 40)
    c.primaryAxisSizingMode = 'FIXED'
    c.counterAxisSizingMode = 'AUTO' // tras redimensionar: la altura la dicta el texto
    c.setBoundVariable('paddingLeft', spaces.get(p.padding.name)!)
    c.fills = []
    c.strokes = [paint(p.bar)]
    c.strokeAlign = 'INSIDE'
    c.strokeTopWeight = 0
    c.strokeRightWeight = 0
    c.strokeBottomWeight = 0
    c.strokeLeftWeight = d.barWidth
    const text = api.createText()
    text.fontName = { family: d.text.fontFamily, style: 'Regular' }
    text.characters = d.text.characters
    await text.setTextStyleIdAsync(styles.get(p.textStyle)!.id)
    text.fills = [paint(p.ink)]
    c.appendChild(text)
    text.layoutSizingHorizontal = 'FILL'
    text.textAutoResize = 'HEIGHT'
    texts.push(text)
    components.push(c)
  }
  const set = toSet(api, d.name, components, roles.length)
  const key = set.addComponentProperty('Text', 'TEXT', d.text.characters)
  for (const t of texts) t.componentPropertyReferences = { characters: key }
  return { name: d.name, variants: components.length, roles, rolesCollection }
}
