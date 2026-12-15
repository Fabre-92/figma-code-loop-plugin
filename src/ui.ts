// UI del plugin (iframe): DOM y red. No toca `figma.*`; habla con el código principal por mensajes.
import { familyPalette, familiesOf, nearestFamily, normalizeHex, RADIUS_FULL, ROLE_NAME_RE, validateRoles, type FamilyInfo, type RoleDefault, type TokenTree } from './tokens'

const SOURCE = 'https://raw.githubusercontent.com/Fabre-92/figma-code-loop-source/main/tokens/tokens.json'

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const show = (el: HTMLElement, text: string, isErr = false) => {
  el.textContent = text
  el.className = isErr ? 'err' : ''
}
const send = (msg: object) => parent.postMessage({ pluginMessage: msg }, '*')

// ------------------------------------------------------------------ estado
interface ScaleDefaults { base: number; ratio: number; steps: number; below: number; max: number }
let scaleDefaults: Record<string, ScaleDefaults> | null = null
let defaultRoles: readonly RoleDefault[] | null = null
let manifest: TokenTree | null = null
let palette: Record<string, FamilyInfo> = {}

// ------------------------------------------------------------------ roles de color
interface Row { enabled: boolean; name: string; group: string; family: string; hex: string }
let rows: Row[] = []

const fetchManifest = async (): Promise<TokenTree> => {
  const res = await fetch(SOURCE + '?t=' + Date.now(), { cache: 'no-store' })
  if (!res.ok) throw new Error('GitHub respondió ' + res.status)
  return res.json()
}

const activeRoles = () => rows.filter((r) => r.enabled).map((r) => ({ name: r.name, family: r.family }))
const nameIsBad = (i: number) => !ROLE_NAME_RE.test(rows[i].name) || rows.findIndex((r) => r.name === rows[i].name) !== i

const updateCount = () => {
  const roles = activeRoles()
  $('fam-count').textContent = `${roles.length} roles · ${familiesOf(roles).length} familias`
}

const describe = (distance: number) => (distance < 0.5 ? 'exacta' : `≈ Δ${Math.round(distance)}`)

function familySelect(selected: string): HTMLSelectElement {
  const select = document.createElement('select')
  const group = (label: string, neutral: boolean) => {
    const og = document.createElement('optgroup')
    og.label = label
    for (const f of Object.keys(palette).filter((f) => palette[f].neutral === neutral)) {
      const o = document.createElement('option')
      o.value = o.textContent = f
      og.appendChild(o)
    }
    select.appendChild(og)
  }
  group('Neutros', true)
  group('Tonos', false)
  select.value = selected
  return select
}

function renderRows() {
  const host = $('rows')
  host.innerHTML = ''
  let lastGroup = ''
  rows.forEach((row, i) => {
    if (row.group !== lastGroup) {
      const h = document.createElement('div')
      h.className = 'group'
      h.textContent = row.group
      host.appendChild(h)
      lastGroup = row.group
    }
    const el = document.createElement('div')
    el.className = 'row' + (row.enabled ? '' : ' off')
    const on = Object.assign(document.createElement('input'), { type: 'checkbox', checked: row.enabled, title: 'Activar este rol' })
    const name = Object.assign(document.createElement('input'), { type: 'text', className: 'name', value: row.name, maxLength: 30 })
    const picker = Object.assign(document.createElement('input'), { type: 'color', value: row.hex })
    const text = Object.assign(document.createElement('input'), { type: 'text', className: 'hex', value: row.hex, maxLength: 7 })
    const swatch = document.createElement('span')
    swatch.className = 'swatch'
    const select = familySelect(row.family)
    const note = document.createElement('span')
    note.className = 'note'
    const del = Object.assign(document.createElement('button'), { type: 'button', className: 'del', textContent: '✕', title: 'Quitar este rol' })

    const paint = (distance: number) => {
      swatch.style.background = palette[rows[i].family].hex
      note.textContent = describe(distance)
      updateCount()
    }
    // Elegir por color (selector o hex): se asigna la familia más cercana.
    const fromHex = (raw: string) => {
      const hex = normalizeHex(raw)
      text.classList.toggle('bad', !hex)
      if (!hex) return
      const m = nearestFamily(hex, palette)
      rows[i] = { ...rows[i], family: m.family, hex }
      picker.value = hex
      select.value = m.family
      paint(m.distance)
    }
    // Elegir por familia: el color pasa a ser exactamente el de esa familia.
    const fromFamily = (family: string) => {
      const hex = palette[family].hex
      rows[i] = { ...rows[i], family, hex }
      picker.value = text.value = hex
      text.classList.remove('bad')
      paint(0)
    }
    on.onchange = () => { rows[i].enabled = on.checked; el.classList.toggle('off', !on.checked); updateCount() }
    name.oninput = () => { rows[i].name = name.value.trim().toLowerCase(); renderNameState() }
    picker.oninput = () => { text.value = picker.value; fromHex(picker.value) }
    text.oninput = () => fromHex(text.value)
    select.onchange = () => fromFamily(select.value)
    del.onclick = () => { rows.splice(i, 1); renderRows() }

    el.append(on, name, picker, text, swatch, select, note, del)
    host.appendChild(el)
    swatch.style.background = palette[row.family].hex
    note.textContent = describe(nearestFamily(row.hex, palette).distance)
  })
  renderNameState()
  if (rows.length === 0) host.textContent = 'Ningún rol: solo se importarán los tokens numéricos.'
  updateCount()
}

/** Marca en rojo los nombres de rol no válidos o repetidos (sin repintar las filas: así no se pierde el foco al teclear). */
function renderNameState() {
  document.querySelectorAll<HTMLInputElement>('#rows input.name').forEach((el, i) => el.classList.toggle('bad', nameIsBad(i)))
}

const resetRows = () => {
  rows = (defaultRoles ?? [])
    .filter((r) => palette[r.family])
    .map((r) => ({ enabled: r.enabled, name: r.name, group: r.group, family: r.family, hex: palette[r.family].hex }))
  renderRows()
}

function addRow() {
  const used = new Set(rows.map((r) => r.family))
  const family = Object.keys(palette).find((f) => !used.has(f)) ?? Object.keys(palette)[0]
  let n = 1
  while (rows.some((r) => r.name === `rol-${n}`)) n++
  rows.push({ enabled: true, name: `rol-${n}`, group: 'Personalizados', family, hex: palette[family].hex })
  renderRows()
  $('rows').scrollTop = $('rows').scrollHeight
}

function maybeRenderRows() {
  if (!manifest || !defaultRoles) return // hacen falta las dos cosas
  palette = familyPalette(manifest)
  resetRows()
}

$('fam-default').onclick = resetRows
$('fam-add').onclick = addRow
fetchManifest()
  .then((m) => { manifest = m; maybeRenderRows() })
  .catch((e: Error) => { $('rows').textContent = 'No se pudo cargar la lista: ' + e.message })

// ------------------------------------------------------------------ importar
$('import').onclick = async () => {
  try {
    const roles = activeRoles()
    validateRoles(roles) // nombres válidos y sin repetir, antes de tocar la red
    show($('out'), 'Descargando tokens.json…')
    const tokens = await fetchManifest()
    const theme = document.querySelector<HTMLInputElement>('input[name=theme]:checked')!.value
    send({ type: 'import-tokens', tokens, colorTheme: theme, roles })
    show($('out'), 'Importando en Figma…')
  } catch (e) {
    show($('out'), 'Error: ' + (e as Error).message, true)
  }
}

// ------------------------------------------------------------------ calculadora de escala
// La fórmula vive SOLO en el código principal; aquí solo se pide y se pinta.
const num = (id: string) => $<HTMLInputElement>(id).value
const scaleInput = () => ({
  base: parseFloat(num('base')),
  ratio: parseFloat(num('ratio')),
  steps: parseInt(num('steps'), 10),
  below: parseInt(num('below'), 10),
})
const target = () => $<HTMLSelectElement>('target').value

function loadScaleDefaults() {
  if (!scaleDefaults) return
  const d = scaleDefaults[target()]
  $<HTMLInputElement>('base').value = String(d.base)
  $<HTMLInputElement>('ratio').value = String(d.ratio)
  $<HTMLInputElement>('steps').value = String(d.steps)
  $<HTMLInputElement>('below').value = String(d.below)
  // el máximo de cada destino lo dicta el código principal (Radius: 6)
  $<HTMLInputElement>('steps').max = String(d.max)
  $<HTMLInputElement>('below').max = String(d.max - 1)
  $('apply').textContent = `Aplicar a ${target()}`
}
const requestPreview = () => send({ type: 'calc-scale', target: target(), ...scaleInput() })

for (const id of ['base', 'ratio', 'steps', 'below']) $(id).oninput = requestPreview
$('target').onchange = () => { loadScaleDefaults(); requestPreview() }
$('apply').onclick = () => send({ type: 'apply-scale', target: target(), ...scaleInput() })

// ------------------------------------------------------------------ mensajes del código principal
interface MainMessage {
  type: string
  created?: number; updated?: number; collections?: string[]; notes?: string[]
  targets?: Record<string, ScaleDefaults>; roles?: RoleDefault[]
  values?: number[]; error?: string; target?: string; leftover?: string[]; message?: string
}

window.onmessage = (e: MessageEvent) => {
  const msg = e.data?.pluginMessage as MainMessage | undefined
  if (!msg) return
  switch (msg.type) {
    case 'defaults':
      scaleDefaults = msg.targets!
      defaultRoles = msg.roles!
      loadScaleDefaults()
      requestPreview()
      maybeRenderRows()
      break
    case 'import-result': {
      const notes = msg.notes!.length ? '\n\nℹ ' + msg.notes!.join('\nℹ ') : ''
      show($('out'), `✓ ${msg.created} variables nuevas, ${msg.updated} actualizadas\nColecciones: ${msg.collections!.join(', ')}${notes}`)
      break
    }
    case 'scale-preview':
      if (msg.error) show($('preview'), msg.error, true)
      else {
        const baseAt = parseInt(num('below'), 10) // posición de la base (0-indexado)
        const line = msg.values!.map((v, i) => (i === baseAt ? `[${v}]` : String(v))).join('  ·  ')
        const full = target() === 'Radius' ? `  +  full = ${RADIUS_FULL}` : ''
        show($('preview'), `${line}${full}\n(${msg.values!.length} tokens, base entre [ ])`)
        $('apply').textContent = `Aplicar a ${target()}/1…${msg.values!.length}`
      }
      break
    case 'scale-applied': {
      const extra = msg.leftover!.length ? `\n⚠ Sin usar (no se borran): ${msg.target}/${msg.leftover!.join(', ')}` : ''
      const full = msg.target === 'Radius' ? `  +  full = ${RADIUS_FULL}` : ''
      show($('preview'), `✓ ${msg.target}: ${msg.values!.join('  ·  ')}${full}${extra}`)
      break
    }
    case 'error':
      show($('out'), 'Error: ' + msg.message, true)
      break
  }
}

send({ type: 'get-defaults' })
