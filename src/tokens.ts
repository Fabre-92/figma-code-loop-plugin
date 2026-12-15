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
    if (isLeaf(node)) push(capitalize(group), group, node)
    else for (const [name, leaf] of Object.entries(node as Record<string, Leaf>)) push(capitalize(group), name, leaf)
  }
  return out
}

export const MAX_STEPS = 20

/** Destinos de la calculadora: cada uno es una colección de Figma con variables "1"…"N". */
export const SCALE_TARGETS = {
  // reproduce la escala de Radix: 3 4 6 8 12 16
  Radius: { base: 3, ratio: 1.4, steps: 6, below: 0 },
  // 2 pasos por debajo de la base + base + 7 por encima = 10 tokens: 2 3 4 6 8 11 15 22 30 42
  Space: { base: 4, ratio: 1.4, steps: 8, below: 2 },
} as const
export type ScaleTarget = keyof typeof SCALE_TARGETS

/**
 * Escala geométrica: valor(i) = redondear(base × escala^i), con i = −below … steps−1.
 *  - `steps` cuenta la base y los pasos por encima (steps ≥ 1).
 *  - `below` añade pasos por debajo de la base (los de menor valor van primero).
 * La base queda en la posición `below + 1`. Siempre enteros; un paso que redondee a 0 es un error.
 */
export function calcScale(input: { base: number; ratio: number; steps: number; below?: number }): number[] {
  const { base, ratio, steps, below = 0 } = input
  if (!Number.isFinite(base) || base <= 0) throw new Error('La base debe ser un número mayor que 0')
  if (!Number.isFinite(ratio) || ratio <= 0) throw new Error('La escala debe ser un número mayor que 0')
  if (!Number.isInteger(steps) || steps < 1) throw new Error('Los pasos deben ser un entero de al menos 1')
  if (!Number.isInteger(below) || below < 0) throw new Error('Los pasos por debajo deben ser un entero de 0 o más')
  if (below + steps > MAX_STEPS) throw new Error(`En total (por debajo + pasos) máximo ${MAX_STEPS}; ahora son ${below + steps}`)
  const values = Array.from({ length: below + steps }, (_, k) => Math.round(base * ratio ** (k - below)))
  const zero = values.indexOf(0)
  if (zero !== -1) throw new Error(`El paso ${zero + 1} sale 0: reduce los pasos por debajo o sube la base`)
  return values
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

/** Familias de color que se importan por defecto (las del slice: lo que expone el Button). */
export const DEFAULT_FAMILIES = ['gray', 'indigo', 'crimson', 'green'] as const

/** Deja solo las familias elegidas. Una familia que no existe en el manifest es un error, no se ignora. */
export function selectFamilies(colors: FlatColor[], families: readonly string[]): FlatColor[] {
  const available = new Set(colors.map((c) => c.family))
  const unknown = families.filter((f) => !available.has(f))
  if (unknown.length) throw new Error(`Familias de color que no están en el manifest: ${unknown.join(', ')}`)
  const wanted = new Set(families)
  return colors.filter((c) => wanted.has(c.family))
}
