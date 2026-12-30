// Descriptor de componente: JSON que declara la API de un componente (props/variantes) y qué
// variable gobierna cada propiedad visual. Módulo PURO (sin `figma.*`): se valida y se expande aquí,
// y el generador (component-gen.ts) solo recorre el resultado.

/** Referencia a una variable: "Space:7", "Radius:1" o "Roles:{color}/9". `Roles` es un nombre lógico. */
export interface VarRef { collection: string; name: string }

export interface SizeSpec {
  /** Sin `height` el componente se ajusta al contenido (como el Badge: lo dictan padding e interlineado). */
  height?: string
  /** Alto fijo en px, sin variable (Text Area: la escala Space no tiene esos pasos). */
  heightPx?: number
  paddingX: string; paddingY?: string; gap: string; radius: string // referencias a variables
  /** Nombre del estilo de texto de Figma (p. ej. "Text/2/Medium"): trae tamaño, interlineado, espaciado y peso ligados a variables. */
  textStyle: string
}
/** `fill` y/o `stroke` (al menos uno): una variante outline solo tiene borde. */
export interface VariantSpec { fill?: string; stroke?: string; text: string; states?: Record<string, StateSpec> }
/** Qué cambia en un estado respecto al estado por defecto. Solo se escribe lo que cambia. */
export type StrokeAlign = 'INSIDE' | 'OUTSIDE' | 'CENTER'
export interface StateSpec { fill?: string; stroke?: string; text?: string; strokeWeight?: number; strokeAlign?: StrokeAlign }

export interface ComponentDescriptor {
  name: string
  source?: string
  props: {
    variant: { values: string[]; default: string }
    size: { values: string[]; default: string }
    /** Opcional: estados interactivos (default, hover, pressed, disabled, focus…). */
    state?: { values: string[]; default: string }
    /** `only` limita los roles que se generan para este componente (se cruzan con los roles activos). */
    color: { values: '@roles'; default: string; only?: string[] }
  }
  /** `property` crea una propiedad TEXT editable; `byState` cambia texto y propiedad en algunos estados. */
  text: { characters: string; fontFamily: string; fontStyle: string; property?: string; byState?: Record<string, { characters: string; property: string }> }
  /** Ancho fijo en px (campos de formulario): el texto queda a la izquierda. Sin él, se ajusta al contenido. */
  width?: number
  /** Varias líneas: el texto arriba, ocupando el ancho y con salto de línea. */
  multiline?: boolean
  /** Icono a la derecha, con el color del texto (Select). */
  icon?: 'chevron-down' | 'plus' | 'info' // `info` va delante del texto
  /** Cuadrado y sin texto (Icon Button): lado = height. No necesita text, paddingX, gap ni textStyle. */
  iconOnly?: boolean
  /** Grosor del borde en px (Radix usa 1, hacia dentro). */
  strokeWeight?: number
  sizes: Record<string, SizeSpec>
  variants: Record<string, VariantSpec>
}

/** Una variante concreta ya expandida: nombre de Figma, props y referencias resueltas por rol. */
export interface VariantPlan {
  name: string // "Variant=solid, Size=2, Color=primary"
  variant: string; size: string; color: string; state: string | null
  strokeAlign: StrokeAlign
  height: VarRef | null; paddingX: VarRef; paddingY: VarRef | null; gap: VarRef; radius: VarRef
  fill: VarRef | null; stroke: VarRef | null; text: VarRef
  strokeWeight: number
  textStyle: string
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
  const stateVals = x.props?.state?.values
  if (x.props?.state !== undefined) {
    if (!Array.isArray(stateVals) || stateVals.length === 0 || !stateVals.every(isNonEmptyStr)) errs.push('props.state.values debe ser una lista de textos')
    else if (!stateVals.includes(x.props.state.default)) errs.push('props.state.default no está en values')
  }
  const only = x.props?.color?.only
  if (only !== undefined && (!Array.isArray(only) || only.length === 0 || !only.every(isNonEmptyStr))) errs.push('props.color.only debe ser una lista de roles')
  if (x.props?.color?.values !== '@roles') errs.push('props.color.values debe ser "@roles"')
  if (variantVals && x.props?.variant?.default && !variantVals.includes(x.props.variant.default)) errs.push('props.variant.default no está en values')
  if (sizeVals && x.props?.size?.default && !sizeVals.includes(x.props.size.default)) errs.push('props.size.default no está en values')
  if (!isNonEmptyStr(x.props?.color?.default)) errs.push('props.color.default es obligatorio')
  const t = x.text
  if (x.width !== undefined && !isPosInt(x.width)) errs.push('width debe ser un entero > 0')
  for (const [st, o] of Object.entries(t?.byState ?? {}))
    if (!stateVals?.includes(st) || !isNonEmptyStr(o?.characters) || !isNonEmptyStr(o?.property)) errs.push(`text.byState["${st}"] necesita un estado existente, characters y property`)
  if (x.strokeWeight !== undefined && !isPosInt(x.strokeWeight)) errs.push('strokeWeight debe ser un entero > 0')
  if (x.iconOnly && !x.icon) errs.push('iconOnly necesita "icon"')
  if (!x.iconOnly && (!t || !isNonEmptyStr(t.characters) || !isNonEmptyStr(t.fontFamily) || !isNonEmptyStr(t.fontStyle))) errs.push('text necesita characters, fontFamily y fontStyle')

  const checkRef = (where: string, ref: unknown, allowColor: boolean) => {
    if (!isNonEmptyStr(ref)) return errs.push(`${where}: falta la referencia`)
    try { parseRef(ref, allowColor ? 'x' : undefined) } catch (e) { errs.push(`${where}: ${(e as Error).message}`) }
  }
  for (const s of sizeVals ?? []) {
    const sp = x.sizes?.[s]
    if (!sp) { errs.push(`sizes["${s}"] no existe`); continue }
    for (const k of x.iconOnly ? (['height', 'radius'] as const) : (['paddingX', 'gap', 'radius'] as const)) checkRef(`sizes["${s}"].${k}`, sp[k], false)
    for (const k of ['height', 'paddingY'] as const) if (sp[k] !== undefined) checkRef(`sizes["${s}"].${k}`, sp[k], false) // opcionales
    if (sp.heightPx !== undefined && !isPosInt(sp.heightPx)) errs.push(`sizes["${s}"].heightPx debe ser un entero > 0`)
    if (!x.iconOnly && !isNonEmptyStr(sp.textStyle)) errs.push(`sizes["${s}"].textStyle es obligatorio (nombre del estilo de texto, p. ej. "Text/2/Medium")`)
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
    // Cada estado que no es el de por defecto tiene que estar descrito en cada variante.
    for (const st of Array.isArray(stateVals) ? stateVals : []) {
      if (st === x.props?.state?.default) continue
      const sp = vp.states?.[st]
      if (!sp) { errs.push(`variants["${v}"].states["${st}"] no existe`); continue }
      if (sp.fill === undefined && sp.stroke === undefined && sp.text === undefined) errs.push(`variants["${v}"].states["${st}"] no cambia nada (fill, stroke o text)`)
      for (const k of ['fill', 'stroke', 'text'] as const) {
        const ref = sp[k]
        if (ref === undefined) continue
        checkRef(`variants["${v}"].states["${st}"].${k}`, ref, true)
        if (isNonEmptyStr(ref) && !ref.startsWith(ROLES_LOGICAL + ':')) errs.push(`variants["${v}"].states["${st}"].${k} debe apuntar a "${ROLES_LOGICAL}:…"`)
      }
      if (sp.strokeWeight !== undefined && !isPosInt(sp.strokeWeight)) errs.push(`variants["${v}"].states["${st}"].strokeWeight debe ser un entero > 0`)
      if (sp.strokeAlign !== undefined && !['INSIDE', 'OUTSIDE', 'CENTER'].includes(sp.strokeAlign)) errs.push(`variants["${v}"].states["${st}"].strokeAlign no válido`)
    }
  }
  if (errs.length) throw new Error('Descriptor no válido:\n- ' + errs.join('\n- '))
}

/** Roles que realmente se generan: los activos en el plugin, recortados por `props.color.only` si el descriptor lo pide. */
export function rolesFor(d: ComponentDescriptor, roles: readonly string[]): string[] {
  if (roles.length === 0) throw new Error('No hay roles activos: activa al menos uno en "Roles de color"')
  const only = d.props.color.only
  const out = only ? roles.filter((r) => only.includes(r)) : [...roles]
  if (out.length === 0) throw new Error(`${d.name} solo se genera para los roles ${only!.join(', ')} y ninguno está activo en "Roles de color"`)
  return out
}

/** Expande variante × tamaño × estado × rol. Cada variante lleva ya sus referencias resueltas (estado aplicado). */
export function expandVariants(d: ComponentDescriptor, allRoles: readonly string[]): VariantPlan[] {
  const roles = rolesFor(d, allRoles)
  const states = d.props.state?.values ?? [null]
  const out: VariantPlan[] = []
  for (const variant of d.props.variant.values)
    for (const size of d.props.size.values)
      for (const state of states)
        for (const color of roles) {
          const s = d.sizes[size]
          const v = d.variants[variant]
          const o: StateSpec = state && state !== d.props.state!.default ? v.states![state] : {}
          const fill = o.fill ?? v.fill
          const stroke = o.stroke ?? v.stroke
          out.push({
            name: `Variant=${variant}, Size=${size}, ` + (state ? `State=${state}, ` : '') + `Color=${color}`,
            variant, size, color, state,
            height: s.height ? parseRef(s.height) : null, paddingX: parseRef(d.iconOnly ? s.height! : s.paddingX), paddingY: s.paddingY ? parseRef(s.paddingY) : null,
            gap: parseRef(d.iconOnly ? s.height! : s.gap), radius: parseRef(s.radius),
            fill: fill ? parseRef(fill, color) : null, stroke: stroke ? parseRef(stroke, color) : null, text: parseRef(o.text ?? v.text, color),
            strokeWeight: o.strokeWeight ?? d.strokeWeight ?? 1, strokeAlign: o.strokeAlign ?? 'INSIDE',
            textStyle: d.iconOnly ? '' : s.textStyle,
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
