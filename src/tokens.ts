// Lógica pura de tokens (sin `figma.*`): se puede probar en Node.

export interface CodeloopMeta {
  cssVar?: string
  file?: string
  editable?: boolean
  derivedFrom?: string[]
}
export interface Leaf {
  $type: string
  $value: number | string
  $description?: string
  $extensions?: { codeloop?: CodeloopMeta }
}
export type TokenTree = Record<string, Leaf | Record<string, Leaf>>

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
    if (isLeaf(node)) push(capitalize(group), group, node)
    else for (const [name, leaf] of Object.entries(node)) push(capitalize(group), name, leaf)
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
