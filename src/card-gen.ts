// Tarjetas seleccionables (Checkbox Card y Radio Card): size × checked × state × color, con título y
// descripción editables. Checkbox lleva una casilla a la derecha; Radio marca la elegida con el borde.
import { MARKS, scale } from './check-gen'
import { CODELOOP_KEY, layoutGrid, type FigmaApi, type GenerateResult } from './component-gen'
import { parseRef, rolesFor, type ComponentDescriptor } from './descriptor'

export interface CardDescriptor {
  name: string
  kind: 'card'
  control: 'checkbox' | 'radio'
  props: { size: { values: string[] }; checked: { values: string[] }; state: { values: string[] }; color: { only?: string[] } }
  width: number
  fontFamily: string
  sizes: Record<string, { padding: string; gap: string; radius: string; boxRadius: string; box: number; textStyle: string }>
}

const CORNERS = ['topLeftRadius', 'topRightRadius', 'bottomLeftRadius', 'bottomRightRadius'] as const
const PADDINGS = ['paddingLeft', 'paddingRight', 'paddingTop', 'paddingBottom'] as const

/** Colores de una tarjeta según su estado (nombres de variable dentro de la colección de roles). */
export function cardLook(control: CardDescriptor['control'], role: string, checked: boolean, state: string) {
  const off = state === 'disabled'
  const selected = control === 'radio' && checked
  const border = state === 'focus' ? `${role}/8` : off ? (selected ? 'neutral/a8' : 'neutral/a5') : selected ? `${role}/9` : 'neutral/a6'
  return {
    fill: off ? 'neutral/a2' : 'neutral/surface', border,
    borderWeight: selected || state === 'focus' ? 2 : 1, outside: state === 'focus',
    title: off ? 'neutral/a8' : 'neutral/12', description: off ? 'neutral/a8' : 'neutral/11',
    box: control === 'checkbox'
      ? { fill: off ? 'neutral/a3' : checked ? `${role}/9` : `${role}/surface`, stroke: checked ? null : off ? 'neutral/a6' : `${role}/a7`, mark: checked ? (off ? 'neutral/a8' : `${role}/contrast`) : null }
      : null,
  }
}

export function expandCards(d: CardDescriptor, activeRoles: readonly string[]) {
  const p = d?.props
  if (!d?.name || !d.width || !d.fontFamily || !['checkbox', 'radio'].includes(d.control) || !p?.size?.values?.length || !p.checked?.values?.length || !p.state?.values?.length)
    throw new Error('Descriptor de tarjeta no válido: faltan name, control, width, fontFamily o props')
  const roles = rolesFor(d as unknown as ComponentDescriptor, activeRoles)
  const plans = []
  for (const size of p.size.values)
    for (const checked of p.checked.values)
      for (const state of p.state.values)
        for (const role of roles) {
          const s = d.sizes[size]
          if (!s) throw new Error(`Descriptor de tarjeta: falta sizes.${size}`)
          plans.push({
            name: `Size=${size}, Checked=${checked}, State=${state}, Color=${role}`,
            padding: parseRef(s.padding), gap: parseRef(s.gap), radius: parseRef(s.radius), boxRadius: parseRef(s.boxRadius), box: s.box, textStyle: s.textStyle,
            look: cardLook(d.control, role, checked === 'checked', state),
          })
        }
  return { roles, plans }
}

export async function generateCardComponent(api: FigmaApi, descriptor: unknown, rolesCollection: string, activeRoles: readonly string[]): Promise<GenerateResult> {
  const d = descriptor as CardDescriptor
  const { roles, plans } = expandCards(d, activeRoles)

  // Todo o nada: variables y estilos se comprueban ANTES de crear un solo nodo.
  const collections = await api.variables.getLocalVariableCollectionsAsync()
  const all = [...(await api.variables.getLocalVariablesAsync('FLOAT')), ...(await api.variables.getLocalVariablesAsync('COLOR'))]
  const index = new Map<string, Variable>()
  for (const col of collections) for (const v of all) if (v.variableCollectionId === col.id) index.set(`${col.name}/${v.name}`, v)
  const colorKey = (n: string) => `${rolesCollection}/${n}`
  const needed = plans.flatMap((p) => [
    ...[p.padding, p.gap, p.radius, p.boxRadius].map((r) => `${r.collection}/${r.name}`),
    ...[p.look.fill, p.look.border, p.look.title, p.look.description, p.look.box?.fill, p.look.box?.stroke, p.look.box?.mark].filter((n): n is string => !!n).map(colorKey),
  ])
  const missing = [...new Set(needed)].filter((k) => !index.has(k))
  if (missing.length) throw new Error(`Faltan variables: ${missing.slice(0, 8).join(', ')}. Importa los tokens y aplica la escala antes de generar.`)
  const styles = new Map((await api.getLocalTextStylesAsync()).map((s) => [s.name, s]))
  const noStyle = [...new Set(plans.flatMap((p) => [`${p.textStyle}/Medium`, `${p.textStyle}/Regular`]))].filter((n) => !styles.has(n))
  if (noStyle.length) throw new Error(`Faltan estilos de texto: ${noStyle.join(', ')}. Pulsa antes "Generar estilos de texto".`)
  const existing = api.currentPage.findOne((n) => n.type === 'COMPONENT_SET' && n.getPluginData(CODELOOP_KEY) === d.name)
  if (existing) throw new Error(`Ya existe un componente "${d.name}" generado en esta página ("${existing.name}"). Bórralo para volver a generarlo.`)
  for (const style of ['Regular', 'Medium']) await api.loadFontAsync({ family: d.fontFamily, style })

  const paint = (n: string) => api.variables.setBoundVariableForPaint({ type: 'SOLID', color: { r: 0, g: 0, b: 0 } }, 'color', index.get(colorKey(n))!)
  const bound: { text: TextNode; property: string }[] = []
  const components: ComponentNode[] = []
  for (const p of plans) {
    const variable = (r: { collection: string; name: string }) => index.get(`${r.collection}/${r.name}`)!
    const c = api.createComponent()
    c.name = p.name
    c.layoutMode = 'HORIZONTAL'
    c.primaryAxisSizingMode = 'FIXED'
    c.counterAxisSizingMode = 'AUTO' // la altura la dicta el texto
    c.counterAxisAlignItems = 'CENTER'
    c.resizeWithoutConstraints(d.width, 64)
    c.counterAxisSizingMode = 'AUTO' // redimensionar la fija: se vuelve a ajustar al contenido
    for (const k of PADDINGS) c.setBoundVariable(k, variable(p.padding))
    c.setBoundVariable('itemSpacing', variable(p.gap))
    for (const corner of CORNERS) c.setBoundVariable(corner, variable(p.radius))
    c.fills = [paint(p.look.fill)]
    c.strokes = [paint(p.look.border)]
    c.strokeWeight = p.look.borderWeight
    c.strokeAlign = p.look.outside ? 'OUTSIDE' : 'INSIDE'

    const column = api.createFrame()
    column.name = 'Content'
    c.appendChild(column)
    column.layoutMode = 'VERTICAL'
    column.primaryAxisSizingMode = 'AUTO'
    column.layoutSizingHorizontal = 'FILL'
    column.fills = []
    for (const [property, style, color, characters] of [
      ['Title', 'Medium', p.look.title, 'Título'],
      ['Description', 'Regular', p.look.description, 'Descripción de la opción'],
    ]) {
      const text = api.createText()
      text.name = property
      text.fontName = { family: d.fontFamily, style }
      text.characters = characters
      await text.setTextStyleIdAsync(styles.get(`${p.textStyle}/${style}`)!.id)
      text.fills = [paint(color)]
      column.appendChild(text)
      text.layoutSizingHorizontal = 'FILL'
      text.textAutoResize = 'HEIGHT'
      bound.push({ text, property })
    }

    if (p.look.box) {
      const box = api.createFrame()
      box.name = 'Checkbox'
      c.appendChild(box)
      box.resize(p.box, p.box)
      box.clipsContent = false
      for (const corner of CORNERS) box.setBoundVariable(corner, variable(p.boxRadius))
      box.fills = [paint(p.look.box.fill)]
      if (p.look.box.stroke) {
        box.strokes = [paint(p.look.box.stroke)]
        box.strokeWeight = 1
        box.strokeAlign = 'INSIDE'
      }
      if (p.look.box.mark) {
        const v = api.createVector()
        v.name = 'Mark'
        box.appendChild(v)
        v.vectorPaths = [{ windingRule: 'NONE', data: scale(MARKS.checked, p.box / 16) }]
        v.x = (3.5 * p.box) / 16
        v.y = (4.5 * p.box) / 16
        v.fills = []
        v.strokes = [paint(p.look.box.mark)]
        v.strokeWeight = p.box >= 20 ? 2 : 1.5
        v.strokeCap = 'ROUND'
        v.strokeJoin = 'ROUND'
      }
    }
    components.push(c)
  }
  const set = api.combineAsVariants(components, api.currentPage)
  set.name = d.name
  set.setPluginData(CODELOOP_KEY, d.name)
  const keys = new Map<string, string>()
  const defaults: Record<string, string> = { Title: 'Título', Description: 'Descripción de la opción' }
  for (const b of bound) {
    let key = keys.get(b.property)
    if (!key) keys.set(b.property, (key = set.addComponentProperty(b.property, 'TEXT', defaults[b.property])))
    b.text.componentPropertyReferences = { characters: key }
  }
  layoutGrid(set, plans.map((p) => p.name), d.props.checked.values.length * d.props.state.values.length * roles.length)
  api.viewport.scrollAndZoomIntoView([set])
  return { name: d.name, variants: plans.length, roles, rolesCollection }
}
