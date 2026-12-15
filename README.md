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

Estado: importa `tokens.json` del repo como Figma Variables (Radius, Scaling y Color). Para el color se elige: Light y Dark como modos de una colección `Color` (o en `Color Light` + `Color Dark` si el plan de Figma solo permite 1 modo), solo Light, o solo Dark. Los colores se organizan en **roles** (nombres propios que apuntan a una familia de Radix): `neutral`; `primary`, `secondary` y `tertiary` (marca, los dos últimos opcionales); y `danger`, `success`, `warning` e `info` (estado), con color por defecto y todo editable. Cada rol se elige por selector de color, hex (se asigna la familia más cercana en CIELAB, avisando si es aproximada) o familia. Se importan las familias usadas como primitivas (`Color…`) y cada rol como colección de **alias** (`Roles…`: `primary/9` → `indigo/9`), así cambiar de tono es repuntar el alias. Cada rol expone `1…12`, la escala alfa `a1…a12` (fondos translúcidos, p. ej. el de la variante soft) y `contrast` (texto sobre el paso 9). También calcula escalas de Radius y Space (base × escala^i, con pasos por debajo y por encima de la base, siempre enteros): **Radius** admite como máximo 6 tokens y además tiene siempre `Radius/full = 999` (radio de píldora, valor fijo fuera de la escala); Space llega a 20. Siguiente: color (neutros y tonos intercambiables) y sync inverso.
