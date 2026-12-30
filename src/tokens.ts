// Pure token logic (no `figma.*`): can be tested in Node.

export interface CodeloopMeta {
  cssVar?: string
  file?: string
  editable?: boolean
  derivedFrom?: string[]
  modes?: { light: string; dark: string }
  neutral?: boolean
}
export interface Leaf {
  $type: string
  $value: number | string
  $description?: string
  $extensions?: { codeloop?: CodeloopMeta }
}
export type TokenTree = Record<string, Leaf | Record<string, Leaf> | Record<string, Record<string, Leaf>>>

/** A flattened token, ready to become a Figma Variable. */
export interface FlatToken {
  collection: string // "Radius", "Scaling"
  name: string // "factor", "1", "scaling"
  value: number
  cssVar?: string
  editable: boolean
  description?: string
}

const isLeaf = (n: unknown): n is Leaf => typeof n === 'object' && n !== null && '$value' in n
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** "3px" -> 3 ; 1.5 -> 1.5. Numeric Figma Variables have no unit. */
export function toNumber(value: number | string, where: string): number {
  if (typeof value === 'number') return value
  const m = /^(-?[\d.]+)px$/.exec(value.trim())
  if (!m) throw new Error(`Valor no soportado en ${where}: "${value}"`)
  return Number(m[1])
}

/**
 * A top-level group = a collection.
 *  - { radius: { factor, 1, 2 } } -> "Radius" collection with variables factor, 1, 2
 *  - { scaling: <leaf> }          -> "Scaling" collection with the variable "scaling"
 */
export function flattenTokens(tree: TokenTree): FlatToken[] {
  const out: FlatToken[] = []
  const push = (collection: string, name: string, leaf: Leaf) => {
    const meta = leaf.$extensions?.codeloop
    out.push({
      collection,
      name,
      value: toNumber(leaf.$value, `${collection}/${name}`),
      cssVar: meta?.cssVar,
      editable: meta?.editable === true,
      description: leaf.$description,
    })
  }
  for (const [group, node] of Object.entries(tree)) {
    if (group === 'color') continue // colors have modes: see flattenColors
    if (group === 'typography') continue // two levels (kind → step): see flattenTypography
    if (group === 'roles') continue // role -> family (text, not numeric): read by the component generator, not by this flattening
    if (isLeaf(node)) push(capitalize(group), group, node)
    else for (const [name, leaf] of Object.entries(node as Record<string, Leaf>)) push(capitalize(group), name, leaf)
  }
  return out
}

export interface TypographyVar { name: string; value: number; cssVar?: string }

/** Typography → numeric variables in the `Typography` collection. Letter spacing goes from em to % (what Figma uses). */
export function flattenTypography(tree: TokenTree): TypographyVar[] {
  const t = (tree as Record<string, unknown>).typography as Record<string, Record<string, Leaf>> | undefined
  if (!t) return []
  const names: Record<string, string> = { fontSize: 'font-size', lineHeight: 'line-height', headingLineHeight: 'heading-line-height', letterSpacing: 'letter-spacing', fontWeight: 'font-weight' }
  const out: TypographyVar[] = []
  for (const [group, prefix] of Object.entries(names))
    for (const [step, leaf] of Object.entries(t[group] ?? {})) {
      const raw = toNumber(leaf.$value, `typography/${group}/${step}`)
      out.push({ name: `${prefix}/${step}`, value: group === 'letterSpacing' ? Math.round(raw * 100 * 10000) / 10000 : raw, cssVar: leaf.$extensions?.codeloop?.cssVar })
    }
  return out
}

export const MAX_STEPS = 26

/** "Full" radius (pill). Fixed value, NOT from the scale: a 999 px corner is never too small. */
export const RADIUS_FULL = 999

/**
 * MASTER SCALE: one base and one ratio generate Radius and Space together (changing one moves both).
 *  - Radius takes steps 1…N of the scale (max 6) and also has `full` separately (RADIUS_FULL).
 *  - Space uses the same formula with more steps (up to 26) and, optionally, steps below the base.
 * With base 3 and ratio 1.4: Radius = 3 4 6 8 12 16 (the Radix scale) and Space = 3 4 6 8 12 16 23 32 44 62.
 */
export const SCALE_DEFAULTS = {
  base: 3,
  ratio: 1.4,
  radius: { steps: 6, max: 6 },
  space: { steps: 10, below: 0, max: MAX_STEPS },
} as const

export interface MasterScaleInput { base: number; ratio: number; radiusSteps: number; spaceSteps: number; spaceBelow: number }

/**
 * Geometric scale: value(i) = round(base × ratio^i), with i = −below … steps−1.
 *  - `steps` counts the base and the steps above it (steps ≥ 1).
 *  - `below` adds steps under the base (smallest values first).
 * The base sits at position `below + 1`. Always integers; a step that rounds to 0 is an error.
 */
export function calcScale(input: { base: number; ratio: number; steps: number; below?: number; max?: number }): number[] {
  const { base, ratio, steps, below = 0 } = input
  const limit = Math.min(input.max ?? MAX_STEPS, MAX_STEPS)
  if (!Number.isFinite(base) || base <= 0) throw new Error('The base must be a number greater than 0')
  if (!Number.isFinite(ratio) || ratio <= 0) throw new Error('The ratio must be a number greater than 0')
  if (!Number.isInteger(steps) || steps < 1) throw new Error('Steps must be an integer of at least 1')
  if (!Number.isInteger(below) || below < 0) throw new Error('Steps below the base must be an integer of 0 or more')
  if (below + steps > limit) throw new Error(`At most ${limit} in total (below + steps); currently ${below + steps}`)
  const values = Array.from({ length: below + steps }, (_, k) => Math.round(base * ratio ** (k - below)))
  const zero = values.indexOf(0)
  if (zero !== -1) throw new Error(`Step ${zero + 1} comes out as 0: reduce the steps below or raise the base`)
  return values
}

/** Computes Radius and Space with the same base and ratio. Validates both before anyone writes anything. */
export function calcMasterScale(i: MasterScaleInput): { radius: number[]; space: number[] } {
  const withPrefix = <T>(label: string, f: () => T): T => {
    try { return f() } catch (e) { throw new Error(`${label}: ${e instanceof Error ? e.message : String(e)}`) }
  }
  const radius = withPrefix('Radius', () => calcScale({ base: i.base, ratio: i.ratio, steps: i.radiusSteps, below: 0, max: SCALE_DEFAULTS.radius.max }))
  const space = withPrefix('Space', () => calcScale({ base: i.base, ratio: i.ratio, steps: i.spaceSteps, below: i.spaceBelow, max: SCALE_DEFAULTS.space.max }))
  return { radius, space }
}

// ---------------------------------------------------------------- color

export interface Rgba { r: number; g: number; b: number; a: number }

/** "#3e63dd" | "#3e63ddcc" -> {r,g,b,a} with 0-1 channels, as Figma requires. */
export function hexToRgba(hex: string): Rgba {
  const m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(hex.trim())
  if (!m) throw new Error(`Invalid color: "${hex}"`)
  const n = parseInt(m[1], 16)
  return {
    r: ((n >> 16) & 255) / 255,
    g: ((n >> 8) & 255) / 255,
    b: (n & 255) / 255,
    a: m[2] ? parseInt(m[2], 16) / 255 : 1,
  }
}

/** A color token with its two modes, ready for a Figma Variable of type COLOR. */
export interface FlatColor {
  name: string // "indigo/9": the slash creates a group per family in the Variables panel
  family: string
  light: Rgba
  dark: Rgba
  cssVar?: string
  neutral: boolean
}

export function flattenColors(tree: TokenTree): FlatColor[] {
  const group = tree.color as Record<string, Record<string, Leaf>> | undefined
  if (!group) return []
  const out: FlatColor[] = []
  for (const [family, steps] of Object.entries(group)) {
    for (const [step, leaf] of Object.entries(steps)) {
      const meta = leaf.$extensions?.codeloop
      if (!meta?.modes?.light || !meta.modes.dark) throw new Error(`color/${family}/${step} no tiene modes.light y modes.dark`)
      out.push({
        name: `${family}/${step}`,
        family,
        light: hexToRgba(meta.modes.light),
        dark: hexToRgba(meta.modes.dark),
        cssVar: meta.cssVar,
        neutral: meta.neutral === true,
      })
    }
  }
  return out
}

// ------------------------------------------------------------------ roles

/** A role is a name YOU choose (primary, danger…) that points to a Radix family. */
export interface Role { name: string; family: string }
export interface RoleDefault extends Role { group: 'Neutral' | 'Brand' | 'Status'; enabled: boolean }

/** Starting roles: optional brand ones (secondary and tertiary off) and status ones with a default color. */
export const DEFAULT_ROLES: readonly RoleDefault[] = [
  { name: 'neutral', family: 'gray', group: 'Neutral', enabled: true },
  { name: 'primary', family: 'indigo', group: 'Brand', enabled: true },
  { name: 'secondary', family: 'violet', group: 'Brand', enabled: false },
  { name: 'tertiary', family: 'teal', group: 'Brand', enabled: false },
  { name: 'danger', family: 'crimson', group: 'Status', enabled: true },
  { name: 'success', family: 'green', group: 'Status', enabled: true },
  { name: 'warning', family: 'amber', group: 'Status', enabled: true },
  { name: 'info', family: 'blue', group: 'Status', enabled: true },
]

/** The role name becomes a variable group ("primary/9"): no slashes, capitals or spaces. */
export const ROLE_NAME_RE = /^[a-z][a-z0-9-]{0,29}$/

export function validateRoles(roles: readonly Role[]): void {
  const seen = new Set<string>()
  for (const r of roles) {
    if (!ROLE_NAME_RE.test(r.name))
      throw new Error(`Invalid role name: "${r.name}" (lowercase, numbers and hyphens; starts with a letter; max 30)`)
    if (seen.has(r.name)) throw new Error(`Repeated role: "${r.name}"`)
    seen.add(r.name)
  }
}

/** Distinct families used by the roles (each one is imported once as a primitive). */
export const familiesOf = (roles: readonly Role[]): string[] => [...new Set(roles.map((r) => r.family))]

/** Keeps only the chosen families. A family missing from the manifest is an error, not ignored. */
export function selectFamilies(colors: FlatColor[], families: readonly string[]): FlatColor[] {
  const available = new Set(colors.map((c) => c.family))
  const unknown = families.filter((f) => !available.has(f))
  if (unknown.length) throw new Error(`Color families not in the manifest: ${unknown.join(', ')}`)
  const wanted = new Set(families)
  return colors.filter((c) => wanted.has(c.family))
}

// ------------------------------------------------- closest family to a hex

/** "#abc", "abc", "#AABBCC" or "aabbcc" -> "#aabbcc"; anything else -> null. */
export function normalizeHex(raw: string): string | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(raw.trim())
  if (!m) return null
  const h = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1]
  return '#' + h.toLowerCase()
}

/** hex -> CIELAB (D65). Compared in Lab because the distance resembles perceived difference. */
function hexToLab(hex: string): [number, number, number] {
  const { r, g, b } = hexToRgba(hex)
  const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  const [R, G, B] = [lin(r), lin(g), lin(b)]
  const x = (0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047
  const y = 0.2126 * R + 0.7152 * G + 0.0722 * B
  const z = (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883
  const f = (v: number) => (v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116)
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))]
}

export interface FamilyInfo { hex: string; neutral: boolean }

/** "Representative" color of each family: its step 9 in light (the Radix solid brand color). */
export function familyPalette(tree: TokenTree): Record<string, FamilyInfo> {
  const group = (tree.color ?? {}) as Record<string, Record<string, Leaf>>
  const out: Record<string, FamilyInfo> = {}
  for (const [family, steps] of Object.entries(group)) {
    const meta = steps['9']?.$extensions?.codeloop
    if (meta?.modes?.light) out[family] = { hex: meta.modes.light, neutral: meta.neutral === true }
  }
  return out
}

export interface FamilyMatch { family: string; distance: number }

/** Family whose step 9 is closest to the hex. distance 0 = exact; ~30 or more = very approximate. */
export function nearestFamily(hex: string, palette: Record<string, FamilyInfo>): FamilyMatch {
  const target = hexToLab(hex)
  let best: FamilyMatch | null = null
  for (const [family, info] of Object.entries(palette)) {
    const l = hexToLab(info.hex)
    const distance = Math.hypot(target[0] - l[0], target[1] - l[1], target[2] - l[2])
    if (!best || distance < best.distance) best = { family, distance }
  }
  if (!best) throw new Error('There are no color families in the manifest')
  return best
}
