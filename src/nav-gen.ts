// Tabs / Tab Nav (pestañas con indicador) y Dropdown / Context Menu (panel de opciones).
import { CODELOOP_KEY, layoutGrid, type FigmaApi, type GenerateResult } from './component-gen'
import { parseRef, rolesFor, type ComponentDescriptor } from './descriptor'

export interface TabsDescriptor {
  name: string
  kind: 'tabs'
  props: { size: { values: string[] }; items: { values: string[] }; color: { only?: string[] } }
  fontFamily: string
  sizes: Record<string, { height: string; paddingX: string; textStyle: string }>
  colors: { line: string; indicator: string; text: string; selectedText: string }
}
export interface MenuDescriptor {
  name: string
  kind: 'menu'
  props: { variant: { values: string[] }; size: { values: string[] }; color: { only?: string[] } }
  width: number
  fontFamily: string
  /** [texto, atajo]; `null` es un separador. */
  items: ([string, string] | null)[]
  highlighted: number
  sizes: Record<string, { padding: string; paddingX: string; paddingY: string; radius: string; itemRadius: string; textStyle: string }>
  variants: Record<string, { fill: string; text: string; shortcut: string }>
  colors: { panel: string; border: string; separator: string; text: string; shortcut: string }
}

const CORNERS = ['topLeftRadius', 'topRightRadius', 'bottomLeftRadius', 'bottomRightRadius'] as const

/** Todo o nada: comprueba variables, estilos y que no exista ya, ANTES de crear un solo nodo. */
export async function prepare(api: FigmaApi, name: string, family: string, rolesCollection: string, colorNames: string[], floats: { collection: string; name: string }[], textStyles: string[]) {
  const collections = await api.variables.getLocalVariableCollectionsAsync()
  const all = [...(await api.variables.getLocalVariablesAsync('FLOAT')), ...(await api.variables.getLocalVariablesAsync('COLOR'))]
  const index = new Map<string, Variable>()
  for (const col of collections) for (const v of all) if (v.variableCollectionId === col.id) index.set(`${col.name}/${v.name}`, v)
  const needed = [...colorNames.map((n) => `${rolesCollection}/${n}`), ...floats.map((r) => `${r.collection}/${r.name}`)]
  const missing = [...new Set(needed)].filter((k) => !index.has(k))
  if (missing.length) throw new Error(`Faltan variables: ${missing.slice(0, 8).join(', ')}. Importa los tokens y aplica la escala antes de generar.`)
  const styles = new Map((await api.getLocalTextStylesAsync()).map((s) => [s.name, s]))
  const noStyle = [...new Set(textStyles)].filter((n) => !styles.has(n))
  if (noStyle.length) throw new Error(`Faltan estilos de texto: ${noStyle.join(', ')}. Pulsa antes "Generar estilos de texto".`)
  const existing = api.currentPage.findOne((n) => n.type === 'COMPONENT_SET' && n.getPluginData(CODELOOP_KEY) === name)
  if (existing) throw new Error(`Ya existe un componente "${name}" generado en esta página ("${existing.name}"). Bórralo para volver a generarlo.`)
  for (const style of ['Regular', 'Medium', 'Bold']) await api.loadFontAsync({ family, style })

  const paint = (n: string) => api.variables.setBoundVariableForPaint({ type: 'SOLID', color: { r: 0, g: 0, b: 0 } }, 'color', index.get(`${rolesCollection}/${n}`)!)
  const variable = (r: { collection: string; name: string }) => index.get(`${r.collection}/${r.name}`)!
  const text = async (parent: FrameNode | ComponentNode, characters: string, textStyle: string, color: string) => {
    const t = api.createText()
    t.fontName = { family, style: textStyle.slice(textStyle.lastIndexOf('/') + 1) }
    t.characters = characters
    await t.setTextStyleIdAsync(styles.get(textStyle)!.id)
    t.fills = [paint(color)]
    parent.appendChild(t)
    return t
  }
  return { paint, variable, text }
}

export function toSet(api: FigmaApi, name: string, components: ComponentNode[], cols: number) {
  const names = components.map((c) => c.name)
  const set = api.combineAsVariants(components, api.currentPage)
  set.name = name
  set.setPluginData(CODELOOP_KEY, name)
  layoutGrid(set, names, cols)
  api.viewport.scrollAndZoomIntoView([set])
  return set
}

export async function generateTabsComponent(api: FigmaApi, descriptor: unknown, rolesCollection: string, activeRoles: readonly string[]): Promise<GenerateResult> {
  const d = descriptor as TabsDescriptor
  if (!d?.name || !d.fontFamily || !d.colors || !d.props?.size?.values?.length || !d.props.items?.values?.length)
    throw new Error('Descriptor de tabs no válido: faltan name, fontFamily, colors o props')
  const roles = rolesFor(d as unknown as ComponentDescriptor, activeRoles)
  const plans = d.props.size.values.flatMap((size) => d.props.items.values.flatMap((items) =>
    Array.from({ length: Number(items) }, (_, i) => i + 1).flatMap((selected) => roles.map((role) => {
      const s = d.sizes[size]
      if (!s) throw new Error(`Descriptor de ${d.name}: falta sizes.${size}`)
      const color = (ref: string) => parseRef(ref, role).name
      return {
        name: `Size=${size}, Items=${items}, Selected=${selected}, Color=${role}`, items: Number(items), selected,
        height: parseRef(s.height), paddingX: parseRef(s.paddingX), textStyle: s.textStyle,
        line: color(d.colors.line), indicator: color(d.colors.indicator), text: color(d.colors.text), selectedText: color(d.colors.selectedText),
      }
    }))))
  const k = await prepare(api, d.name, d.fontFamily, rolesCollection,
    plans.flatMap((p) => [p.line, p.indicator, p.text, p.selectedText]), plans.flatMap((p) => [p.height, p.paddingX]),
    plans.flatMap((p) => [`${p.textStyle}/Regular`, `${p.textStyle}/Medium`]))

  const bound: { text: TextNode; item: number }[] = []
  const components: ComponentNode[] = []
  for (const p of plans) {
    const c = api.createComponent()
    c.name = p.name
    c.layoutMode = 'HORIZONTAL'
    c.primaryAxisSizingMode = 'AUTO'
    c.counterAxisSizingMode = 'AUTO'
    c.itemSpacing = 0
    c.fills = []
    for (let i = 1; i <= p.items; i++) {
      const on = i === p.selected
      const tab = api.createFrame()
      tab.name = `Tab ${i}`
      c.appendChild(tab)
      tab.layoutMode = 'HORIZONTAL'
      tab.primaryAxisSizingMode = 'AUTO'
      tab.counterAxisSizingMode = 'FIXED'
      tab.primaryAxisAlignItems = 'CENTER'
      tab.counterAxisAlignItems = 'CENTER'
      tab.setBoundVariable('height', k.variable(p.height))
      tab.setBoundVariable('paddingLeft', k.variable(p.paddingX))
      tab.setBoundVariable('paddingRight', k.variable(p.paddingX))
      tab.fills = []
      // La línea base la dibuja cada pestaña (así no tapa el indicador de la elegida).
      tab.strokes = [k.paint(on ? p.indicator : p.line)]
      tab.strokeAlign = 'INSIDE'
      tab.strokeTopWeight = 0
      tab.strokeLeftWeight = 0
      tab.strokeRightWeight = 0
      tab.strokeBottomWeight = on ? 2 : 1
      const text = await k.text(tab, `Pestaña ${i}`, `${p.textStyle}/${on ? 'Medium' : 'Regular'}`, on ? p.selectedText : p.text)
      bound.push({ text, item: i })
    }
    components.push(c)
  }
  const set = toSet(api, d.name, components, plans.length / d.props.size.values.length / roles.length)
  const keys = new Map<number, string>()
  for (const b of bound) {
    let key = keys.get(b.item)
    if (!key) keys.set(b.item, (key = set.addComponentProperty(`Tab ${b.item}`, 'TEXT', `Pestaña ${b.item}`)))
    b.text.componentPropertyReferences = { characters: key }
  }
  return { name: d.name, variants: components.length, roles, rolesCollection }
}

export async function generateMenuComponent(api: FigmaApi, descriptor: unknown, rolesCollection: string, activeRoles: readonly string[]): Promise<GenerateResult> {
  const d = descriptor as MenuDescriptor
  if (!d?.name || !d.width || !d.fontFamily || !d.items?.length || !d.colors || !d.props?.variant?.values?.length || !d.props.size?.values?.length)
    throw new Error('Descriptor de menú no válido: faltan name, width, fontFamily, items, colors o props')
  const roles = rolesFor(d as unknown as ComponentDescriptor, activeRoles)
  const plans = d.props.variant.values.flatMap((variant) => d.props.size.values.flatMap((size) => roles.map((role) => {
    const v = d.variants[variant]
    const s = d.sizes[size]
    if (!v || !s) throw new Error(`Descriptor de ${d.name}: falta variants.${variant} o sizes.${size}`)
    const color = (ref: string) => parseRef(ref, role).name
    return {
      name: `Variant=${variant}, Size=${size}, Color=${role}`, textStyle: `${s.textStyle}/Regular`,
      padding: parseRef(s.padding), paddingX: parseRef(s.paddingX), paddingY: parseRef(s.paddingY), radius: parseRef(s.radius), itemRadius: parseRef(s.itemRadius),
      on: { fill: color(v.fill), text: color(v.text), shortcut: color(v.shortcut) },
      panel: color(d.colors.panel), border: color(d.colors.border), separator: color(d.colors.separator), text: color(d.colors.text), shortcut: color(d.colors.shortcut),
    }
  })))
  const k = await prepare(api, d.name, d.fontFamily, rolesCollection,
    plans.flatMap((p) => [p.on.fill, p.on.text, p.on.shortcut, p.panel, p.border, p.separator, p.text, p.shortcut]),
    plans.flatMap((p) => [p.padding, p.paddingX, p.paddingY, p.radius, p.itemRadius]), plans.map((p) => p.textStyle))

  const components: ComponentNode[] = []
  for (const p of plans) {
    const c = api.createComponent()
    c.name = p.name
    c.layoutMode = 'VERTICAL'
    c.resizeWithoutConstraints(d.width, 40)
    c.primaryAxisSizingMode = 'AUTO'
    c.counterAxisSizingMode = 'FIXED'
    for (const side of ['paddingLeft', 'paddingRight', 'paddingTop', 'paddingBottom'] as const) c.setBoundVariable(side, k.variable(p.padding))
    for (const corner of CORNERS) c.setBoundVariable(corner, k.variable(p.radius))
    c.fills = [k.paint(p.panel)]
    c.strokes = [k.paint(p.border)]
    c.strokeWeight = 1
    c.strokeAlign = 'INSIDE'
    c.effects = [{ type: 'DROP_SHADOW', color: { r: 0, g: 0, b: 0, a: 0.12 }, offset: { x: 0, y: 8 }, radius: 24, visible: true, blendMode: 'NORMAL' }]
    for (const [i, item] of d.items.entries()) {
      if (!item) {
        const line = api.createRectangle()
        line.name = 'Separator'
        c.appendChild(line)
        line.resize(d.width, 1)
        line.layoutSizingHorizontal = 'FILL'
        line.fills = [k.paint(p.separator)]
        continue
      }
      const on = i === d.highlighted
      const row = api.createFrame()
      row.name = item[0]
      c.appendChild(row)
      row.layoutMode = 'HORIZONTAL'
      row.primaryAxisAlignItems = 'SPACE_BETWEEN'
      row.counterAxisAlignItems = 'CENTER'
      row.layoutSizingHorizontal = 'FILL'
      row.layoutSizingVertical = 'HUG'
      row.setBoundVariable('paddingLeft', k.variable(p.paddingX))
      row.setBoundVariable('paddingRight', k.variable(p.paddingX))
      row.setBoundVariable('paddingTop', k.variable(p.paddingY))
      row.setBoundVariable('paddingBottom', k.variable(p.paddingY))
      for (const corner of CORNERS) row.setBoundVariable(corner, k.variable(p.itemRadius))
      row.fills = on ? [k.paint(p.on.fill)] : []
      await k.text(row, item[0], p.textStyle, on ? p.on.text : p.text)
      await k.text(row, item[1], p.textStyle, on ? p.on.shortcut : p.shortcut)
    }
    components.push(c)
  }
  toSet(api, d.name, components, d.props.size.values.length * roles.length)
  return { name: d.name, variants: components.length, roles, rolesCollection }
}
