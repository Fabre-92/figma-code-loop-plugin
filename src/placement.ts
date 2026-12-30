// Dónde dejar un component set recién creado: rejilla de 4 por fila, sin solapar. Módulo puro.
export const PER_ROW = 4
export const COLUMN_GAP = 100
export const ROW_GAP = 200

export interface Box { x: number; y: number; width: number; height: number }

/** `sets`: componentes ya generados por el plugin; `others`: el resto de lo que hay en la página. */
export function nextPosition(sets: readonly Box[], others: readonly Box[]): { x: number; y: number } {
  if (sets.length === 0)
    return others.length
      ? { x: Math.max(...others.map((b) => b.x + b.width)) + COLUMN_GAP, y: Math.min(...others.map((b) => b.y)) }
      : { x: 0, y: 0 }
  const lastY = Math.max(...sets.map((b) => b.y))
  const row = sets.filter((b) => Math.abs(b.y - lastY) < 1)
  if (row.length < PER_ROW) return { x: Math.max(...row.map((b) => b.x + b.width)) + COLUMN_GAP, y: lastY }
  return { x: Math.min(...sets.map((b) => b.x)), y: Math.max(...sets.map((b) => b.y + b.height)) + ROW_GAP }
}
