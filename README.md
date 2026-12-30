# Figma ⇄ Code

A Figma plugin that keeps a design system in sync with its code in both directions, without either side overwriting the other.

- **Code → Figma:** tokens are imported as Variables and text styles, and 37 [Radix Themes](https://www.radix-ui.com/themes) components are generated as component sets bound to those variables.
- **Figma → code:** design changes come back as a **Pull Request** that someone reviews. Nothing is ever written straight to `main`.

The design system's code lives in [figma-code-loop-source](https://github.com/Fabre-92/figma-code-loop-source). A real change made in Figma and turned into a PR: [PR #1](https://github.com/Fabre-92/figma-code-loop-source/pull/1).

## The problem

Tokens and components usually exist twice, in Figma and in code, and drift apart. Syncing by hand is slow; letting a tool write to the repository on its own is risky.

## The loop

![The Figma and code loop: tokens and descriptors go from the repository to Figma, and editable changes return as a reviewed pull request](docs/loop.svg)

## Design decisions

| Decision | Why |
|---|---|
| **Code owns** the structure of components | A component has a single origin: its descriptor. Figma reproduces it and does not redefine it. |
| Only **a narrow set** of tokens can be edited from Figma | The manifest marks what is editable. Everything else is neither compared nor touched. |
| Going back to code is **always a PR** | It stays reviewable, has history and can be rejected. |
| **The AI proposes, the program decides** | Claude turns the list of changes into text edits. The service checks that the result contains exactly those changes and nothing else; otherwise it is discarded. |
| The **API key** is never in the plugin | It lives in a local Node service. The plugin does not know it. |
| Color by **roles** (`primary`, `danger`…), not by hues | Each role is an alias to a Radix family: changing hue means repointing the alias. |
| Generation is **all or nothing** | If a variable or style is missing, no node is created. An already generated component is never overwritten. |

## Try it

Requires Figma desktop and Node 22.18 or later (the service runs TypeScript directly).

```bash
npm install
npm run build
```

In Figma: **Plugins → Development → Import plugin from manifest…** and pick `manifest.json`.

Order inside the plugin:

1. **Import tokens from the repo.** Choose the color roles and Light/Dark (modes of one collection, or two collections if your Figma plan allows a single mode).
2. **Apply the scale** to Radius and Space.
3. **Generate text styles** (only needed to regenerate them; step 1 already creates them).
4. **Generate components:** tick the ones you want. They are laid out in rows of 4.

### Going back to code

You also need a clone of [figma-code-loop-source](https://github.com/Fabre-92/figma-code-loop-source) in `../design-system-source` (or wherever `DS_REPO` points), with `npm install` done, and the [`gh`](https://cli.github.com) CLI signed in with write access to that repository.

```bash
npm run server        # uses Claude: `ant auth login`, or ANTHROPIC_API_KEY in .env (see .env.example). It costs money.
npm run server:mock   # no AI, no key, no cost
```

In the plugin: **Compare Figma with the repo → Prepare code changes → Create PR on GitHub**.

The PR is prepared in a temporary `git worktree` from `origin/main`: it applies the verified patch, regenerates `tokens/tokens.json` and pushes a `figma/tokens-…` branch. Your working folder and `main` are not touched.

> The plugin reads tokens and descriptors from `raw.githubusercontent.com/Fabre-92/figma-code-loop-source`. To use your own repository, change those URLs in `src/ui.ts`.

## What can be changed from Figma

| In Figma | In code |
|---|---|
| `Radius/factor` and `Scaling/scaling` | `src/tokens.css` |
| A role's color family, or a new role | `tokens/roles.json` |

## Tokens

- **Color:** roles `neutral`, `primary`, `secondary`, `tertiary`, `danger`, `success`, `warning` and `info`. Each exposes `1…12`, the alpha scale `a1…a12` and `contrast`. Pick them by family, color picker or hex (the closest family is assigned in CIELAB, with a warning if it is approximate).
- **Master scale:** `value = round(base × ratio^i)` generates both Radius (up to 6 steps, plus `full`) and Space (up to 26). Changing the base or ratio moves radius, padding and height together.
- **Typography:** 54 Inter styles, `Text/1…9` and `Heading/1…9` in `Regular`, `Medium` and `Bold`, bound to variables.

## Components

1147 variants with the `neutral` and `primary` roles.

| Group | Components |
|---|---|
| Actions | Button, Icon Button, Segmented Control |
| Forms | Text Field, Text Area, Select, Select Content, Checkbox, Checkbox Card, Radio, Radio Card, Switch, Slider |
| Text | Text, Heading, Code, Kbd, Blockquote |
| Content | Card, Data List, Table, Avatar, Badge, Separator |
| Status | Callout, Progress, Spinner, Skeleton |
| Navigation | Tabs, Tab Nav, Dropdown Menu, Context Menu |
| Floating panels | Dialog, Alert Dialog, Popover, Hover Card, Tooltip |

Every color property is bound to a role variable, and text carries a text style (`Code` is the exception: it uses Roboto Mono).

## Known limits

- The master scale only changes Figma: Radius and Space do not go back to code.
- Changing a descriptor does not update what was already generated: delete the component set and generate it again.
- Components are drawn independently; the buttons in a Dialog are not Button instances.
- Radix's `classic` variants are not included (they rely on shadows that are not tokens).
- Spinner is static, and rows, columns and options are a fixed number.

## Structure

| Path | Where it runs | Purpose |
|---|---|---|
| `src/code.ts` and `src/*-gen.ts` | Figma sandbox | The only code with access to the document (`figma.*`). No DOM, no network. |
| `src/ui.ts`, `src/ui.html` | Iframe | Interface and network. No access to `figma.*`. |
| `src/diff.ts` | Plugin | Compares Figma with the manifest. |
| `server/` | Node, locally | Calls Claude, verifies the patch and opens the PR. |
| `manifest.json` | | Declares both halves and the allowed network domains. |

The two halves of the plugin share no memory: they only exchange messages.
