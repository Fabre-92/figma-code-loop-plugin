// Texto en caja (Code y Kbd): variant × size (× color). La caja se ajusta al texto, que es editable.
// Code usa una fuente monoespaciada con tamaño fijo; Kbd usa los estilos de texto de Inter.
import { CODELOOP_KEY, layoutGrid, type FigmaApi, type GenerateResult } from './component-gen'
import { parseRef, rolesFor, type ComponentDescriptor } from './descriptor'

export interface ChipDescriptor {
  name: string
  kind: 'chip'
  /** Sin `color`, el componente es solo neutro. */
  props: { variant: { values: string[] }; size: { values: string[] }; color?: { only?: string[] } }
  text: { characters: string; fontFamily: string }
  sizes: Record<string, { paddingX: string; paddingY: string; radius: string; fontStyle: string; textStyle?: string; fontSize?: number }>
  variants: Record<string, { fill?: string; stroke?: string; text: string }>
}

const CORNERS = ['topLeftRadius', 'topRightRadius', 'bottomLeftRadius', 'bottomRightRadius'] as const

export function expandChips(d: ChipDescriptor, activeRoles: readonly string[]) {
  const p = d?.props
  if (!d?.name || !d.text?.characters || !d.text.fontFamily || !p?.variant?.values?.length || !p.size?.values?.length)
    throw new Error('Descriptor no válido: faltan name, text o props')
  const roles = p.color ? rolesFor(d as unknown as ComponentDescriptor, activeRoles) : ['neutral']
  const plans = []
  for (const variant of p.variant.values)
    for (const size of p.size.values)
      for (const role of roles) {
        const v = d.variants[variant]
        const s = d.sizes[size]
        if (!v?.text || !s) throw new Error(`Descriptor de ${d.name}: falta variants.${variant} o sizes.${size}`)
        const color = (r?: string) => (r ? parseRef(r, role).name : null)
        plans.push({
          name: `Variant=${variant}, Size=${size}` + (p.color ? `, Color=${role}` : ''),
          paddingX: parseRef(s.paddingX), paddingY: parseRef(s.paddingY), radius: parseRef(s.radius),
          fontStyle: s.fontStyle, textStyle: s.textStyle ?? null, fontSize: s.fontSize ?? null,
          fill: color(v.fill), stroke: color(v.stroke), text: color(v.text)!,
        })
      }
  return { roles, plans }
}

export async function generateChipComponent(api: FigmaApi, descriptor: unknown, rolesCollection: string, activeRoles: readonly string[]): Promise<GenerateResult> {
  const d = descriptor as ChipDescriptor
  const { roles, plans } = expandChips(d, activeRoles)

  // Todo o nada: variables, estilos y fuente se comprueban ANTES de crear un solo nodo.
  const collections = await api.variables.getLocalVariableCollectionsAsync()
  const all = [...(await api.variables.getLocalVariablesAsync('FLOAT')), ...(await api.variables.getLocalVariablesAsync('COLOR'))]
  const index = new Map<string, Variable>()
  for (const col of collections) for (const v of all) if (v.variableCollectionId === col.id) index.set(`${col.name}/${v.name}`, v)
  const colorKey = (n: string) => `${rolesCollection}/${n}`
  const needed = plans.flatMap((p) => [
    ...[p.paddingX, p.paddingY, p.radius].map((r) => `${r.collection}/${r.name}`),
    ...[p.fill, p.stroke, p.text].filter((n): n is string => !!n).map(colorKey),
  ])
  const missing = [...new Set(needed)].filter((k) => !index.has(k))
  if (missing.length) throw new Error(`Faltan variables: ${missing.slice(0, 8).join(', ')}. Importa los tokens y aplica la escala antes de generar.`)
  const styles = new Map((await api.getLocalTextStylesAsync()).map((s) => [s.name, s]))
  const noStyle = [...new Set(plans.map((p) => p.textStyle))].filter((n): n is string => !!n && !styles.has(n))
  if (noStyle.length) throw new Error(`Faltan estilos de texto: ${noStyle.join(', ')}. Pulsa antes "Generar estilos de texto".`)
  const existing = api.currentPage.findOne((n) => n.type === 'COMPONENT_SET' && n.getPluginData(CODELOOP_KEY) === d.name)
  if (existing) throw new Error(`Ya existe un componente "${d.name}" generado en esta página ("${existing.name}"). Bórralo para volver a generarlo.`)
  for (const style of new Set(plans.map((p) => p.fontStyle))) await api.loadFontAsync({ family: d.text.fontFamily, style })

  const paint = (n: string) => api.variables.setBoundVariableForPaint({ type: 'SOLID', color: { r: 0, g: 0, b: 0 } }, 'color', index.get(colorKey(n))!)
  const texts: TextNode[] = []
  const components: ComponentNode[] = []
  for (const p of plans) {
    const variable = (r: { collection: string; name: string }) => index.get(`${r.collection}/${r.name}`)!
    const c = api.createComponent()
    c.name = p.name
    c.layoutMode = 'HORIZONTAL'
    c.primaryAxisSizingMode = 'AUTO'
    c.counterAxisSizingMode = 'AUTO'
    c.primaryAxisAlignItems = 'CENTER'
    c.counterAxisAlignItems = 'CENTER'
    c.setBoundVariable('paddingLeft', variable(p.paddingX))
    c.setBoundVariable('paddingRight', variable(p.paddingX))
    c.setBoundVariable('paddingTop', variable(p.paddingY))
    c.setBoundVariable('paddingBottom', variable(p.paddingY))
    for (const corner of CORNERS) c.setBoundVariable(corner, variable(p.radius))
    c.fills = p.fill ? [paint(p.fill)] : []
    if (p.stroke) {
      c.strokes = [paint(p.stroke)]
      c.strokeWeight = 1
      c.strokeAlign = 'INSIDE'
    }
    const text = api.createText()
    text.fontName = { family: d.text.fontFamily, style: p.fontStyle }
    text.characters = d.text.characters
    if (p.textStyle) await text.setTextStyleIdAsync(styles.get(p.textStyle)!.id)
    else if (p.fontSize) text.fontSize = p.fontSize
    text.fills = [paint(p.text)]
    c.appendChild(text)
    texts.push(text)
    components.push(c)
  }
  const set = api.combineAsVariants(components, api.currentPage)
  set.name = d.name
  set.setPluginData(CODELOOP_KEY, d.name)
  const key = set.addComponentProperty('Text', 'TEXT', d.text.characters)
  for (const t of texts) t.componentPropertyReferences = { characters: key }
  layoutGrid(set, plans.map((p) => p.name), d.props.size.values.length * roles.length) // una fila por variante
  api.viewport.scrollAndZoomIntoView([set])
  return { name: d.name, variants: plans.length, roles, rolesCollection }
}
