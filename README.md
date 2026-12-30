# figma-code-loop-plugin

Plugin de Figma del proyecto **Figma ⇄ Código**. Repo de origen del código: [figma-code-loop-source](https://github.com/Fabre-92/figma-code-loop-source).

## Estructura

| Archivo | Dónde corre | Para qué |
|---|---|---|
| `src/code.ts` | Sandbox de Figma | Único sitio con acceso a `figma.*` (documento, Variables, componentes). Sin DOM ni red. |
| `src/ui.ts` + `src/ui.html` | Iframe | DOM y `fetch` (hablará con el servicio Node local). Sin acceso a `figma.*`. `build.mjs` empaqueta `ui.ts` dentro de la plantilla HTML. |
| `manifest.json` | — | Declara ambas mitades y los dominios de red permitidos. |

Las dos mitades no comparten memoria: solo se envían mensajes. Regla: red y DOM → UI; documento → código principal.

## Desarrollo

Requiere Node 20+.

```bash
npm install
npm run build      # typecheck + bundle a dist/
npm run watch      # rebuild al guardar code.ts
```

En Figma **desktop**: Plugins → Development → *Import plugin from manifest…* → elige `manifest.json`. Logs: Plugins → Development → *Open console*.

> El `id` del manifest es un placeholder; Figma asigna el real al publicar. El puerto `localhost:3000` en `devAllowedDomains` es provisional hasta definir el servicio.

Estado: importa `tokens.json` del repo como Figma Variables (Radius, Scaling y Color). Para el color se elige: Light y Dark como modos de una colección `Color` (o en `Color Light` + `Color Dark` si el plan de Figma solo permite 1 modo), solo Light, o solo Dark. Los colores se organizan en **roles** (nombres propios que apuntan a una familia de Radix): `neutral`; `primary`, `secondary` y `tertiary` (marca, los dos últimos opcionales); y `danger`, `success`, `warning` e `info` (estado), con color por defecto y todo editable. Cada rol se elige por selector de color, hex (se asigna la familia más cercana en CIELAB, avisando si es aproximada) o familia. Se importan las familias usadas como primitivas (`Color…`) y cada rol como colección de **alias** (`Roles…`: `primary/9` → `indigo/9`), así cambiar de tono es repuntar el alias. Cada rol expone `1…12`, la escala alfa `a1…a12` (fondos translúcidos, p. ej. el de la variante soft) y `contrast` (texto sobre el paso 9). Además hay una **escala maestra**: una sola base y una sola escala (valor = redondear(base × escala^i), siempre enteros) generan a la vez **Radius** (pasos 1…6 como máximo, más `Radius/full = 999`, el radio de píldora, fijo y fuera de la fórmula) y **Space** (la misma fórmula con hasta 26 pasos y, si se quiere, pasos por debajo de la base). Con base 3 y escala 1,4: Radius = 3 4 6 8 12 16 y Space = 3 4 6 8 12 16 23 32 44 62, de modo que `Space/4…6` (8, 12, 16) son el padding de los tamaños 1-3 de Radix y `Space/7…9` (23, 32, 44) la altura. Cambiar base o escala mueve radio, padding y altura a la vez; si una de las dos escalas no es válida no se escribe ninguna. **Fase 3, paso 1 — Revisar cambios:** la sección 4 compara, en solo lectura, lo *editable* de Figma con el manifest del repo (`Radius/factor`, `Scaling/scaling` y la familia de cada rol) y lista las diferencias con el archivo del repo que habría que tocar (`src/tokens.css` o `tokens/roles.json`). Aún no escribe nada ni abre PR. **Fase 3, paso 2 — Servicio local:** `npm run server` arranca en `localhost:3000` un servicio que recibe el diff, pide el parche a Claude Haiku (`claude-haiku-5-5`) y **lo verifica** antes de devolverlo: solo pueden cambiar `src/tokens.css` y `tokens/roles.json`, con exactamente los valores pedidos. No escribe en el repo. Credencial: `ant auth login` o `ANTHROPIC_API_KEY` en `.env` (ver `.env.example`; la API tiene coste). `npm run server:mock` prueba el circuito sin IA ni credencial. El repo de código se busca en `../design-system-source` (o `DS_REPO`). **Tipografía:** al importar se crea la colección `Typography` (tamaños, interlineados de texto y de heading, espaciado en % y pesos de Radix) y 54 estilos de texto solo en Inter: `Text/1…9/{Regular,Medium,Bold}` y `Heading/1…9/{Regular,Medium,Bold}`, con tamaño, interlineado, espaciado y peso ligados a esas variables. La sección 3, **Generar estilos de texto**, los crea (o actualiza) por separado, sin red, desde las variables de `Typography`. **Generador de componentes (Fase 2, enfoque B):** (la sección 5 permite marcar varios y generarlos en lote; se colocan en filas de 4, con 100 px entre columnas y 200 px entre filas) `Generar componente` (Button o Badge) descarga `descriptors/<componente>.json` del repo de código y construye en Figma un component set con auto layout, con variantes `Variant × Size × Color` (solid y soft; tamaños 1-3; un color por rol activo). Cada propiedad visual queda ligada a una variable (el texto lleva además un estilo de texto, p. ej. `Text/2/Medium`, que hay que generar antes): relleno y texto a `Roles…/<rol>/…` (`9` y `contrast` en solid; `a3` y `a11` en soft), radio a `Radius/1…3`, altura, padding y gap a `Space`. Si falta alguna variable no se crea nada, y no pisa un componente ya generado. Siguiente: probar el generador en Figma y el sync inverso.

Fase 3, paso 3: el botón **Crear PR en GitHub** pide al servicio que abra un Pull Request en el repo de código. Trabaja en un `git worktree` temporal desde `origin/main`, aplica el parche ya verificado, regenera `tokens/tokens.json`, sube una rama `figma/tokens-…` y usa la sesión de `gh` (no hay tokens en el plugin). Nunca fusiona ni toca `main`.

**Text y Heading:** component sets de solo texto (`size 1–9 × weight × color`, 54 variantes) con su estilo de texto, el color ligado al rol (`neutral` → paso 12, `primary` → `a11`) y una propiedad `Text` editable.

**Text Field:** `surface`/`soft` × tamaños 1–3 × `default`/`filled`/`focus`/`disabled` × neutral/primary (48 variantes), ancho 240 px y propiedades de texto `Placeholder` y `Value`.

**Text Area:** como Text Field pero multilínea, con alto fijo 48/64/80 px según el tamaño (48 variantes).

**Checkbox:** `surface`/`soft` × tamaños 1–3 × `unchecked`/`checked`/`indeterminate` × `default`/`focus`/`disabled` × neutral/primary (108 variantes); la marca es un vector ligado al color del rol.

**Radio:** como Checkbox, redondo y con punto central (72 variantes).

**Switch:** `surface`/`soft` × 1–3 × `off`/`on` × `default`/`focus`/`disabled` × neutral/primary (72 variantes); botón blanco fijo.

**Select:** el campo cerrado, como Text Field con una flecha a la derecha (48 variantes). La lista desplegada irá con Dropdown Menu.

**Slider:** `surface`/`soft` × 1–3 × valor 0/25/50/75/100 × `default`/`disabled` × neutral/primary (120 variantes), 240 px.

**Segmented Control:** 1–3 × 2/3/4 opciones × la seleccionada (27 variantes), textos `Item 1…4` editables; solo neutral.

**Checkbox Card y Radio Card:** 1–3 × `unchecked`/`checked` × `default`/`focus`/`disabled` × neutral/primary (36 variantes cada uno), 280 px, textos `Title` y `Description` editables.

**Icon Button** (60 variantes, cuadrado, colores y estados de Button, icono ＋ de marcador) y **Callout** (`soft`/`surface`/`outline` × 1–3 × neutral/primary = 18, icono ⓘ y texto editable).

**Code** (`solid`/`soft`/`outline`/`ghost` × 1–3 × neutral/primary = 24, Roboto Mono) y **Kbd** (`soft`/`surface` × 1–3 = 6, neutro).

**Card** (`surface`/`ghost` × 1–3 = 6, 280 px, `Title` y `Description`) y **Separator** (`horizontal`/`vertical` × 1–3 × neutral/primary = 12).

**Avatar** (`solid`/`soft` × 1–3 × neutral/primary = 12, iniciales editables) y **Spinner** (1–3 = 3, estático).

**Skeleton** (`text`/`block`/`circle` × 1–3 = 9), **Progress** (`surface`/`soft` × 1–3 × 0/25/50/75/100 × neutral/primary = 60) y **Blockquote** (1–3 × neutral/primary = 6).

**Data List** (`horizontal`/`vertical` × 1–3 = 6) y **Table** (`surface`/`ghost` × 1–3 = 6, 3 columnas y 3 filas), en neutro.

**Tabs** y **Tab Nav** (1–2 × 2/3/4 pestañas × la elegida × neutral/primary = 36) y **Dropdown Menu** y **Context Menu** (`solid`/`soft` × 1–2 × neutral/primary = 8). Cada pareja se ve igual, como en Radix.

**Dialog**, **Alert Dialog** (acción en `danger`), **Popover** y **Hover Card** (tamaños 1–3), **Tooltip** (4 lados) y **Select Content** (`solid`/`soft` × 1–2 × neutral/primary = 8). El fondo oscurecido de los diálogos pertenece a la pantalla, no al componente.
