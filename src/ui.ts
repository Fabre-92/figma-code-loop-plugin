// UI del plugin (iframe): DOM y red. No toca `figma.*`; habla con el código principal por mensajes.
import { familyPalette, familiesOf, nearestFamily, normalizeHex, RADIUS_FULL, ROLE_NAME_RE, validateRoles, type FamilyInfo, type RoleDefault, type TokenTree } from './tokens'
import type { Change as DiffChange } from './diff'

const SOURCE = 'https://raw.githubusercontent.com/Fabre-92/figma-code-loop-source/main/tokens/tokens.json'
const DESCRIPTORS = 'https://raw.githubusercontent.com/Fabre-92/figma-code-loop-source/main/descriptors/'

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const show = (el: HTMLElement, text: string, isErr = false) => {
  el.textContent = text
  el.className = isErr ? 'err' : ''
}
const send = (msg: object) => parent.postMessage({ pluginMessage: msg }, '*')

// ------------------------------------------------------------------ estado
interface ScaleDefaults { base: number; ratio: number; radius: { steps: number; max: number }; space: { steps: number; below: number; max: number } }
let scaleDefaults: ScaleDefaults | null = null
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

// ------------------------------------------------------------------ calculadora de escala (maestra)
// Una base y una escala generan Radius y Space a la vez. La fórmula vive SOLO en el código principal.
const num = (id: string) => $<HTMLInputElement>(id).value
const scaleInput = () => ({
  base: parseFloat(num('base')),
  ratio: parseFloat(num('ratio')),
  radiusSteps: parseInt(num('radius-steps'), 10),
  spaceSteps: parseInt(num('space-steps'), 10),
  spaceBelow: parseInt(num('space-below'), 10),
})

function loadScaleDefaults() {
  if (!scaleDefaults) return
  const d = scaleDefaults
  $<HTMLInputElement>('base').value = String(d.base)
  $<HTMLInputElement>('ratio').value = String(d.ratio)
  $<HTMLInputElement>('radius-steps').value = String(d.radius.steps)
  $<HTMLInputElement>('space-steps').value = String(d.space.steps)
  $<HTMLInputElement>('space-below').value = String(d.space.below)
  // los máximos los dicta el código principal (Radius: 6)
  $<HTMLInputElement>('radius-steps').max = String(d.radius.max)
  $<HTMLInputElement>('space-steps').max = String(d.space.max)
  $<HTMLInputElement>('space-below').max = String(d.space.max - 1)
}
const requestPreview = () => send({ type: 'calc-scale', ...scaleInput() })

for (const id of ['base', 'ratio', 'radius-steps', 'space-steps', 'space-below']) $(id).oninput = requestPreview
$('apply').onclick = () => send({ type: 'apply-scale', ...scaleInput() })

/** "3 · [4] · 6": la base va entre corchetes. */
const scaleLine = (values: number[], baseAt: number) => values.map((v, i) => (i === baseAt ? `[${v}]` : String(v))).join(' · ')

// ------------------------------------------------------------------ revisar cambios (Figma → código)
// Solo lectura: baja el manifest del repo y el código principal compara lo editable con lo que hay en Figma.
$('diff').onclick = async () => {
  try {
    show($('diff-out'), 'Descargando el manifest y leyendo Figma…')
    pending = []
    resetPr()
    $<HTMLButtonElement>('patch').disabled = true
    send({ type: 'diff-request', tokens: await fetchManifest() })
  } catch (e) {
    show($('diff-out'), 'Error: ' + (e instanceof Error ? e.message : String(e)), true)
  }
}

// ------------------------------------------------------------------ preparar el parche (servicio local)
// El servicio (npm run server) pide el parche a Claude y lo verifica. Devuelve una propuesta: no escribe nada.
const SERVICE = 'http://localhost:3000'
let pending: DiffChange[] = []
let proposal: string | null = null // id de la propuesta que el servicio guarda
function resetPr() {
  proposal = null
  $<HTMLButtonElement>('pr').disabled = true
  $('pr-link').hidden = true
  show($('pr-out'), '(prepara los cambios primero)')
}
$('pr').onclick = async () => {
  const button = $<HTMLButtonElement>('pr')
  button.disabled = true
  $<HTMLButtonElement>('patch').disabled = true
  show($('pr-out'), 'Creando el PR…')
  try {
    let res: Response
    try {
      res = await fetch(SERVICE + '/pr', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: proposal }) })
    } catch {
      throw new Error('No hay servicio en localhost:3000. Arráncalo en una terminal: npm run server')
    }
    const body = (await res.json()) as { error?: string; url?: string; existed?: boolean }
    if (!res.ok || body.error || !body.url) throw new Error(body.error ?? 'El servicio respondió ' + res.status)
    show($('pr-out'), `${body.existed ? 'Ya había un PR abierto con estos cambios' : '✓ PR creado. No está fusionado: revísalo en GitHub'}\n${body.url}`)
    const link = $<HTMLAnchorElement>('pr-link')
    link.href = body.url
    link.hidden = false
  } catch (e) {
    show($('pr-out'), 'Error: ' + (e instanceof Error ? e.message : String(e)), true)
    button.disabled = proposal === null
  } finally {
    $<HTMLButtonElement>('patch').disabled = pending.length === 0
  }
}
$('patch').onclick = async () => {
  const button = $<HTMLButtonElement>('patch')
  button.disabled = true
  show($('patch-out'), 'Preparando el parche…')
  resetPr()
  try {
    let res: Response
    try {
      res = await fetch(SERVICE + '/patch', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ changes: pending }) })
    } catch {
      throw new Error('No hay servicio en localhost:3000. Arráncalo en una terminal: npm run server (o npm run server:mock)')
    }
    const body = (await res.json()) as { id?: string; error?: string; mode?: string; summary?: string; files?: { file: string; diff: string }[] }
    if (!res.ok || body.error) throw new Error(body.error ?? 'El servicio respondió ' + res.status)
    const files = body.files!.map((f) => `── ${f.file}\n${f.diff}`)
    show($('patch-out'), [`✓ Parche verificado (${body.mode}). Todavía no se ha escrito nada.`, body.summary, ...files].join('\n\n'))
    proposal = body.id ?? null
    $<HTMLButtonElement>('pr').disabled = proposal === null
    show($('pr-out'), '(revisa el parche y pulsa el botón para abrir el PR)')
  } catch (e) {
    show($('patch-out'), 'Error: ' + (e instanceof Error ? e.message : String(e)), true)
  } finally {
    button.disabled = pending.length === 0
  }
}

// ------------------------------------------------------------------ estilos de texto
// No usa la red: el código principal los crea a partir de las variables de la colección Typography.
$('text-styles').onclick = () => {
  show($('ts-out'), 'Generando estilos de texto…')
  send({ type: 'generate-text-styles' })
}

// ------------------------------------------------------------------ generar componente
// La UI hace la red (descarga el descriptor del repo); el código principal construye el componente.
// Un descriptor por componente en el repo de código: [archivo, nombre visible].
const COMPONENTS = [
  ['button', 'Button'], ['icon-button', 'Icon Button'], ['badge', 'Badge'],
  ['text', 'Text'], ['heading', 'Heading'], ['code', 'Code'],
  ['kbd', 'Kbd'], ['callout', 'Callout'], ['card', 'Card'],
  ['text-field', 'Text Field'], ['text-area', 'Text Area'], ['select', 'Select'],
  ['checkbox', 'Checkbox'], ['radio', 'Radio'], ['switch', 'Switch'],
  ['checkbox-card', 'Checkbox Card'], ['radio-card', 'Radio Card'], ['segmented-control', 'Segmented Control'],
  ['slider', 'Slider'], ['separator', 'Separator'], ['avatar', 'Avatar'],
  ['spinner', 'Spinner'], ['skeleton', 'Skeleton'], ['progress', 'Progress'],
  ['blockquote', 'Blockquote'], ['data-list', 'Data List'], ['table', 'Table'],
  ['tabs', 'Tabs'], ['tab-nav', 'Tab Nav'], ['dropdown-menu', 'Dropdown Menu'],
  ['context-menu', 'Context Menu'], ['dialog', 'Dialog'], ['alert-dialog', 'Alert Dialog'],
  ['popover', 'Popover'], ['hover-card', 'Hover Card'], ['tooltip', 'Tooltip'],
  ['select-content', 'Select Content'],
] as const
let generating = false
let hasRoles = false
/** Resuelve cuando el código principal responde a la petición en curso. */
let onGenerated: ((result: { ok: boolean; text: string }) => void) | null = null

const boxes = () => [...$('components').querySelectorAll('input')] as HTMLInputElement[]
function refreshPick() {
  const n = boxes().filter((b) => b.checked).length
  $('pick-count').textContent = `${n} seleccionado(s)`
  $<HTMLButtonElement>('generate').disabled = generating || !hasRoles || n === 0
}
for (const [file, name] of COMPONENTS) {
  const label = document.createElement('label')
  label.className = 'opt'
  const box = document.createElement('input')
  box.type = 'checkbox'
  box.value = file
  box.onchange = refreshPick
  label.append(box, name)
  $('components').append(label)
}
for (const [id, checked] of [['pick-all', true], ['pick-none', false]] as const)
  $(id).onclick = () => {
    for (const b of boxes()) b.checked = checked
    refreshPick()
  }
refreshPick()

function renderRolesCollections(names: string[]) {
  const sel = $<HTMLSelectElement>('roles-collection')
  const prev = sel.value
  sel.innerHTML = ''
  for (const n of names) sel.add(new Option(n, n))
  if (names.includes(prev)) sel.value = prev
  else if (names.includes('Roles Light')) sel.value = 'Roles Light'
  if (names.length === 0) sel.add(new Option('(importa los tokens primero)', ''))
  hasRoles = names.length > 0
  refreshPick()
}
// Se generan de uno en uno: si uno falla (p. ej. ya existe), se anota y se sigue con el siguiente.
$('generate').onclick = async () => {
  const picked = boxes().filter((b) => b.checked).map((b) => b.value)
  const roles = activeRoles().map((r) => r.name)
  if (roles.length === 0) return show($('gen-out'), 'Error: activa al menos un rol en "Roles de color"', true)
  const rolesCollection = $<HTMLSelectElement>('roles-collection').value
  const lines: string[] = []
  let failed = 0
  generating = true
  refreshPick()
  for (const [i, file] of picked.entries()) {
    const name = COMPONENTS.find((c) => c[0] === file)![1]
    show($('gen-out'), [...lines, `Generando ${name} (${i + 1} de ${picked.length})…`].join('\n'))
    let result: { ok: boolean; text: string }
    try {
      const res = await fetch(`${DESCRIPTORS}${file}.json?t=${Date.now()}`, { cache: 'no-store' })
      if (!res.ok) throw new Error(`No pude descargar el descriptor (HTTP ${res.status})`)
      const descriptor = await res.json()
      result = await new Promise((resolve) => {
        onGenerated = resolve
        send({ type: 'generate-component', descriptor, rolesCollection, roles })
      })
    } catch (e) {
      result = { ok: false, text: e instanceof Error ? e.message : String(e) }
    }
    if (!result.ok) failed++
    lines.push(`${result.ok ? '✓' : '✗'} ${name}: ${result.text}`)
  }
  onGenerated = null
  generating = false
  refreshPick()
  show($('gen-out'), [...lines, '', `${picked.length - failed} generado(s), ${failed} con error. Ligados a «${rolesCollection}».`].join('\n'), failed > 0)
}

// ------------------------------------------------------------------ mensajes del código principal
interface MainMessage {
  type: string
  created?: number; updated?: number; total?: number; changes?: DiffChange[]; warnings?: string[]; checked?: number; collections?: string[]; notes?: string[]
  scale?: ScaleDefaults; roles?: RoleDefault[]; rolesCollections?: string[]; name?: string; variants?: number; rolesCollection?: string
  radius?: number[]; space?: number[]; error?: string; leftover?: { Radius: string[]; Space: string[] }; message?: string
}

window.onmessage = (e: MessageEvent) => {
  const msg = e.data?.pluginMessage as MainMessage | undefined
  if (!msg) return
  switch (msg.type) {
    case 'defaults':
      scaleDefaults = msg.scale!
      defaultRoles = msg.roles!
      loadScaleDefaults()
      requestPreview()
      send({ type: 'list-collections' })
      maybeRenderRows()
      break
    case 'import-result': {
      const notes = msg.notes!.length ? '\n\nℹ ' + msg.notes!.join('\nℹ ') : ''
      send({ type: 'list-collections' }) // acaban de crearse las colecciones de roles
      show($('out'), `✓ ${msg.created} variables nuevas, ${msg.updated} actualizadas\nColecciones: ${msg.collections!.join(', ')}${notes}`)
      break
    }
    case 'scale-preview':
      if (msg.error) show($('preview'), msg.error, true)
      else {
        const below = parseInt(num('space-below'), 10) // posición de la base en Space (0-indexado)
        show(
          $('preview'),
          `Radius  ${scaleLine(msg.radius!, 0)} + full ${RADIUS_FULL}\nSpace   ${scaleLine(msg.space!, below)}\n(${msg.radius!.length} + ${msg.space!.length} tokens, base entre [ ])`,
        )
      }
      break
    case 'scale-applied': {
      const warn = (['Radius', 'Space'] as const)
        .filter((c) => msg.leftover![c].length)
        .map((c) => `\n⚠ Sin usar (no se borran): ${c}/${msg.leftover![c].join(', ')}`)
        .join('')
      show($('preview'), `✓ Radius ${msg.radius!.join(' · ')} + full ${RADIUS_FULL}\n✓ Space  ${msg.space!.join(' · ')}${warn}`)
      break
    }
    case 'collections':
      renderRolesCollections(msg.rolesCollections!)
      break
    case 'diff-result': {
      const ch = msg.changes!
      pending = ch
      $<HTMLButtonElement>('patch').disabled = ch.length === 0
      show($('patch-out'), ch.length ? '(pulsa el botón para ver el cambio en el código)' : '(no hay nada que preparar)')
      const warn = msg.warnings!.length ? '\n\n⚠ ' + msg.warnings!.join('\n⚠ ') : ''
      const head = ch.length === 0 ? `✓ Sin cambios: Figma coincide con el repo (${msg.checked} tokens editables comprobados)` : `${ch.length} cambio(s) en Figma respecto al repo (${msg.checked} comprobados):`
      const lines = ch.map((c) => `• ${c.label}\n    → ${c.file}${c.cssVar ? ' · ' + c.cssVar : ''}`)
      show($('diff-out'), [head, ...lines].join('\n') + warn)
      break
    }
    case 'diff-error':
      show($('diff-out'), 'Error: ' + msg.message, true)
      break
    case 'text-styles-generated':
      show($('ts-out'), `✓ ${msg.total} estilos de texto (${msg.created} nuevos, ${msg.updated} actualizados). Búscalos en una capa de texto → Typography → icono de estilos.${msg.notes!.filter((n) => !n.startsWith('Tipografía:')).map((n) => '\n' + n).join('')}`)
      break
    case 'text-styles-error':
      show($('ts-out'), 'Error: ' + msg.message, true)
      break
    case 'component-generated':
      onGenerated?.({ ok: true, text: `${msg.variants} variantes` })
      break
    case 'component-error':
      onGenerated?.({ ok: false, text: msg.message ?? 'error' })
      break
    case 'error':
      show($('out'), 'Error: ' + msg.message, true)
      break
  }
}

send({ type: 'get-defaults' })
