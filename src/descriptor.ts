// Descriptor de componente: JSON que declara la API de un componente (props/variantes) y qué
// variable gobierna cada propiedad visual. Módulo PURO (sin `figma.*`): se valida y se expande aquí,
// y el generador (component-gen.ts) solo recorre el resultado.

/** Referencia a una variable: "Space:7", "Radius:1" o "Roles:{color}/9". `Roles` es un nombre lógico. */
export interface VarRef { collection: string; name: string }

export interface SizeSpec {
  /** Sin `height` el componente se ajusta al contenido (como el Badge: lo dictan padding e interlineado). */
  height?: string
  paddingX: string; paddingY?: string; gap: string; radius: string // referencias a variables
  fontSize: number; lineHeight: number // px fijos (aún no hay tokens de tipografía)
}
/** `fill` y/o `stroke` (al menos uno): una variante outline solo tiene borde. */
export interface VariantSpec { fill?: string; stroke?: string; text: string }

export interface ComponentDescriptor {
  name: string
  source?: string
  props: {
    variant: { values: string[]; default: string }
    size: { values: string[]; default: string }
    color: { values: '@roles'; default: string }
  }
  text: { characters: string; fontFamily: string; fontStyle: string }
  /** Grosor del borde en px (Radix usa 1, hacia dentro). */
  strokeWeight?: number
  sizes: Record<string, SizeSpec>
  variants: Record<string, VariantSpec>
}

/** Una variante concreta ya expandida: nombre de Figma, props y referencias resueltas por rol. */
export interface VariantPlan {
  name: string // "Variant=solid, Size=2, Color=primary"
  variant: string; size: string; color: string
  height: VarRef | null; paddingX: VarRef; paddingY: VarRef | null; gap: VarRef; radius: VarRef
  fill: VarRef | null; stroke: VarRef | null; text: VarRef
  strokeWeight: number
  fontSize: number; lineHeight: number
}

const REF_RE = /^([A-Za-z]+):(.+)$/
export const ROLES_LOGICAL = 'Roles'

export function parseRef(ref: string, color?: string): VarRef {
  const m = REF_RE.exec(ref)
  if (!m) throw new Error(`Referencia no válida: "${ref}" (esperaba "Colección:variable")`)
  const name = color === undefined ? m[2] : m[2].split('{color}').join(color)
  if (color === undefined && m[2].includes('{color}')) throw new Error(`"${ref}" usa {color} fuera de una variante`)
  return { collection: m[1], name }
}

const isPosInt = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0
const isNonEmptyStr = (s: unknown): s is string => typeof s === 'string' && s.trim().length > 0

/** Valida la forma del descriptor y devuelve todos los problemas juntos (no solo el primero). */
export function validateDescriptor(d: unknown): asserts d is ComponentDescriptor {
  const errs: string[] = []
  const x = d as Partial<ComponentDescriptor> | null
  if (!x || typeof x !== 'object') throw new Error('El descriptor no es un objeto JSON')
  if (!isNonEmptyStr(x.name)) errs.push('falta "name"')
  const variantVals = x.props?.variant?.values
  const sizeVals = x.props?.size?.values
  if (!Array.isArray(variantVals) || variantVals.length === 0 || !variantVals.every(isNonEmptyStr)) errs.push('props.variant.values debe ser una lista de textos')
  if (!Array.isArray(sizeVals) || sizeVals.length === 0 || !sizeVals.every(isNonEmptyStr)) errs.push('props.size.values debe ser una lista de textos')
  if (x.props?.color?.values !== '@roles') errs.push('props.color.values debe ser "@roles"')
  if (variantVals && x.props?.variant?.default && !variantVals.includes(x.props.variant.default)) errs.push('props.variant.default no está en values')
  if (sizeVals && x.props?.size?.default && !sizeVals.includes(x.props.size.default)) errs.push('props.size.default no está en values')
  if (!isNonEmptyStr(x.props?.color?.default)) errs.push('props.color.default es obligatorio')
  const t = x.text
  if (x.strokeWeight !== undefined && !isPosInt(x.strokeWeight)) errs.push('strokeWeight debe ser un entero > 0')
  if (!t || !isNonEmptyStr(t.characters) || !isNonEmptyStr(t.fontFamily) || !isNonEmptyStr(t.fontStyle)) errs.push('text necesita characters, fontFamily y fontStyle')

  const checkRef = (where: string, ref: unknown, allowColor: boolean) => {
    if (!isNonEmptyStr(ref)) return errs.push(`${where}: falta la referencia`)
    try { parseRef(ref, allowColor ? 'x' : undefined) } catch (e) { errs.push(`${where}: ${(e as Error).message}`) }
  }
  for (const s of sizeVals ?? []) {
    const sp = x.sizes?.[s]
    if (!sp) { errs.push(`sizes["${s}"] no existe`); continue }
    for (const k of ['paddingX', 'gap', 'radius'] as const) checkRef(`sizes["${s}"].${k}`, sp[k], false)
    for (const k of ['height', 'paddingY'] as const) if (sp[k] !== undefined) checkRef(`sizes["${s}"].${k}`, sp[k], false) // opcionales
    if (!isPosInt(sp.fontSize)) errs.push(`sizes["${s}"].fontSize debe ser un entero > 0`)
    if (!isPosInt(sp.lineHeight)) errs.push(`sizes["${s}"].lineHeight debe ser un entero > 0`)
  }
  for (const v of variantVals ?? []) {
    const vp = x.variants?.[v]
    if (!vp) { errs.push(`variants["${v}"] no existe`); continue }
    if (vp.fill === undefined && vp.stroke === undefined) errs.push(`variants["${v}"] necesita al menos fill o stroke`)
    for (const k of ['fill', 'stroke', 'text'] as const) {
      if (k !== 'text' && vp[k] === undefined) continue // fill y stroke son opcionales
      checkRef(`variants["${v}"].${k}`, vp[k], true)
      const ref = vp[k]
      if (isNonEmptyStr(ref) && !ref.startsWith(ROLES_LOGICAL + ':')) errs.push(`variants["${v}"].${k} debe apuntar a "${ROLES_LOGICAL}:{color}/…"`)
    }
  }
  if (errs.length) throw new Error('Descriptor no válido:\n- ' + errs.join('\n- '))
}

/** Expande variante × tamaño × rol. Orden: variante, tamaño, rol (como la matriz de la página de referencia). */
export function expandVariants(d: ComponentDescriptor, roles: readonly string[]): VariantPlan[] {
  if (roles.length === 0) throw new Error('No hay roles activos: activa al menos uno en "Roles de color"')
  const out: VariantPlan[] = []
  for (const variant of d.props.variant.values)
    for (const size of d.props.size.values)
      for (const color of roles) {
        const s = d.sizes[size]
        const v = d.variants[variant]
        out.push({
          name: `Variant=${variant}, Size=${size}, Color=${color}`,
          variant, size, color,
          height: s.height ? parseRef(s.height) : null, paddingX: parseRef(s.paddingX), paddingY: s.paddingY ? parseRef(s.paddingY) : null,
          gap: parseRef(s.gap), radius: parseRef(s.radius),
          fill: v.fill ? parseRef(v.fill, color) : null, stroke: v.stroke ? parseRef(v.stroke, color) : null, text: parseRef(v.text, color),
          strokeWeight: d.strokeWeight ?? 1,
          fontSize: s.fontSize, lineHeight: s.lineHeight,
        })
      }
  return out
}

/** Todas las variables que el generador necesita (sin repetir), para avisar de las que faltan ANTES de crear nada. */
export function requiredRefs(plans: readonly VariantPlan[]): VarRef[] {
  const seen = new Map<string, VarRef>()
  for (const p of plans)
    for (const r of [p.height, p.paddingX, p.paddingY, p.gap, p.radius, p.fill, p.stroke, p.text]) if (r) seen.set(`${r.collection}:${r.name}`, r)
  return [...seen.values()]
}
