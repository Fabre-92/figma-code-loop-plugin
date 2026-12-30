// Component descriptor: JSON declaring a component's API (props/variants) and which
// variable drives each visual property. PURE module (no `figma.*`): validated and expanded here,
// and the generator (component-gen.ts) only walks the result.

/** Reference to a variable: "Space:7", "Radius:1" or "Roles:{color}/9". `Roles` is a logical name. */
export interface VarRef { collection: string; name: string }

export interface SizeSpec {
  /** Without `height` the component hugs its content (like Badge: padding and line height set it). */
  height?: string
  /** Fixed height in px, no variable (Text Area: the Space scale has no such steps). */
  heightPx?: number
  paddingX: string; paddingY?: string; gap: string; radius: string // variable references
  /** Name of the Figma text style (e.g. "Text/2/Medium"): brings size, line height, spacing and weight bound to variables. */
  textStyle: string
}
/** `fill` and/or `stroke` (at least one): an outline variant only has a border. */
export interface VariantSpec { fill?: string; stroke?: string; text: string; states?: Record<string, StateSpec> }
/** What changes in a state compared with the default state. Only write what changes. */
export type StrokeAlign = 'INSIDE' | 'OUTSIDE' | 'CENTER'
export interface StateSpec { fill?: string; stroke?: string; text?: string; strokeWeight?: number; strokeAlign?: StrokeAlign }

export interface ComponentDescriptor {
  name: string
  source?: string
  props: {
    variant: { values: string[]; default: string }
    size: { values: string[]; default: string }
    /** Optional: interactive states (default, hover, pressed, disabled, focus…). */
    state?: { values: string[]; default: string }
    /** `only` limits the roles generated for this component (intersected with the active roles). */
    color: { values: '@roles'; default: string; only?: string[] }
  }
  /** `property` creates an editable TEXT property; `byState` changes text and property in some states. */
  text: { characters: string; fontFamily: string; fontStyle: string; property?: string; byState?: Record<string, { characters: string; property: string }> }
  /** Fixed width in px (form fields): text stays on the left. Without it, the component hugs its content. */
  width?: number
  /** Multiline: text at the top, filling the width and wrapping. */
  multiline?: boolean
  /** Icon on the right, in the text color (Select). */
  icon?: 'chevron-down' | 'plus' | 'info' // `info` goes before the text
  /** Square with no text (Icon Button): side = height. Needs no text, paddingX, gap or textStyle. */
  iconOnly?: boolean
  /** Border width in px (Radix uses 1, inside). */
  strokeWeight?: number
  sizes: Record<string, SizeSpec>
  variants: Record<string, VariantSpec>
}

/** A concrete, expanded variant: Figma name, props and references resolved per role. */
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
  if (!m) throw new Error(`Invalid reference: "${ref}" (expected "Collection:variable")`)
  const name = color === undefined ? m[2] : m[2].split('{color}').join(color)
  if (color === undefined && m[2].includes('{color}')) throw new Error(`"${ref}" uses {color} outside a variant`)
  return { collection: m[1], name }
}

const isPosInt = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0
const isNonEmptyStr = (s: unknown): s is string => typeof s === 'string' && s.trim().length > 0

/** Validates the descriptor shape and returns all problems together (not just the first). */
export function validateDescriptor(d: unknown): asserts d is ComponentDescriptor {
  const errs: string[] = []
  const x = d as Partial<ComponentDescriptor> | null
  if (!x || typeof x !== 'object') throw new Error('The descriptor is not a JSON object')
  if (!isNonEmptyStr(x.name)) errs.push('"name" is missing')
  const variantVals = x.props?.variant?.values
  const sizeVals = x.props?.size?.values
  if (!Array.isArray(variantVals) || variantVals.length === 0 || !variantVals.every(isNonEmptyStr)) errs.push('props.variant.values must be a list of strings')
  if (!Array.isArray(sizeVals) || sizeVals.length === 0 || !sizeVals.every(isNonEmptyStr)) errs.push('props.size.values must be a list of strings')
  const stateVals = x.props?.state?.values
  if (x.props?.state !== undefined) {
    if (!Array.isArray(stateVals) || stateVals.length === 0 || !stateVals.every(isNonEmptyStr)) errs.push('props.state.values must be a list of strings')
    else if (!stateVals.includes(x.props.state.default)) errs.push('props.state.default is not in values')
  }
  const only = x.props?.color?.only
  if (only !== undefined && (!Array.isArray(only) || only.length === 0 || !only.every(isNonEmptyStr))) errs.push('props.color.only must be a list of roles')
  if (x.props?.color?.values !== '@roles') errs.push('props.color.values debe ser "@roles"')
  if (variantVals && x.props?.variant?.default && !variantVals.includes(x.props.variant.default)) errs.push('props.variant.default is not in values')
  if (sizeVals && x.props?.size?.default && !sizeVals.includes(x.props.size.default)) errs.push('props.size.default is not in values')
  if (!isNonEmptyStr(x.props?.color?.default)) errs.push('props.color.default es obligatorio')
  const t = x.text
  if (x.width !== undefined && !isPosInt(x.width)) errs.push('width must be an integer > 0')
  for (const [st, o] of Object.entries(t?.byState ?? {}))
    if (!stateVals?.includes(st) || !isNonEmptyStr(o?.characters) || !isNonEmptyStr(o?.property)) errs.push(`text.byState["${st}"] needs an existing state, characters and property`)
  if (x.strokeWeight !== undefined && !isPosInt(x.strokeWeight)) errs.push('strokeWeight must be an integer > 0')
  if (x.iconOnly && !x.icon) errs.push('iconOnly necesita "icon"')
  if (!x.iconOnly && (!t || !isNonEmptyStr(t.characters) || !isNonEmptyStr(t.fontFamily) || !isNonEmptyStr(t.fontStyle))) errs.push('text necesita characters, fontFamily y fontStyle')

  const checkRef = (where: string, ref: unknown, allowColor: boolean) => {
    if (!isNonEmptyStr(ref)) return errs.push(`${where}: the reference is missing`)
    try { parseRef(ref, allowColor ? 'x' : undefined) } catch (e) { errs.push(`${where}: ${(e as Error).message}`) }
  }
  for (const s of sizeVals ?? []) {
    const sp = x.sizes?.[s]
    if (!sp) { errs.push(`sizes["${s}"] no existe`); continue }
    for (const k of x.iconOnly ? (['height', 'radius'] as const) : (['paddingX', 'gap', 'radius'] as const)) checkRef(`sizes["${s}"].${k}`, sp[k], false)
    for (const k of ['height', 'paddingY'] as const) if (sp[k] !== undefined) checkRef(`sizes["${s}"].${k}`, sp[k], false) // optional
    if (sp.heightPx !== undefined && !isPosInt(sp.heightPx)) errs.push(`sizes["${s}"].heightPx must be an integer > 0`)
    if (!x.iconOnly && !isNonEmptyStr(sp.textStyle)) errs.push(`sizes["${s}"].textStyle is required (text style name, e.g. "Text/2/Medium")`)
  }
  for (const v of variantVals ?? []) {
    const vp = x.variants?.[v]
    if (!vp) { errs.push(`variants["${v}"] no existe`); continue }
    if (vp.fill === undefined && vp.stroke === undefined) errs.push(`variants["${v}"] necesita al menos fill o stroke`)
    for (const k of ['fill', 'stroke', 'text'] as const) {
      if (k !== 'text' && vp[k] === undefined) continue // fill and stroke are optional
      checkRef(`variants["${v}"].${k}`, vp[k], true)
      const ref = vp[k]
      if (isNonEmptyStr(ref) && !ref.startsWith(ROLES_LOGICAL + ':')) errs.push(`variants["${v}"].${k} debe apuntar a "${ROLES_LOGICAL}:{color}/…"`)
    }
    // Every non-default state must be described in every variant.
    for (const st of Array.isArray(stateVals) ? stateVals : []) {
      if (st === x.props?.state?.default) continue
      const sp = vp.states?.[st]
      if (!sp) { errs.push(`variants["${v}"].states["${st}"] no existe`); continue }
      if (sp.fill === undefined && sp.stroke === undefined && sp.text === undefined) errs.push(`variants["${v}"].states["${st}"] changes nothing (fill, stroke or text)`)
      for (const k of ['fill', 'stroke', 'text'] as const) {
        const ref = sp[k]
        if (ref === undefined) continue
        checkRef(`variants["${v}"].states["${st}"].${k}`, ref, true)
        if (isNonEmptyStr(ref) && !ref.startsWith(ROLES_LOGICAL + ':')) errs.push(`variants["${v}"].states["${st}"].${k} debe apuntar a "${ROLES_LOGICAL}:…"`)
      }
      if (sp.strokeWeight !== undefined && !isPosInt(sp.strokeWeight)) errs.push(`variants["${v}"].states["${st}"].strokeWeight must be an integer > 0`)
      if (sp.strokeAlign !== undefined && !['INSIDE', 'OUTSIDE', 'CENTER'].includes(sp.strokeAlign)) errs.push(`variants["${v}"].states["${st}"].strokeAlign is not valid`)
    }
  }
  if (errs.length) throw new Error('Invalid descriptor:\n- ' + errs.join('\n- '))
}

/** Roles actually generated: the ones active in the plugin, trimmed by `props.color.only` if the descriptor asks. */
export function rolesFor(d: ComponentDescriptor, roles: readonly string[]): string[] {
  if (roles.length === 0) throw new Error('No active roles: enable at least one in "Color roles"')
  const only = d.props.color.only
  const out = only ? roles.filter((r) => only.includes(r)) : [...roles]
  if (out.length === 0) throw new Error(`${d.name} is only generated for the roles ${only!.join(', ')} and none is active in "Color roles"`)
  return out
}

/** Expands variant × size × state × role. Each variant already carries its resolved references (state applied). */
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

/** Every variable the generator needs (no duplicates), to report missing ones BEFORE creating anything. */
export function requiredRefs(plans: readonly VariantPlan[]): VarRef[] {
  const seen = new Map<string, VarRef>()
  for (const p of plans)
    for (const r of [p.height, p.paddingX, p.paddingY, p.gap, p.radius, p.fill, p.stroke, p.text]) if (r) seen.set(`${r.collection}:${r.name}`, r)
  return [...seen.values()]
}
