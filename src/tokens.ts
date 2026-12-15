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

export const RADIUS_STEPS = 6

/**
 * Escala geométrica: valor(n) = redondear(base × escala^(n−1)), n = 1…pasos.
 * Siempre enteros (sin decimales). Con base 3 y escala 1.4 reproduce la de Radix: 3 4 6 8 12 16.
 */
export function calcScale(input: { base: number; ratio: number; steps?: number }): number[] {
  const { base, ratio, steps = RADIUS_STEPS } = input
  if (!Number.isFinite(base) || base <= 0) throw new Error('La base debe ser un número mayor que 0')
  if (!Number.isFinite(ratio) || ratio <= 0) throw new Error('La escala debe ser un número mayor que 0')
  return Array.from({ length: steps }, (_, i) => Math.round(base * ratio ** i))
}
