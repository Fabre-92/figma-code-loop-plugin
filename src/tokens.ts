// Lógica pura de tokens (sin `figma.*`): se puede probar en Node.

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

/** Un token aplanado, listo para convertirse en una Figma Variable. */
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

/** "3px" -> 3 ; 1.5 -> 1.5. Figma Variables numéricas no llevan unidad. */
export function toNumber(value: number | string, where: string): number {
  if (typeof value === 'number') return value
  const m = /^(-?[\d.]+)px$/.exec(value.trim())
  if (!m) throw new Error(`Valor no soportado en ${where}: "${value}"`)
  return Number(m[1])
}

/**
 * Un grupo de primer nivel = una colección.
 *  - { radius: { factor, 1, 2 } } -> colección "Radius" con variables factor, 1, 2
 *  - { scaling: <hoja> }          -> colección "Scaling" con la variable "scaling"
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
    if (group === 'color') continue // los colores tienen modos: ver flattenColors
    if (group === 'typography') continue // dos niveles (tipo → paso): ver flattenTypography
    if (group === 'roles') continue // rol -> familia (texto, no numérico): lo lee el generador de componentes, no este aplanado
    if (isLeaf(node)) push(capitalize(group), group, node)
    else for (const [name, leaf] of Object.entries(node as Record<string, Leaf>)) push(capitalize(group), name, leaf)
  }
  return out
}

export interface TypographyVar { name: string; value: number; cssVar?: string }

/** Tipografía → variables numéricas de la colección `Typography`. El espaciado pasa de em a % (así lo usa Figma). */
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

/** Radio "completo" (píldora). Valor fijo, NO sale de la escala: una esquina de 999 px nunca se queda corta. */
export const RADIUS_FULL = 999

/**
 * ESCALA MAESTRA: una base y una escala generan Radius y Space a la vez (cambiar una mueve las dos).
 *  - Radius toma los pasos 1…N de la escala (máx. 6) y además tiene `full` aparte (RADIUS_FULL).
 *  - Space usa la misma fórmula con más pasos (hasta 26) y, si se quiere, pasos por debajo de la base.
 * Con base 3 y escala 1,4: Radius = 3 4 6 8 12 16 (la escala de Radix) y Space = 3 4 6 8 12 16 23 32 44 62.
 */
export const SCALE_DEFAULTS = {
  base: 3,
  ratio: 1.4,
  radius: { steps: 6, max: 6 },
  space: { steps: 10, below: 0, max: MAX_STEPS },
} as const

export interface MasterScaleInput { base: number; ratio: number; radiusSteps: number; spaceSteps: number; spaceBelow: number }

/**
 * Escala geométrica: valor(i) = redondear(base × escala^i), con i = −below … steps−1.
 *  - `steps` cuenta la base y los pasos por encima (steps ≥ 1).
 *  - `below` añade pasos por debajo de la base (los de menor valor van primero).
 * La base queda en la posición `below + 1`. Siempre enteros; un paso que redondee a 0 es un error.
 */
export function calcScale(input: { base: number; ratio: number; steps: number; below?: number; max?: number }): number[] {
  const { base, ratio, steps, below = 0 } = input
  const limit = Math.min(input.max ?? MAX_STEPS, MAX_STEPS)
  if (!Number.isFinite(base) || base <= 0) throw new Error('La base debe ser un número mayor que 0')
  if (!Number.isFinite(ratio) || ratio <= 0) throw new Error('La escala debe ser un número mayor que 0')
  if (!Number.isInteger(steps) || steps < 1) throw new Error('Los pasos deben ser un entero de al menos 1')
  if (!Number.isInteger(below) || below < 0) throw new Error('Los pasos por debajo deben ser un entero de 0 o más')
  if (below + steps > limit) throw new Error(`En total (por debajo + pasos) máximo ${limit}; ahora son ${below + steps}`)
  const values = Array.from({ length: below + steps }, (_, k) => Math.round(base * ratio ** (k - below)))
  const zero = values.indexOf(0)
  if (zero !== -1) throw new Error(`El paso ${zero + 1} sale 0: reduce los pasos por debajo o sube la base`)
  return values
}

/** Calcula Radius y Space con la misma base y escala. Valida las dos antes de que nadie escriba nada. */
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

/** "#3e63dd" | "#3e63ddcc" -> {r,g,b,a} con canales 0-1, como pide Figma. */
export function hexToRgba(hex: string): Rgba {
  const m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(hex.trim())
  if (!m) throw new Error(`Color no válido: "${hex}"`)
  const n = parseInt(m[1], 16)
  return {
    r: ((n >> 16) & 255) / 255,
    g: ((n >> 8) & 255) / 255,
    b: (n & 255) / 255,
    a: m[2] ? parseInt(m[2], 16) / 255 : 1,
  }
}

/** Un token de color con sus dos modos, listo para una Figma Variable de tipo COLOR. */
export interface FlatColor {
  name: string // "indigo/9": la barra crea un grupo por familia en el panel de Variables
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

/** Un rol es un nombre que TÚ eliges (primary, danger…) que apunta a una familia de Radix. */
export interface Role { name: string; family: string }
export interface RoleDefault extends Role { group: 'Neutro' | 'Marca' | 'Estado'; enabled: boolean }

/** Roles de partida: los de marca opcionales (secondary y tertiary apagados) y los de estado con color por defecto. */
export const DEFAULT_ROLES: readonly RoleDefault[] = [
  { name: 'neutral', family: 'gray', group: 'Neutro', enabled: true },
  { name: 'primary', family: 'indigo', group: 'Marca', enabled: true },
  { name: 'secondary', family: 'violet', group: 'Marca', enabled: false },
  { name: 'tertiary', family: 'teal', group: 'Marca', enabled: false },
  { name: 'danger', family: 'crimson', group: 'Estado', enabled: true },
  { name: 'success', family: 'green', group: 'Estado', enabled: true },
  { name: 'warning', family: 'amber', group: 'Estado', enabled: true },
  { name: 'info', family: 'blue', group: 'Estado', enabled: true },
]

/** El nombre del rol pasa a ser un grupo de variables ("primary/9"): sin barras, mayúsculas ni espacios. */
export const ROLE_NAME_RE = /^[a-z][a-z0-9-]{0,29}$/

export function validateRoles(roles: readonly Role[]): void {
  const seen = new Set<string>()
  for (const r of roles) {
    if (!ROLE_NAME_RE.test(r.name))
      throw new Error(`Nombre de rol no válido: "${r.name}" (minúsculas, números y guiones; empieza por letra; máx. 30)`)
    if (seen.has(r.name)) throw new Error(`Rol repetido: "${r.name}"`)
    seen.add(r.name)
  }
}

/** Familias distintas que usan los roles (cada una se importa una sola vez como primitiva). */
export const familiesOf = (roles: readonly Role[]): string[] => [...new Set(roles.map((r) => r.family))]

/** Deja solo las familias elegidas. Una familia que no existe en el manifest es un error, no se ignora. */
export function selectFamilies(colors: FlatColor[], families: readonly string[]): FlatColor[] {
  const available = new Set(colors.map((c) => c.family))
  const unknown = families.filter((f) => !available.has(f))
  if (unknown.length) throw new Error(`Familias de color que no están en el manifest: ${unknown.join(', ')}`)
  const wanted = new Set(families)
  return colors.filter((c) => wanted.has(c.family))
}

// ------------------------------------------------- familia más cercana a un hex

/** "#abc", "abc", "#AABBCC" o "aabbcc" -> "#aabbcc"; cualquier otra cosa -> null. */
export function normalizeHex(raw: string): string | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(raw.trim())
  if (!m) return null
  const h = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1]
  return '#' + h.toLowerCase()
}

/** hex -> CIELAB (D65). Se compara en Lab porque la distancia se parece a la diferencia percibida. */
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

/** Color "representativo" de cada familia: su paso 9 en light (el color sólido de marca de Radix). */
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

/** Familia cuyo paso 9 está más cerca del hex. distance 0 = exacta; ~30 o más = muy aproximada. */
export function nearestFamily(hex: string, palette: Record<string, FamilyInfo>): FamilyMatch {
  const target = hexToLab(hex)
  let best: FamilyMatch | null = null
  for (const [family, info] of Object.entries(palette)) {
    const l = hexToLab(info.hex)
    const distance = Math.hypot(target[0] - l[0], target[1] - l[1], target[2] - l[2])
    if (!best || distance < best.distance) best = { family, distance }
  }
  if (!best) throw new Error('No hay familias de color en el manifest')
  return best
}
