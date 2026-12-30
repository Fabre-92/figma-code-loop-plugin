// Avatar (circle with initials) and Spinner (eight bars in a circle, static).
import { CODELOOP_KEY, layoutGrid, type FigmaApi, type GenerateResult } from './component-gen'
import { parseRef, rolesFor, type ComponentDescriptor } from './descriptor'

export interface AvatarDescriptor {
  name: string
  kind: 'avatar'
  props: { variant: { values: string[] }; size: { values: string[] }; color: { only?: string[] } }
  text: { characters: string; fontFamily: string }
  sizes: Record<string, { px: number; textStyle: string }>
  variants: Record<string, { fill: string; text: string }>
}
export interface SpinnerDescriptor {
  name: string
  kind: 'spinner'
  props: { size: { values: string[] } }
  sizes: Record<string, number>
  color: string
}

const LEAVES = 8

async function colorsOf(api: FigmaApi, collection: string, needed: string[]) {
  const col = (await api.variables.getLocalVariableCollectionsAsync()).find((c) => c.name === collection)
  const colors = new Map((await api.variables.getLocalVariablesAsync('COLOR')).filter((v) => v.variableCollectionId === col?.id).map((v) => [v.name, v]))
  const missing = [...new Set(needed)].filter((n) => !colors.has(n))
  if (missing.length) throw new Error(`Missing variables in "${collection}": ${missing.join(', ')}. Import the tokens before generating.`)
  return (name: string) => api.variables.setBoundVariableForPaint({ type: 'SOLID', color: { r: 0, g: 0, b: 0 } }, 'color', colors.get(name)!)
}
function assertNew(api: FigmaApi, name: string) {
  const existing = api.currentPage.findOne((n) => n.type === 'COMPONENT_SET' && n.getPluginData(CODELOOP_KEY) === name)
  if (existing) throw new Error(`A "${name}" component was already generated on this page ("${existing.name}"). Delete it to generate it again.`)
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

export async function generateAvatarComponent(api: FigmaApi, descriptor: unknown, rolesCollection: string, activeRoles: readonly string[]): Promise<GenerateResult> {
  const d = descriptor as AvatarDescriptor
  if (!d?.name || !d.text?.characters || !d.text.fontFamily || !d.props?.variant?.values?.length || !d.props.size?.values?.length)
    throw new Error('Invalid avatar descriptor: name, text or props are missing')
  const roles = rolesFor(d as unknown as ComponentDescriptor, activeRoles)
  const plans = d.props.variant.values.flatMap((variant) => d.props.size.values.flatMap((size) => roles.map((role) => {
    const v = d.variants[variant]
    const s = d.sizes[size]
    if (!v || !s) throw new Error(`${d.name} descriptor: variants.${variant} or sizes.${size} is missing`)
    return { name: `Variant=${variant}, Size=${size}, Color=${role}`, ...s, fill: parseRef(v.fill, role).name, ink: parseRef(v.text, role).name }
  })))
  const paint = await colorsOf(api, rolesCollection, plans.flatMap((p) => [p.fill, p.ink]))
  const styles = new Map((await api.getLocalTextStylesAsync()).map((s) => [s.name, s]))
  const noStyle = [...new Set(plans.map((p) => p.textStyle))].filter((n) => !styles.has(n))
  if (noStyle.length) throw new Error(`Missing text styles: ${noStyle.join(', ')}. Click "Generate text styles" first.`)
  assertNew(api, d.name)
  await api.loadFontAsync({ family: d.text.fontFamily, style: 'Medium' })

  const texts: TextNode[] = []
  const components: ComponentNode[] = []
  for (const p of plans) {
    const c = api.createComponent()
    c.name = p.name
    c.layoutMode = 'HORIZONTAL'
    c.resizeWithoutConstraints(p.px, p.px)
    c.primaryAxisSizingMode = 'FIXED'
    c.counterAxisSizingMode = 'FIXED'
    c.primaryAxisAlignItems = 'CENTER'
    c.counterAxisAlignItems = 'CENTER'
    c.cornerRadius = p.px / 2
    c.fills = [paint(p.fill)]
    const text = api.createText()
    text.fontName = { family: d.text.fontFamily, style: 'Medium' }
    text.characters = d.text.characters
    await text.setTextStyleIdAsync(styles.get(p.textStyle)!.id)
    text.fills = [paint(p.ink)]
    c.appendChild(text)
    texts.push(text)
    components.push(c)
  }
  const set = toSet(api, d.name, components, d.props.size.values.length * roles.length)
  const key = set.addComponentProperty('Initials', 'TEXT', d.text.characters)
  for (const t of texts) t.componentPropertyReferences = { characters: key }
  return { name: d.name, variants: plans.length, roles, rolesCollection }
}

/** Transform for a `w`×`l` bar so it sits on radius `i` of a circle with diameter `size`. */
export function leafTransform(i: number, size: number, w: number, l: number): Transform {
  const angle = (i * 2 * Math.PI) / LEAVES
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const r = size / 2 - l / 2
  const x = size / 2 + r * sin
  const y = size / 2 - r * cos
  const round = (n: number) => Math.round(n * 1000) / 1000
  return [
    [round(cos), round(-sin), round(x - (cos * w) / 2 + (sin * l) / 2)],
    [round(sin), round(cos), round(y - (sin * w) / 2 - (cos * l) / 2)],
  ]
}

export async function generateSpinnerComponent(api: FigmaApi, descriptor: unknown, rolesCollection: string): Promise<GenerateResult> {
  const d = descriptor as SpinnerDescriptor
  if (!d?.name || !d.color || !d.sizes || !d.props?.size?.values?.length) throw new Error('Invalid spinner descriptor: name, color, sizes or props are missing')
  const color = parseRef(d.color).name
  const paint = await colorsOf(api, rolesCollection, [color])
  assertNew(api, d.name)
  const components = d.props.size.values.map((size) => {
    const px = d.sizes[size]
    if (!px) throw new Error(`${d.name} descriptor: sizes.${size} is missing`)
    const c = api.createComponent()
    c.name = `Size=${size}`
    c.resizeWithoutConstraints(px, px)
    c.fills = []
    for (let i = 0; i < LEAVES; i++) {
      const leaf = api.createRectangle()
      leaf.name = `Leaf ${i + 1}`
      c.appendChild(leaf)
      const w = px / 8
      const l = px * 0.3
      leaf.resize(w, l)
      leaf.cornerRadius = w / 2
      leaf.relativeTransform = leafTransform(i, px, w, l)
      leaf.fills = [paint(color)]
      leaf.opacity = (i + 1) / LEAVES
      leaf.constraints = { horizontal: 'SCALE', vertical: 'SCALE' }
    }
    return c
  })
  toSet(api, d.name, components, components.length)
  return { name: d.name, variants: components.length, roles: ['neutral'], rolesCollection }
}
