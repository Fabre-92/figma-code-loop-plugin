// Paneles flotantes: Dialog / Alert Dialog, Popover, Hover Card, Tooltip y la lista abierta de Select.
import type { FigmaApi, GenerateResult } from './component-gen'
import { parseRef, rolesFor, type ComponentDescriptor } from './descriptor'
import { prepare, toSet } from './nav-gen'

interface PanelSize {
  width: number
  padding: string
  gap: string
  radius: string
  textStyle: string
  titleStyle?: string
  buttonHeight?: string
  buttonPadding?: string
  buttonRadius?: string
  avatar?: number
}
export interface PanelDescriptor {
  name: string
  kind: 'dialog' | 'popover' | 'hover-card'
  props: { size: { values: string[] } }
  fontFamily: string
  content: Record<string, string>
  sizes: Record<string, PanelSize>
  colors: Record<string, string>
}
export interface TooltipDescriptor {
  name: string
  kind: 'tooltip'
  props: { side: { values: string[] } }
  fontFamily: string
  content: { text: string }
  paddingX: string
  paddingY: string
  radius: string
  textStyle: string
  colors: { fill: string; text: string }
}
export interface SelectContentDescriptor {
  name: string
  kind: 'select-content'
  props: { variant: { values: string[] }; size: { values: string[] }; color: { only?: string[] } }
  width: number
  fontFamily: string
  items: string[]
  checked: number
  highlighted: number
  sizes: Record<string, { padding: string; paddingX: string; paddingY: string; radius: string; itemRadius: string; textStyle: string }>
  variants: Record<string, { fill: string; text: string }>
  colors: { panel: string; border: string; text: string }
}

const CORNERS = ['topLeftRadius', 'topRightRadius', 'bottomLeftRadius', 'bottomRightRadius'] as const
const PADDINGS = ['paddingLeft', 'paddingRight', 'paddingTop', 'paddingBottom'] as const
const SHADOW: DropShadowEffect = { type: 'DROP_SHADOW', color: { r: 0, g: 0, b: 0, a: 0.14 }, offset: { x: 0, y: 12 }, radius: 32, visible: true, blendMode: 'NORMAL' }

/** Recoge los textos por nombre de propiedad y los expone en el panel del component set. */
function textProps() {
  const bound: { name: string; value: string; node: TextNode }[] = []
  return {
    add: (name: string, value: string, node: TextNode) => void bound.push({ name, value, node }),
    apply(set: ComponentSetNode) {
      const keys = new Map<string, string>()
      for (const b of bound) {
        let key = keys.get(b.name)
        if (!key) keys.set(b.name, (key = set.addComponentProperty(b.name, 'TEXT', b.value)))
        b.node.componentPropertyReferences = { characters: key }
      }
    },
  }
}

export async function generatePanelComponent(api: FigmaApi, descriptor: unknown, rolesCollection: string): Promise<GenerateResult> {
  const d = descriptor as PanelDescriptor
  if (!d?.name || !d.fontFamily || !d.content || !d.colors || !d.props?.size?.values?.length)
    throw new Error('Descriptor de panel no válido: faltan name, fontFamily, content, colors o props')
  const c_ = Object.fromEntries(Object.entries(d.colors).map(([k, v]) => [k, parseRef(v).name]))
  const plans = d.props.size.values.map((size) => {
    const s = d.sizes[size]
    if (!s) throw new Error(`Descriptor de ${d.name}: falta sizes.${size}`)
    return { name: `Size=${size}`, s }
  })
  const floats = plans.flatMap(({ s }) => [s.padding, s.gap, s.radius, s.buttonHeight, s.buttonPadding, s.buttonRadius].filter((r): r is string => !!r).map((r) => parseRef(r)))
  const styles = plans.flatMap(({ s }) => [`${s.textStyle}/Regular`, `${s.textStyle}/Medium`, ...(s.titleStyle ? [s.titleStyle] : [])])
  const k = await prepare(api, d.name, d.fontFamily, rolesCollection, Object.values(c_), floats, styles)
  const v = (ref: string) => k.variable(parseRef(ref))
  const props = textProps()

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
  const wrapped = async (parent: FrameNode | ComponentNode, prop: string, value: string, style: string, color: string) => {
    const t = await k.text(parent, value, style, color)
    t.layoutSizingHorizontal = 'FILL'
    t.textAutoResize = 'HEIGHT'
    props.add(prop, value, t)
  }

  const components: ComponentNode[] = []
  for (const { name, s } of plans) {
    const c = api.createComponent()
    c.name = name
    c.layoutMode = d.kind === 'hover-card' ? 'HORIZONTAL' : 'VERTICAL'
    c.resizeWithoutConstraints(s.width, 40)
    c.primaryAxisSizingMode = d.kind === 'hover-card' ? 'FIXED' : 'AUTO'
    c.counterAxisSizingMode = d.kind === 'hover-card' ? 'AUTO' : 'FIXED'
    for (const side of PADDINGS) c.setBoundVariable(side, v(s.padding))
    c.setBoundVariable('itemSpacing', v(s.gap))
    for (const corner of CORNERS) c.setBoundVariable(corner, v(s.radius))
    c.fills = [k.paint(c_.panel)]
    c.strokes = [k.paint(c_.border)]
    c.strokeWeight = 1
    c.strokeAlign = 'INSIDE'
    c.effects = [SHADOW]

    if (d.kind === 'popover') {
      await wrapped(c, 'Text', d.content.text, `${s.textStyle}/Regular`, c_.title)
    } else if (d.kind === 'hover-card') {
      const avatar = api.createFrame()
      avatar.name = 'Avatar'
      c.appendChild(avatar)
      avatar.layoutMode = 'HORIZONTAL'
      avatar.primaryAxisSizingMode = 'FIXED'
      avatar.counterAxisSizingMode = 'FIXED'
      avatar.resize(s.avatar!, s.avatar!)
      avatar.primaryAxisAlignItems = 'CENTER'
      avatar.counterAxisAlignItems = 'CENTER'
      avatar.cornerRadius = s.avatar! / 2
      avatar.fills = [k.paint(c_.avatarFill)]
      props.add('Initials', d.content.initials, await k.text(avatar, d.content.initials, `${s.textStyle}/Medium`, c_.avatarText))
      const body = stack(c, 'Body', 'VERTICAL')
      body.itemSpacing = 2
      await wrapped(body, 'Name', d.content.name, `${s.textStyle}/Medium`, c_.title)
      await wrapped(body, 'Description', d.content.description, `${s.textStyle}/Regular`, c_.text)
    } else {
      await wrapped(c, 'Title', d.content.title, s.titleStyle!, c_.title)
      await wrapped(c, 'Description', d.content.description, `${s.textStyle}/Regular`, c_.text)
      const footer = stack(c, 'Actions', 'HORIZONTAL')
      footer.primaryAxisAlignItems = 'MAX'
      footer.setBoundVariable('itemSpacing', v(s.gap))
      for (const [prop, value, fill, ink] of [['Cancel', d.content.cancel, c_.cancelFill, c_.cancelText], ['Action', d.content.action, c_.actionFill, c_.actionText]]) {
        const button = api.createFrame()
        button.name = prop
        footer.appendChild(button)
        button.layoutMode = 'HORIZONTAL'
        button.primaryAxisSizingMode = 'AUTO'
        button.counterAxisSizingMode = 'FIXED'
        button.primaryAxisAlignItems = 'CENTER'
        button.counterAxisAlignItems = 'CENTER'
        button.setBoundVariable('height', v(s.buttonHeight!))
        button.setBoundVariable('paddingLeft', v(s.buttonPadding!))
        button.setBoundVariable('paddingRight', v(s.buttonPadding!))
        for (const corner of CORNERS) button.setBoundVariable(corner, v(s.buttonRadius!))
        button.fills = [k.paint(fill)]
        props.add(prop, value, await k.text(button, value, `${s.textStyle}/Medium`, ink))
      }
    }
    components.push(c)
  }
  props.apply(toSet(api, d.name, components, components.length))
  return { name: d.name, variants: components.length, roles: ['neutral'], rolesCollection }
}

/** `Side` es el lado del disparador en el que aparece el tooltip: la flecha apunta hacia el lado contrario. */
const ARROWS: Record<string, string> = {
  top: 'M 0 0 L 10 0 L 5 5 Z',
  bottom: 'M 0 5 L 5 0 L 10 5 Z',
  left: 'M 0 0 L 5 5 L 0 10 Z',
  right: 'M 5 0 L 5 10 L 0 5 Z',
}

export async function generateTooltipComponent(api: FigmaApi, descriptor: unknown, rolesCollection: string): Promise<GenerateResult> {
  const d = descriptor as TooltipDescriptor
  if (!d?.name || !d.fontFamily || !d.content?.text || !d.colors || !d.props?.side?.values?.length)
    throw new Error('Descriptor de tooltip no válido: faltan name, fontFamily, content, colors o props')
  const unknown = d.props.side.values.filter((s) => !ARROWS[s])
  if (unknown.length) throw new Error(`Descriptor de ${d.name}: lado desconocido «${unknown.join(', ')}»`)
  const fill = parseRef(d.colors.fill).name
  const ink = parseRef(d.colors.text).name
  const [px, py, radius] = [d.paddingX, d.paddingY, d.radius].map((r) => parseRef(r))
  const k = await prepare(api, d.name, d.fontFamily, rolesCollection, [fill, ink], [px, py, radius], [`${d.textStyle}/Regular`])
  const props = textProps()
  const components: ComponentNode[] = []
  for (const side of d.props.side.values) {
    const c = api.createComponent()
    c.name = `Side=${side}`
    c.layoutMode = side === 'top' || side === 'bottom' ? 'VERTICAL' : 'HORIZONTAL'
    c.primaryAxisSizingMode = 'AUTO'
    c.counterAxisSizingMode = 'AUTO'
    c.counterAxisAlignItems = 'CENTER'
    c.itemSpacing = 0
    c.fills = []
    const bubble = api.createFrame()
    bubble.name = 'Bubble'
    c.appendChild(bubble)
    bubble.layoutMode = 'HORIZONTAL'
    bubble.primaryAxisSizingMode = 'AUTO'
    bubble.counterAxisSizingMode = 'AUTO'
    bubble.setBoundVariable('paddingLeft', k.variable(px))
    bubble.setBoundVariable('paddingRight', k.variable(px))
    bubble.setBoundVariable('paddingTop', k.variable(py))
    bubble.setBoundVariable('paddingBottom', k.variable(py))
    for (const corner of CORNERS) bubble.setBoundVariable(corner, k.variable(radius))
    bubble.fills = [k.paint(fill)]
    props.add('Text', d.content.text, await k.text(bubble, d.content.text, `${d.textStyle}/Regular`, ink))
    const arrow = api.createVector()
    arrow.name = 'Arrow'
    arrow.vectorPaths = [{ windingRule: 'NONZERO', data: ARROWS[side] }]
    arrow.strokes = []
    arrow.fills = [k.paint(fill)]
    if (side === 'bottom' || side === 'right') c.insertChild(0, arrow)
    else c.appendChild(arrow)
    components.push(c)
  }
  props.apply(toSet(api, d.name, components, components.length))
  return { name: d.name, variants: components.length, roles: ['neutral'], rolesCollection }
}

export async function generateSelectContentComponent(api: FigmaApi, descriptor: unknown, rolesCollection: string, activeRoles: readonly string[]): Promise<GenerateResult> {
  const d = descriptor as SelectContentDescriptor
  if (!d?.name || !d.width || !d.fontFamily || !d.items?.length || !d.colors || !d.props?.variant?.values?.length || !d.props.size?.values?.length)
    throw new Error('Descriptor de select no válido: faltan name, width, fontFamily, items, colors o props')
  const roles = rolesFor(d as unknown as ComponentDescriptor, activeRoles)
  const plans = d.props.variant.values.flatMap((variant) => d.props.size.values.flatMap((size) => roles.map((role) => {
    const v = d.variants[variant]
    const s = d.sizes[size]
    if (!v || !s) throw new Error(`Descriptor de ${d.name}: falta variants.${variant} o sizes.${size}`)
    return {
      name: `Variant=${variant}, Size=${size}, Color=${role}`, textStyle: `${s.textStyle}/Regular`,
      padding: parseRef(s.padding), paddingX: parseRef(s.paddingX), paddingY: parseRef(s.paddingY), radius: parseRef(s.radius), itemRadius: parseRef(s.itemRadius),
      fill: parseRef(v.fill, role).name, ink: parseRef(v.text, role).name,
      panel: parseRef(d.colors.panel).name, border: parseRef(d.colors.border).name, text: parseRef(d.colors.text).name,
    }
  })))
  const k = await prepare(api, d.name, d.fontFamily, rolesCollection, plans.flatMap((p) => [p.fill, p.ink, p.panel, p.border, p.text]),
    plans.flatMap((p) => [p.padding, p.paddingX, p.paddingY, p.radius, p.itemRadius]), plans.map((p) => p.textStyle))
  const props = textProps()
  const components: ComponentNode[] = []
  for (const p of plans) {
    const c = api.createComponent()
    c.name = p.name
    c.layoutMode = 'VERTICAL'
    c.resizeWithoutConstraints(d.width, 40)
    c.primaryAxisSizingMode = 'AUTO'
    c.counterAxisSizingMode = 'FIXED'
    for (const side of PADDINGS) c.setBoundVariable(side, k.variable(p.padding))
    for (const corner of CORNERS) c.setBoundVariable(corner, k.variable(p.radius))
    c.fills = [k.paint(p.panel)]
    c.strokes = [k.paint(p.border)]
    c.strokeWeight = 1
    c.strokeAlign = 'INSIDE'
    c.effects = [SHADOW]
    for (const [i, item] of d.items.entries()) {
      const on = i === d.highlighted
      const row = api.createFrame()
      row.name = item
      c.appendChild(row)
      row.layoutMode = 'HORIZONTAL'
      row.counterAxisAlignItems = 'CENTER'
      row.itemSpacing = 8
      row.layoutSizingHorizontal = 'FILL'
      row.layoutSizingVertical = 'HUG'
      row.setBoundVariable('paddingLeft', k.variable(p.paddingX))
      row.setBoundVariable('paddingRight', k.variable(p.paddingX))
      row.setBoundVariable('paddingTop', k.variable(p.paddingY))
      row.setBoundVariable('paddingBottom', k.variable(p.paddingY))
      for (const corner of CORNERS) row.setBoundVariable(corner, k.variable(p.itemRadius))
      row.fills = on ? [k.paint(p.fill)] : []
      const check = await k.text(row, '✓', p.textStyle, on ? p.ink : p.text)
      check.name = 'Check'
      check.opacity = i === d.checked ? 1 : 0 // invisible en las demás: así los textos quedan alineados
      props.add(`Option ${i + 1}`, item, await k.text(row, item, p.textStyle, on ? p.ink : p.text))
    }
    components.push(c)
  }
  props.apply(toSet(api, d.name, components, d.props.size.values.length * roles.length))
  return { name: d.name, variants: components.length, roles, rolesCollection }
}
