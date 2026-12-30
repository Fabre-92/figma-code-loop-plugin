// Plugin UI (iframe): DOM and network. Does not touch `figma.*`; talks to the main code through messages.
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

// ------------------------------------------------------------------ state
interface ScaleDefaults { base: number; ratio: number; radius: { steps: number; max: number }; space: { steps: number; below: number; max: number } }
let scaleDefaults: ScaleDefaults | null = null
let defaultRoles: readonly RoleDefault[] | null = null
let manifest: TokenTree | null = null
let palette: Record<string, FamilyInfo> = {}

// ------------------------------------------------------------------ color roles
interface Row { enabled: boolean; name: string; group: string; family: string; hex: string }
let rows: Row[] = []

const fetchManifest = async (): Promise<TokenTree> => {
  const res = await fetch(SOURCE + '?t=' + Date.now(), { cache: 'no-store' })
  if (!res.ok) throw new Error('GitHub responded ' + res.status)
  return res.json()
}

const activeRoles = () => rows.filter((r) => r.enabled).map((r) => ({ name: r.name, family: r.family }))
const nameIsBad = (i: number) => !ROLE_NAME_RE.test(rows[i].name) || rows.findIndex((r) => r.name === rows[i].name) !== i

const updateCount = () => {
  const roles = activeRoles()
  $('fam-count').textContent = `${roles.length} roles · ${familiesOf(roles).length} familias`
}

const describe = (distance: number) => (distance < 0.5 ? 'exact' : `≈ Δ${Math.round(distance)}`)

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
  group('Neutrals', true)
  group('Hues', false)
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
    const on = Object.assign(document.createElement('input'), { type: 'checkbox', checked: row.enabled, title: 'Enable this role' })
    const name = Object.assign(document.createElement('input'), { type: 'text', className: 'name', value: row.name, maxLength: 30 })
    const picker = Object.assign(document.createElement('input'), { type: 'color', value: row.hex })
    const text = Object.assign(document.createElement('input'), { type: 'text', className: 'hex', value: row.hex, maxLength: 7 })
    const swatch = document.createElement('span')
    swatch.className = 'swatch'
    const select = familySelect(row.family)
    const note = document.createElement('span')
    note.className = 'note'
    const del = Object.assign(document.createElement('button'), { type: 'button', className: 'del', textContent: '✕', title: 'Remove this role' })

    const paint = (distance: number) => {
      swatch.style.background = palette[rows[i].family].hex
      note.textContent = describe(distance)
      updateCount()
    }
    // Pick by color (picker or hex): the closest family is assigned.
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
    // Pick by family: the color becomes exactly that family's color.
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
  if (rows.length === 0) host.textContent = 'No roles: only the numeric tokens will be imported.'
  updateCount()
}

/** Marks invalid or repeated role names in red (without re-rendering rows, so focus is not lost while typing). */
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
  while (rows.some((r) => r.name === `role-${n}`)) n++
  rows.push({ enabled: true, name: `role-${n}`, group: 'Custom', family, hex: palette[family].hex })
  renderRows()
  $('rows').scrollTop = $('rows').scrollHeight
}

function maybeRenderRows() {
  if (!manifest || !defaultRoles) return // both are needed
  palette = familyPalette(manifest)
  resetRows()
}

$('fam-default').onclick = resetRows
$('fam-add').onclick = addRow
fetchManifest()
  .then((m) => { manifest = m; maybeRenderRows() })
  .catch((e: Error) => { $('rows').textContent = 'Could not load the list: ' + e.message })

// ------------------------------------------------------------------ import
$('import').onclick = async () => {
  try {
    const roles = activeRoles()
    validateRoles(roles) // valid, unique names, before touching the network
    show($('out'), 'Downloading tokens.json…')
    const tokens = await fetchManifest()
    const theme = document.querySelector<HTMLInputElement>('input[name=theme]:checked')!.value
    send({ type: 'import-tokens', tokens, colorTheme: theme, roles })
    show($('out'), 'Importing into Figma…')
  } catch (e) {
    show($('out'), 'Error: ' + (e as Error).message, true)
  }
}

// ------------------------------------------------------------------ (master) scale calculator
// One base and one ratio generate Radius and Space together. The formula lives ONLY in the main code.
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
  // the main code sets the maximums (Radius: 6)
  $<HTMLInputElement>('radius-steps').max = String(d.radius.max)
  $<HTMLInputElement>('space-steps').max = String(d.space.max)
  $<HTMLInputElement>('space-below').max = String(d.space.max - 1)
}
const requestPreview = () => send({ type: 'calc-scale', ...scaleInput() })

for (const id of ['base', 'ratio', 'radius-steps', 'space-steps', 'space-below']) $(id).oninput = requestPreview
$('apply').onclick = () => send({ type: 'apply-scale', ...scaleInput() })

/** "3 · [4] · 6": the base goes in brackets. */
const scaleLine = (values: number[], baseAt: number) => values.map((v, i) => (i === baseAt ? `[${v}]` : String(v))).join(' · ')

// ------------------------------------------------------------------ review changes (Figma → code)
// Read-only: downloads the repo manifest and the main code compares the editable values with Figma.
$('diff').onclick = async () => {
  try {
    show($('diff-out'), 'Downloading the manifest and reading Figma…')
    pending = []
    resetPr()
    $<HTMLButtonElement>('patch').disabled = true
    send({ type: 'diff-request', tokens: await fetchManifest() })
  } catch (e) {
    show($('diff-out'), 'Error: ' + (e instanceof Error ? e.message : String(e)), true)
  }
}

// ------------------------------------------------------------------ prepare the patch (local service)
// The service (npm run server) asks Claude for the patch and verifies it. It returns a proposal: writes nothing.
const SERVICE = 'http://localhost:3000'
let pending: DiffChange[] = []
let proposal: string | null = null // id of the proposal the service stores
function resetPr() {
  proposal = null
  $<HTMLButtonElement>('pr').disabled = true
  $('pr-link').hidden = true
  show($('pr-out'), '(prepare the changes first)')
}
$('pr').onclick = async () => {
  const button = $<HTMLButtonElement>('pr')
  button.disabled = true
  $<HTMLButtonElement>('patch').disabled = true
  show($('pr-out'), 'Creating the PR…')
  try {
    let res: Response
    try {
      res = await fetch(SERVICE + '/pr', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: proposal }) })
    } catch {
      throw new Error('No service on localhost:3000. Start it in a terminal: npm run server')
    }
    const body = (await res.json()) as { error?: string; url?: string; existed?: boolean }
    if (!res.ok || body.error || !body.url) throw new Error(body.error ?? 'The service responded ' + res.status)
    show($('pr-out'), `${body.existed ? 'There was already an open PR with these changes' : '✓ PR created. It is not merged: review it on GitHub'}\n${body.url}`)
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
  show($('patch-out'), 'Preparing the patch…')
  resetPr()
  try {
    let res: Response
    try {
      res = await fetch(SERVICE + '/patch', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ changes: pending }) })
    } catch {
      throw new Error('No service on localhost:3000. Start it in a terminal: npm run server (or npm run server:mock)')
    }
    const body = (await res.json()) as { id?: string; error?: string; mode?: string; summary?: string; files?: { file: string; diff: string }[] }
    if (!res.ok || body.error) throw new Error(body.error ?? 'The service responded ' + res.status)
    const files = body.files!.map((f) => `── ${f.file}\n${f.diff}`)
    show($('patch-out'), [`✓ Patch verified (${body.mode}). Nothing has been written yet.`, body.summary, ...files].join('\n\n'))
    proposal = body.id ?? null
    $<HTMLButtonElement>('pr').disabled = proposal === null
    show($('pr-out'), '(review the patch and click the button to open the PR)')
  } catch (e) {
    show($('patch-out'), 'Error: ' + (e instanceof Error ? e.message : String(e)), true)
  } finally {
    button.disabled = pending.length === 0
  }
}

// ------------------------------------------------------------------ text styles
// No network: the main code creates them from the variables in the Typography collection.
$('text-styles').onclick = () => {
  show($('ts-out'), 'Generating text styles…')
  send({ type: 'generate-text-styles' })
}

// ------------------------------------------------------------------ generate component
// The UI does the networking (downloads the descriptor from the repo); the main code builds the component.
// One descriptor per component in the code repo: [file, display name].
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
/** Resolves when the main code answers the request in progress. */
let onGenerated: ((result: { ok: boolean; text: string }) => void) | null = null

const boxes = () => [...$('components').querySelectorAll('input')] as HTMLInputElement[]
function refreshPick() {
  const n = boxes().filter((b) => b.checked).length
  $('pick-count').textContent = `${n} selected`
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
  if (names.length === 0) sel.add(new Option('(import the tokens first)', ''))
  hasRoles = names.length > 0
  refreshPick()
}
// Generated one at a time: if one fails (e.g. it already exists), it is logged and the next one runs.
$('generate').onclick = async () => {
  const picked = boxes().filter((b) => b.checked).map((b) => b.value)
  const roles = activeRoles().map((r) => r.name)
  if (roles.length === 0) return show($('gen-out'), 'Error: enable at least one role in "Color roles"', true)
  const rolesCollection = $<HTMLSelectElement>('roles-collection').value
  const lines: string[] = []
  let failed = 0
  generating = true
  refreshPick()
  for (const [i, file] of picked.entries()) {
    const name = COMPONENTS.find((c) => c[0] === file)![1]
    show($('gen-out'), [...lines, `Generating ${name} (${i + 1} of ${picked.length})…`].join('\n'))
    let result: { ok: boolean; text: string }
    try {
      const res = await fetch(`${DESCRIPTORS}${file}.json?t=${Date.now()}`, { cache: 'no-store' })
      if (!res.ok) throw new Error(`Could not download the descriptor (HTTP ${res.status})`)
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
  show($('gen-out'), [...lines, '', `${picked.length - failed} generated, ${failed} failed. Bound to "${rolesCollection}".`].join('\n'), failed > 0)
}

// ------------------------------------------------------------------ messages from the main code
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
      send({ type: 'list-collections' }) // the role collections have just been created
      show($('out'), `✓ ${msg.created} new variables, ${msg.updated} updated\nCollections: ${msg.collections!.join(', ')}${notes}`)
      break
    }
    case 'scale-preview':
      if (msg.error) show($('preview'), msg.error, true)
      else {
        const below = parseInt(num('space-below'), 10) // position of the base in Space (0-indexed)
        show(
          $('preview'),
          `Radius  ${scaleLine(msg.radius!, 0)} + full ${RADIUS_FULL}\nSpace   ${scaleLine(msg.space!, below)}\n(${msg.radius!.length} + ${msg.space!.length} tokens, base in [ ])`,
        )
      }
      break
    case 'scale-applied': {
      const warn = (['Radius', 'Space'] as const)
        .filter((c) => msg.leftover![c].length)
        .map((c) => `\n⚠ Unused (not deleted): ${c}/${msg.leftover![c].join(', ')}`)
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
      show($('patch-out'), ch.length ? '(click the button to see the change in the code)' : '(nothing to prepare)')
      const warn = msg.warnings!.length ? '\n\n⚠ ' + msg.warnings!.join('\n⚠ ') : ''
      const head = ch.length === 0 ? `✓ No changes: Figma matches the repo (${msg.checked} editable tokens checked)` : `${ch.length} change(s) in Figma compared with the repo (${msg.checked} checked):`
      const lines = ch.map((c) => `• ${c.label}\n    → ${c.file}${c.cssVar ? ' · ' + c.cssVar : ''}`)
      show($('diff-out'), [head, ...lines].join('\n') + warn)
      break
    }
    case 'diff-error':
      show($('diff-out'), 'Error: ' + msg.message, true)
      break
    case 'text-styles-generated':
      show($('ts-out'), `✓ ${msg.total} text styles (${msg.created} new, ${msg.updated} updated). Find them on a text layer → Typography → styles icon.${msg.notes!.filter((n) => !n.startsWith('Typography:')).map((n) => '\n' + n).join('')}`)
      break
    case 'text-styles-error':
      show($('ts-out'), 'Error: ' + msg.message, true)
      break
    case 'component-generated':
      onGenerated?.({ ok: true, text: `${msg.variants} variants` })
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
