// Data List (pares etiqueta/valor) y Table (cabecera y filas). Solo neutros; los textos se editan en la instancia.
import { CODELOOP_KEY, layoutGrid, type FigmaApi, type GenerateResult } from './component-gen'
import { parseRef } from './descriptor'

export interface DataListDescriptor {
  name: string
  kind: 'data-list'
  props: { orientation: { values: string[] }; size: { values: string[] } }
  width: number
  labelWidth: number
  fontFamily: string
  items: [string, string][]
  sizes: Record<string, { gap: string; textStyle: string }>
  colors: { label: string; value: string }
}
export interface TableDescriptor {
  name: string
  kind: 'table'
  props: { variant: { values: string[] }; size: { values: string[] } }
  width: number
  fontFamily: string
  header: string[]
  rows: string[][]
  sizes: Record<string, { padding: string; radius: string; textStyle: string }>
  colors: { text: string; line: string; border: string; headerFill: string; fill: string }
}

const CORNERS = ['topLeftRadius', 'topRightRadius', 'bottomLeftRadius', 'bottomRightRadius'] as const

/** Todo o nada: comprueba variables, estilos y que no exista ya, ANTES de crear un solo nodo. */
async function prepare(api: FigmaApi, name: string, family: string, rolesCollection: string, colorNames: string[], floats: { collection: string; name: string }[], textStyles: string[]) {
  const collections = await api.variables.getLocalVariableCollectionsAsync()
  const all = [...(await api.variables.getLocalVariablesAsync('FLOAT')), ...(await api.variables.getLocalVariablesAsync('COLOR'))]
  const index = new Map<string, Variable>()
  for (const col of collections) for (const v of all) if (v.variableCollectionId === col.id) index.set(`${col.name}/${v.name}`, v)
  const needed = [...colorNames.map((n) => `${rolesCollection}/${n}`), ...floats.map((r) => `${r.collection}/${r.name}`)]
  const missing = [...new Set(needed)].filter((k) => !index.has(k))
  if (missing.length) throw new Error(`Faltan variables: ${missing.slice(0, 8).join(', ')}. Importa los tokens y aplica la escala antes de generar.`)
  const styles = new Map((await api.getLocalTextStylesAsync()).map((s) => [s.name, s]))
  const noStyle = [...new Set(textStyles.flatMap((t) => [`${t}/Regular`, `${t}/Medium`]))].filter((n) => !styles.has(n))
  if (noStyle.length) throw new Error(`Faltan estilos de texto: ${noStyle.join(', ')}. Pulsa antes "Generar estilos de texto".`)
  const existing = api.currentPage.findOne((n) => n.type === 'COMPONENT_SET' && n.getPluginData(CODELOOP_KEY) === name)
  if (existing) throw new Error(`Ya existe un componente "${name}" generado en esta página ("${existing.name}"). Bórralo para volver a generarlo.`)
  for (const style of ['Regular', 'Medium']) await api.loadFontAsync({ family, style })

  const paint = (n: string) => api.variables.setBoundVariableForPaint({ type: 'SOLID', color: { r: 0, g: 0, b: 0 } }, 'color', index.get(`${rolesCollection}/${n}`)!)
  const variable = (r: { collection: string; name: string }) => index.get(`${r.collection}/${r.name}`)!
  const text = async (parent: FrameNode | ComponentNode, characters: string, textStyle: string, style: 'Regular' | 'Medium', color: string) => {
    const t = api.createText()
    t.fontName = { family, style }
    t.characters = characters
    await t.setTextStyleIdAsync(styles.get(`${textStyle}/${style}`)!.id)
    t.fills = [paint(color)]
    parent.appendChild(t)
    return t
  }
  /** Marco con auto layout, sin fondo, que ocupa el ancho de su padre y se ajusta en alto. */
  const stack = (parent: FrameNode | ComponentNode, name: string, mode: 'HORIZONTAL' | 'VERTICAL') => {
    const f = api.createFrame()
    f.name = name
    parent.appendChild(f)
    f.layoutMode = mode
    f.layoutSizingHorizontal = 'FILL'
    f.layoutSizingVertical = 'HUG'
    f.fills = []
    return f
  }
  return { paint, variable, text, stack }
}

function component(api: FigmaApi, name: string, width: number) {
  const c = api.createComponent()
  c.name = name
  c.layoutMode = 'VERTICAL'
  c.resizeWithoutConstraints(width, 40)
  c.primaryAxisSizingMode = 'AUTO' // tras redimensionar: la altura la dicta el contenido
  c.counterAxisSizingMode = 'FIXED'
  return c
}

function toSet(api: FigmaApi, name: string, components: ComponentNode[], cols: number) {
  const names = components.map((c) => c.name)
  const set = api.combineAsVariants(components, api.currentPage)
  set.name = name
  set.setPluginData(CODELOOP_KEY, name)
  layoutGrid(set, names, cols)
  api.viewport.scrollAndZoomIntoView([set])
}

export async function generateDataListComponent(api: FigmaApi, descriptor: unknown, rolesCollection: string): Promise<GenerateResult> {
  const d = descriptor as DataListDescriptor
  if (!d?.name || !d.width || !d.labelWidth || !d.items?.length || !d.colors || !d.props?.orientation?.values?.length || !d.props.size?.values?.length)
    throw new Error('Descriptor de data list no válido: faltan name, width, labelWidth, items, colors o props')
  const plans = d.props.orientation.values.flatMap((orientation) => d.props.size.values.map((size) => {
    const s = d.sizes[size]
    if (!s) throw new Error(`Descriptor de ${d.name}: falta sizes.${size}`)
    return { name: `Orientation=${orientation}, Size=${size}`, horizontal: orientation === 'horizontal', gap: parseRef(s.gap), textStyle: s.textStyle }
  }))
  const k = await prepare(api, d.name, d.fontFamily, rolesCollection, Object.values(d.colors), plans.map((p) => p.gap), plans.map((p) => p.textStyle))
  const components: ComponentNode[] = []
  for (const p of plans) {
    const c = component(api, p.name, d.width)
    c.fills = []
    c.setBoundVariable('itemSpacing', k.variable(p.gap))
    for (const [label, value] of d.items) {
      const item = k.stack(c, label, p.horizontal ? 'HORIZONTAL' : 'VERTICAL')
      item.itemSpacing = p.horizontal ? 16 : 2
      const l = await k.text(item, label, p.textStyle, 'Regular', d.colors.label)
      if (p.horizontal) {
        l.resize(d.labelWidth, l.height)
        l.textAutoResize = 'HEIGHT'
      }
      const v = await k.text(item, value, p.textStyle, 'Medium', d.colors.value)
      v.layoutSizingHorizontal = 'FILL'
      v.textAutoResize = 'HEIGHT'
    }
    components.push(c)
  }
  toSet(api, d.name, components, d.props.size.values.length)
  return { name: d.name, variants: components.length, roles: ['neutral'], rolesCollection }
}

export async function generateTableComponent(api: FigmaApi, descriptor: unknown, rolesCollection: string): Promise<GenerateResult> {
  const d = descriptor as TableDescriptor
  if (!d?.name || !d.width || !d.header?.length || !d.rows?.length || !d.colors || !d.props?.variant?.values?.length || !d.props.size?.values?.length)
    throw new Error('Descriptor de tabla no válido: faltan name, width, header, rows, colors o props')
  const plans = d.props.variant.values.flatMap((variant) => d.props.size.values.map((size) => {
    const s = d.sizes[size]
    if (!s) throw new Error(`Descriptor de ${d.name}: falta sizes.${size}`)
    return { name: `Variant=${variant}, Size=${size}`, surface: variant === 'surface', padding: parseRef(s.padding), radius: parseRef(s.radius), textStyle: s.textStyle }
  }))
  const k = await prepare(api, d.name, d.fontFamily, rolesCollection, Object.values(d.colors), plans.flatMap((p) => [p.padding, p.radius]), plans.map((p) => p.textStyle))
  const components: ComponentNode[] = []
  for (const p of plans) {
    const c = component(api, p.name, d.width)
    c.fills = []
    if (p.surface) {
      c.fills = [k.paint(d.colors.fill)]
      c.strokes = [k.paint(d.colors.border)]
      c.strokeWeight = 1
      c.strokeAlign = 'INSIDE'
      c.clipsContent = true
      for (const corner of CORNERS) c.setBoundVariable(corner, k.variable(p.radius))
    }
    const lines = [d.header, ...d.rows]
    for (const [i, cells] of lines.entries()) {
      const head = i === 0
      const row = k.stack(c, head ? 'Header' : `Row ${i}`, 'HORIZONTAL')
      if (head && p.surface) row.fills = [k.paint(d.colors.headerFill)]
      // Línea bajo cada fila; en `surface` la última no la lleva (ya está el borde de fuera).
      if (!(p.surface && i === lines.length - 1)) {
        row.strokes = [k.paint(d.colors.line)]
        row.strokeAlign = 'INSIDE'
        row.strokeTopWeight = 0
        row.strokeLeftWeight = 0
        row.strokeRightWeight = 0
        row.strokeBottomWeight = 1
      }
      for (const value of cells) {
        const cell = k.stack(row, 'Cell', 'HORIZONTAL') // columnas a partes iguales
        for (const side of ['paddingLeft', 'paddingRight', 'paddingTop', 'paddingBottom'] as const) cell.setBoundVariable(side, k.variable(p.padding))
        const t = await k.text(cell, value, p.textStyle, head ? 'Medium' : 'Regular', d.colors.text)
        t.layoutSizingHorizontal = 'FILL'
        t.textAutoResize = 'HEIGHT'
      }
    }
    components.push(c)
  }
  toSet(api, d.name, components, d.props.size.values.length)
  return { name: d.name, variants: components.length, roles: ['neutral'], rolesCollection }
}
