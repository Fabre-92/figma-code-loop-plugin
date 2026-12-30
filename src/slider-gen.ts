// Slider: variant × size × value × state × color. Barra, tramo relleno (ligados a variables) y botón blanco.
// El botón va dentro de un marco transparente que escala: al estirar se mueve en proporción y sigue redondo.
import { CODELOOP_KEY, layoutGrid, type FigmaApi, type GenerateResult } from './component-gen'
import { parseRef, rolesFor, type ComponentDescriptor } from './descriptor'

export interface SliderDescriptor {
  name: string
  kind: 'slider'
  props: { variant: { values: string[] }; size: { values: string[] }; value: { values: string[] }; state: { values: string[] }; color: { only?: string[] } }
  width: number
  sizes: Record<string, { track: number; thumb: number }>
  track: string
  variants: Record<string, { range: string }>
  disabled: { range: string }
}

export function expandSlider(d: SliderDescriptor, activeRoles: readonly string[]) {
  const p = d?.props
  if (!d?.name || !d.width || !d.track || !d.disabled || !p?.variant?.values?.length || !p.size?.values?.length || !p.value?.values?.length || !p.state?.values?.length)
    throw new Error('Descriptor de slider no válido: faltan name, width, track, disabled o props')
  const roles = rolesFor(d as unknown as ComponentDescriptor, activeRoles)
  const plans = []
  for (const variant of p.variant.values)
    for (const size of p.size.values)
      for (const value of p.value.values)
        for (const state of p.state.values)
          for (const role of roles) {
            const look = state === 'disabled' ? d.disabled : d.variants[variant]
            const dim = d.sizes[size]
            const at = Number(value) / 100
            if (!look || !dim || !(at >= 0 && at <= 1)) throw new Error(`Descriptor de slider: revisa variant ${variant}, size ${size}, value ${value}`)
            plans.push({
              name: `Variant=${variant}, Size=${size}, Value=${value}, State=${state}, Color=${role}`,
              at, ...dim, trackColor: parseRef(d.track, role).name, rangeColor: parseRef(look.range, role).name,
            })
          }
  return { roles, plans }
}

export async function generateSliderComponent(api: FigmaApi, descriptor: unknown, rolesCollection: string, activeRoles: readonly string[]): Promise<GenerateResult> {
  const d = descriptor as SliderDescriptor
  const { roles, plans } = expandSlider(d, activeRoles)
  const col = (await api.variables.getLocalVariableCollectionsAsync()).find((c) => c.name === rolesCollection)
  const colors = new Map((await api.variables.getLocalVariablesAsync('COLOR')).filter((v) => v.variableCollectionId === col?.id).map((v) => [v.name, v]))
  const missing = [...new Set(plans.flatMap((p) => [p.trackColor, p.rangeColor]))].filter((n) => !colors.has(n))
  if (missing.length) throw new Error(`Faltan variables en «${rolesCollection}»: ${missing.join(', ')}. Importa los tokens antes de generar.`)
  const existing = api.currentPage.findOne((n) => n.type === 'COMPONENT_SET' && n.getPluginData(CODELOOP_KEY) === d.name)
  if (existing) throw new Error(`Ya existe un componente "${d.name}" generado en esta página ("${existing.name}"). Bórralo para volver a generarlo.`)

  const paint = (name: string) => api.variables.setBoundVariableForPaint({ type: 'SOLID', color: { r: 0, g: 0, b: 0 } }, 'color', colors.get(name)!)
  const components: ComponentNode[] = []
  for (const p of plans) {
    const c = api.createComponent()
    c.name = p.name
    c.resizeWithoutConstraints(d.width, p.thumb)
    c.clipsContent = false
    c.fills = []
    const bar = (name: string, width: number, color: string, horizontal: ConstraintType) => {
      const r = api.createRectangle()
      r.name = name
      c.appendChild(r)
      r.resize(width, p.track)
      r.x = 0
      r.y = (p.thumb - p.track) / 2
      r.cornerRadius = p.track / 2
      r.fills = [paint(color)]
      r.constraints = { horizontal, vertical: 'CENTER' }
    }
    const x = p.at * (d.width - p.thumb)
    bar('Track', d.width, p.trackColor, 'STRETCH')
    if (p.at > 0) bar('Range', p.at === 1 ? d.width : x + p.thumb / 2, p.rangeColor, p.at === 1 ? 'STRETCH' : 'SCALE')
    const holder = api.createFrame()
    holder.name = 'Thumb'
    c.appendChild(holder)
    holder.resize(p.thumb, p.thumb)
    holder.x = x
    holder.y = 0
    holder.fills = []
    holder.clipsContent = false
    holder.constraints = { horizontal: p.at === 0 ? 'MIN' : p.at === 1 ? 'MAX' : 'SCALE', vertical: 'CENTER' }
    const knob = api.createEllipse()
    holder.appendChild(knob)
    knob.resize(p.thumb, p.thumb)
    knob.fills = [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 } }]
    knob.effects = [{ type: 'DROP_SHADOW', color: { r: 0, g: 0, b: 0, a: 0.3 }, offset: { x: 0, y: 1 }, radius: 3, visible: true, blendMode: 'NORMAL' }]
    knob.constraints = { horizontal: 'CENTER', vertical: 'CENTER' }
    components.push(c)
  }
  const set = api.combineAsVariants(components, api.currentPage)
  set.name = d.name
  set.setPluginData(CODELOOP_KEY, d.name)
  layoutGrid(set, plans.map((p) => p.name), d.props.value.values.length * d.props.state.values.length * roles.length)
  api.viewport.scrollAndZoomIntoView([set])
  return { name: d.name, variants: plans.length, roles, rolesCollection }
}
