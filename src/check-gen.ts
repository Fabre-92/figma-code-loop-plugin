// Checkboxes and radios: variant × size × checked × state × color. The mark (✓, dash or dot) is bound to the
// role variable, like the fill and the border. In Checkbox the radius too; Radio is always round.
import { CODELOOP_KEY, layoutGrid, type FigmaApi, type GenerateResult } from './component-gen'
import { parseRef, rolesFor, type ComponentDescriptor } from './descriptor'

interface Look { fill?: string; stroke?: string; mark?: string; strokeWeight?: number }
export interface CheckDescriptor {
  name: string
  kind: 'check'
  /** `circle` (Radio): round, with a center dot. */
  shape?: 'circle' | 'switch' // `switch`: pill with a white thumb, left (off) or right (on)
  props: { variant: { values: string[] }; size: { values: string[] }; checked: { values: string[] }; state: { values: string[] }; color: { only?: string[] } }
  sizes: Record<string, { px: number; width?: number; radius?: string }>
  variants: Record<string, { unchecked: Look; checked: Look }>
  focus: Look
  disabled: Look
}

/** Paths in a 16×16 box (scaled to size). `indeterminate` is the dash. */
export const MARKS: Record<string, string> = { checked: 'M 3.5 8.5 L 6.5 11.5 L 12.5 4.5', indeterminate: 'M 4 8 L 12 8' }
export const scale = (path: string, k: number) => path.replace(/[\d.]+/g, (n) => String(Math.round(Number(n) * k * 100) / 100))
const isOff = (v: string) => v === 'unchecked' || v === 'off'
const CORNERS = ['topLeftRadius', 'topRightRadius', 'bottomLeftRadius', 'bottomRightRadius'] as const

export function expandChecks(d: CheckDescriptor, activeRoles: readonly string[]) {
  const p = d?.props
  if (!d?.name || !p?.variant?.values?.length || !p.size?.values?.length || !p.checked?.values?.length || !p.state?.values?.length || !d.focus || !d.disabled)
    throw new Error('Invalid checkbox descriptor: name, props, focus or disabled are missing')
  const roles = rolesFor(d as unknown as ComponentDescriptor, activeRoles)
  const plans = []
  for (const variant of p.variant.values)
    for (const size of p.size.values)
      for (const checked of p.checked.values)
        for (const state of p.state.values)
          for (const role of roles) {
            const base = d.variants[variant]?.[isOff(checked) ? 'unchecked' : 'checked']
            if (!base || !d.sizes[size]) throw new Error(`Checkbox descriptor: variants.${variant} or sizes.${size} is missing`)
            const over = state === 'focus' ? d.focus : state === 'disabled' ? d.disabled : {}
            const look: Look = { ...base, ...over }
            // Disabled: the mark only exists when checked, and the border only when unchecked or already there.
            if (state === 'disabled' && !base.stroke) delete look.stroke
            const ref = (r?: string) => (r ? parseRef(r, role).name : null)
            plans.push({
              name: `Variant=${variant}, Size=${size}, Checked=${checked}, State=${state}, Color=${role}`,
              px: d.sizes[size].px, radius: d.shape ? null : parseRef(d.sizes[size].radius!), width: d.sizes[size].width ?? d.sizes[size].px,
              thumb: d.shape === 'switch' ? (isOff(checked) ? ('left' as const) : ('right' as const)) : null,
              fill: ref(look.fill), stroke: ref(look.stroke),
              mark: !isOff(checked) ? ref(look.mark) : null, path: d.shape ? null : (MARKS[checked] ?? null),
              strokeWeight: look.strokeWeight ?? 1, outside: state === 'focus',
            })
          }
  return { roles, plans }
}

export async function generateCheckComponent(api: FigmaApi, descriptor: unknown, rolesCollection: string, activeRoles: readonly string[]): Promise<GenerateResult> {
  const d = descriptor as CheckDescriptor
  const { roles, plans } = expandChecks(d, activeRoles)

  // All or nothing: variables are checked BEFORE creating a single node.
  const collections = await api.variables.getLocalVariableCollectionsAsync()
  const index = async (type: 'COLOR' | 'FLOAT', collection: string) => {
    const id = collections.find((c) => c.name === collection)?.id
    return new Map((await api.variables.getLocalVariablesAsync(type)).filter((v) => v.variableCollectionId === id).map((v) => [v.name, v]))
  }
  const colors = await index('COLOR', rolesCollection)
  const radii = await index('FLOAT', 'Radius')
  const missing = [
    ...plans.flatMap((p) => [p.fill, p.stroke, p.mark]).filter((n): n is string => !!n && !colors.has(n)).map((n) => `${rolesCollection}/${n}`),
    ...plans.flatMap((p) => (p.radius && !radii.has(p.radius.name) ? [`Radius/${p.radius.name}`] : [])),
  ]
  if (missing.length) throw new Error(`Missing variables: ${[...new Set(missing)].slice(0, 8).join(', ')}. Import the tokens and apply the scale before generating.`)
  const existing = api.currentPage.findOne((n) => n.type === 'COMPONENT_SET' && n.getPluginData(CODELOOP_KEY) === d.name)
  if (existing) throw new Error(`A "${d.name}" component was already generated on this page ("${existing.name}"). Delete it to generate it again.`)

  const paint = (name: string) => api.variables.setBoundVariableForPaint({ type: 'SOLID', color: { r: 0, g: 0, b: 0 } }, 'color', colors.get(name)!)
  const components: ComponentNode[] = []
  for (const p of plans) {
    const c = api.createComponent()
    c.name = p.name
    c.resizeWithoutConstraints(p.width, p.px)
    c.clipsContent = false
    if (p.radius) for (const corner of CORNERS) c.setBoundVariable(corner, radii.get(p.radius.name)!)
    else c.cornerRadius = p.px / 2
    c.fills = p.fill ? [paint(p.fill)] : []
    if (p.stroke) {
      c.strokes = [paint(p.stroke)]
      c.strokeWeight = p.strokeWeight
      c.strokeAlign = p.outside ? 'OUTSIDE' : 'INSIDE'
    }
    if (p.thumb) {
      const knob = api.createEllipse()
      knob.name = 'Thumb'
      c.appendChild(knob)
      const size = p.px - 4
      knob.resize(size, size)
      knob.x = p.thumb === 'left' ? 2 : p.width - 2 - size
      knob.y = 2
      knob.fills = [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 } }] // fixed white, as in Radix
      knob.effects = [{ type: 'DROP_SHADOW', color: { r: 0, g: 0, b: 0, a: 0.25 }, offset: { x: 0, y: 1 }, radius: 2, visible: true, blendMode: 'NORMAL' }]
      knob.constraints = { horizontal: p.thumb === 'left' ? 'MIN' : 'MAX', vertical: 'CENTER' }
    } else if (p.mark && !p.path) {
      const dot = api.createEllipse()
      dot.name = 'Mark'
      c.appendChild(dot)
      const size = Math.round(p.px * 0.4)
      dot.resize(size, size)
      dot.x = dot.y = (p.px - size) / 2
      dot.fills = [paint(p.mark)]
      dot.constraints = { horizontal: 'SCALE', vertical: 'SCALE' }
    } else if (p.mark && p.path) {
      const v = api.createVector()
      v.name = 'Mark'
      c.appendChild(v)
      v.vectorPaths = [{ windingRule: 'NONE', data: scale(p.path, p.px / 16) }]
      const [x, y] = p.path.match(/[\d.]+/g)!.reduce<[number[], number[]]>((a, n, i) => (a[i % 2].push(Number(n) * p.px / 16), a), [[], []]).map((list) => Math.min(...list))
      v.x = x
      v.y = y
      v.fills = []
      v.strokes = [paint(p.mark)]
      v.strokeWeight = p.px >= 20 ? 2 : 1.5
      v.strokeCap = 'ROUND'
      v.strokeJoin = 'ROUND'
      v.constraints = { horizontal: 'SCALE', vertical: 'SCALE' }
    }
    components.push(c)
  }
  const set = api.combineAsVariants(components, api.currentPage)
  set.name = d.name
  set.setPluginData(CODELOOP_KEY, d.name)
  layoutGrid(set, plans.map((p) => p.name), d.props.checked.values.length * d.props.state.values.length * roles.length)
  api.viewport.scrollAndZoomIntoView([set])
  return { name: d.name, variants: plans.length, roles, rolesCollection }
}
