// Segmented Control: size × items × selected. Opciones a partes iguales; la elegida lleva una pastilla
// y el texto en Medium. Solo usa el rol neutral (en Radix no tiene color).
import { CODELOOP_KEY, layoutGrid, type FigmaApi, type GenerateResult } from './component-gen'
import { parseRef } from './descriptor'

export interface SegmentedDescriptor {
  name: string
  kind: 'segmented'
  props: { size: { values: string[] }; items: { values: string[] } }
  itemWidth: number
  fontFamily: string
  sizes: Record<string, { height: string; radius: string; textStyle: string }>
  colors: { track: string; indicator: string; border: string; text: string }
}

const CORNERS = ['topLeftRadius', 'topRightRadius', 'bottomLeftRadius', 'bottomRightRadius'] as const

export function expandSegmented(d: SegmentedDescriptor) {
  const p = d?.props
  if (!d?.name || !d.itemWidth || !d.fontFamily || !d.colors || !p?.size?.values?.length || !p.items?.values?.length)
    throw new Error('Descriptor de segmented control no válido: faltan name, itemWidth, fontFamily, colors o props')
  const plans = []
  for (const size of p.size.values)
    for (const items of p.items.values)
      for (let selected = 1; selected <= Number(items); selected++) {
        const s = d.sizes[size]
        if (!s) throw new Error(`Descriptor de segmented control: falta sizes.${size}`)
        plans.push({ name: `Size=${size}, Items=${items}, Selected=${selected}`, items: Number(items), selected, height: parseRef(s.height), radius: parseRef(s.radius), textStyle: s.textStyle })
      }
  return plans
}

export async function generateSegmentedComponent(api: FigmaApi, descriptor: unknown, rolesCollection: string): Promise<GenerateResult> {
  const d = descriptor as SegmentedDescriptor
  const plans = expandSegmented(d)

  // Todo o nada: variables y estilos se comprueban ANTES de crear un solo nodo.
  const collections = await api.variables.getLocalVariableCollectionsAsync()
  const all = [...(await api.variables.getLocalVariablesAsync('FLOAT')), ...(await api.variables.getLocalVariablesAsync('COLOR'))]
  const index = new Map<string, Variable>()
  for (const col of collections) for (const v of all) if (v.variableCollectionId === col.id) index.set(`${col.name}/${v.name}`, v)
  const colorKey = (n: string) => `${rolesCollection}/${n}`
  const needed = [...Object.values(d.colors).map(colorKey), ...plans.flatMap((p) => [p.height, p.radius].map((r) => `${r.collection}/${r.name}`))]
  const missing = [...new Set(needed)].filter((k) => !index.has(k))
  if (missing.length) throw new Error(`Faltan variables: ${missing.slice(0, 8).join(', ')}. Importa los tokens y aplica la escala antes de generar.`)
  const styles = new Map((await api.getLocalTextStylesAsync()).map((s) => [s.name, s]))
  const noStyle = [...new Set(plans.flatMap((p) => [`${p.textStyle}/Regular`, `${p.textStyle}/Medium`]))].filter((n) => !styles.has(n))
  if (noStyle.length) throw new Error(`Faltan estilos de texto: ${noStyle.join(', ')}. Pulsa antes "Generar estilos de texto".`)
  const existing = api.currentPage.findOne((n) => n.type === 'COMPONENT_SET' && n.getPluginData(CODELOOP_KEY) === d.name)
  if (existing) throw new Error(`Ya existe un componente "${d.name}" generado en esta página ("${existing.name}"). Bórralo para volver a generarlo.`)
  for (const style of ['Regular', 'Medium']) await api.loadFontAsync({ family: d.fontFamily, style })

  const paint = (n: string) => api.variables.setBoundVariableForPaint({ type: 'SOLID', color: { r: 0, g: 0, b: 0 } }, 'color', index.get(colorKey(n))!)
  const bound: { text: TextNode; item: number }[] = []
  const components: ComponentNode[] = []
  for (const p of plans) {
    const variable = (r: { collection: string; name: string }) => index.get(`${r.collection}/${r.name}`)!
    const round = (n: ComponentNode | FrameNode) => { for (const corner of CORNERS) n.setBoundVariable(corner, variable(p.radius)) }
    const c = api.createComponent()
    c.name = p.name
    c.layoutMode = 'HORIZONTAL'
    c.primaryAxisSizingMode = 'FIXED'
    c.counterAxisSizingMode = 'FIXED'
    c.resizeWithoutConstraints(d.itemWidth * p.items, 32)
    c.setBoundVariable('height', variable(p.height))
    round(c)
    c.fills = [paint(d.colors.track)]
    for (let i = 1; i <= p.items; i++) {
      const on = i === p.selected
      const item = api.createFrame()
      item.name = `Item ${i}`
      c.appendChild(item)
      item.layoutMode = 'HORIZONTAL'
      item.primaryAxisAlignItems = 'CENTER'
      item.counterAxisAlignItems = 'CENTER'
      item.layoutSizingHorizontal = 'FILL' // partes iguales
      item.layoutSizingVertical = 'FILL'
      round(item)
      item.fills = on ? [paint(d.colors.indicator)] : []
      if (on) {
        item.strokes = [paint(d.colors.border)]
        item.strokeWeight = 1
        item.strokeAlign = 'INSIDE'
      }
      const style = on ? 'Medium' : 'Regular'
      const text = api.createText()
      text.fontName = { family: d.fontFamily, style }
      text.characters = `Item ${i}`
      await text.setTextStyleIdAsync(styles.get(`${p.textStyle}/${style}`)!.id)
      text.fills = [paint(d.colors.text)]
      item.appendChild(text)
      bound.push({ text, item: i })
    }
    components.push(c)
  }
  const set = api.combineAsVariants(components, api.currentPage)
  set.name = d.name
  set.setPluginData(CODELOOP_KEY, d.name)
  const keys = new Map<number, string>()
  for (const b of bound) {
    let key = keys.get(b.item)
    if (!key) keys.set(b.item, (key = set.addComponentProperty(`Item ${b.item}`, 'TEXT', `Item ${b.item}`)))
    b.text.componentPropertyReferences = { characters: key }
  }
  layoutGrid(set, plans.map((p) => p.name), plans.length / d.props.size.values.length) // una fila por tamaño
  api.viewport.scrollAndZoomIntoView([set])
  return { name: d.name, variants: plans.length, roles: ['neutral'], rolesCollection }
}
