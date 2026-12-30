// Component sets de SOLO TEXTO (Text y Heading): size × weight × color, cada uno con su estilo de texto y
// el color ligado a la variable del rol. Sin fondo ni padding; el contenido se edita con una propiedad "Text".
import { CODELOOP_KEY, layoutGrid, type FigmaApi, type GenerateResult } from './component-gen'
import { parseRef, ROLES_LOGICAL, rolesFor, type ComponentDescriptor } from './descriptor'

export interface TextDescriptor {
  name: string
  kind: 'text'
  props: { size: { values: string[] }; weight: { values: string[] }; color: { only?: string[] } }
  text: { characters: string; fontFamily: string }
  /** Nombre del estilo de texto, con {size} y {Weight}. */
  textStyle: string
  /** Variable de color por rol; `default` para los que no estén. */
  color: Record<string, string>
}

export interface TextPlan { name: string; textStyle: string; font: string; color: string }

export function expandText(d: TextDescriptor, allRoles: readonly string[]) {
  const list = (v: unknown) => Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'string')
  if (!d?.name || !list(d.props?.size?.values) || !list(d.props?.weight?.values) || !d.text?.characters || !d.text.fontFamily || !d.textStyle || !d.color?.default)
    throw new Error('Descriptor de texto no válido: faltan name, props.size, props.weight, text, textStyle o color.default')
  const roles = rolesFor(d as unknown as ComponentDescriptor, allRoles)
  const plans: TextPlan[] = []
  for (const size of d.props.size.values)
    for (const weight of d.props.weight.values)
      for (const role of roles) {
        const font = weight[0].toUpperCase() + weight.slice(1) // regular → Regular (estilo de Inter)
        const ref = parseRef(d.color[role] ?? d.color.default, role)
        if (ref.collection !== ROLES_LOGICAL) throw new Error(`El color debe apuntar a "${ROLES_LOGICAL}:…"`)
        plans.push({ name: `Size=${size}, Weight=${weight}, Color=${role}`, textStyle: d.textStyle.replace('{size}', size).replace('{Weight}', font), font, color: ref.name })
      }
  return { roles, plans }
}

export async function generateTextComponent(api: FigmaApi, descriptor: unknown, rolesCollection: string, activeRoles: readonly string[]): Promise<GenerateResult> {
  const d = descriptor as TextDescriptor
  const { roles, plans } = expandText(d, activeRoles)

  // Todo o nada: variables y estilos se comprueban ANTES de crear un solo nodo.
  const col = (await api.variables.getLocalVariableCollectionsAsync()).find((c) => c.name === rolesCollection)
  const vars = new Map((await api.variables.getLocalVariablesAsync('COLOR')).filter((v) => v.variableCollectionId === col?.id).map((v) => [v.name, v]))
  const missing = [...new Set(plans.map((p) => p.color))].filter((n) => !vars.has(n))
  if (missing.length) throw new Error(`Faltan variables en «${rolesCollection}»: ${missing.join(', ')}. Importa los tokens antes de generar.`)
  const styles = new Map((await api.getLocalTextStylesAsync()).map((s) => [s.name, s]))
  const noStyle = [...new Set(plans.map((p) => p.textStyle))].filter((n) => !styles.has(n))
  if (noStyle.length) throw new Error(`Faltan ${noStyle.length} estilos de texto (${noStyle.slice(0, 5).join(', ')}…). Pulsa antes "Generar estilos de texto".`)
  const existing = api.currentPage.findOne((n) => n.type === 'COMPONENT_SET' && n.getPluginData(CODELOOP_KEY) === d.name)
  if (existing) throw new Error(`Ya existe un componente "${d.name}" generado en esta página ("${existing.name}"). Bórralo para volver a generarlo.`)
  for (const style of new Set(plans.map((p) => p.font))) await api.loadFontAsync({ family: d.text.fontFamily, style })

  const texts = new Map<string, TextNode>()
  const components: ComponentNode[] = []
  for (const p of plans) {
    const c = api.createComponent()
    c.name = p.name
    c.layoutMode = 'HORIZONTAL'
    c.primaryAxisSizingMode = 'AUTO'
    c.counterAxisSizingMode = 'AUTO'
    c.fills = []
    const text = api.createText()
    text.fontName = { family: d.text.fontFamily, style: p.font }
    text.characters = d.text.characters
    await text.setTextStyleIdAsync(styles.get(p.textStyle)!.id)
    text.fills = [api.variables.setBoundVariableForPaint({ type: 'SOLID', color: { r: 0, g: 0, b: 0 } }, 'color', vars.get(p.color)!)]
    c.appendChild(text)
    texts.set(p.name, text)
    components.push(c)
  }
  const set = api.combineAsVariants(components, api.currentPage)
  set.name = d.name
  set.setPluginData(CODELOOP_KEY, d.name)
  const key = set.addComponentProperty('Text', 'TEXT', d.text.characters)
  for (const t of texts.values()) t.componentPropertyReferences = { characters: key }
  layoutGrid(set, plans.map((p) => p.name), d.props.weight.values.length * roles.length)
  api.viewport.scrollAndZoomIntoView([set])
  return { name: d.name, variants: plans.length, roles, rolesCollection }
}
