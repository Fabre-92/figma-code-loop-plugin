// Phase 3, step 3: turns an ALREADY VERIFIED proposal into a Pull Request.
// Works in a temporary copy (git worktree) from origin/main: your folder and main are not touched.
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { EDITABLE_FILES, verifyPatch, type Change, type Files } from './patch.ts'

/** What the service stores after /patch. The plugin only sends the id: never the file contents. */
export interface Proposed { changes: Change[]; summary: string; before: Files; after: Files; mode: string }
export interface PrResult { url: string; branch?: string; existed: boolean }

const exec = promisify(execFile)
const findGh = () => process.env.DS_GH ?? [join(homedir(), '.local/bin/gh')].find((p) => existsSync(p)) ?? 'gh'

export const describe = (c: Change) =>
  c.kind === 'role-added' ? `new role ${c.path.slice(6)} → ${c.to}` : `${c.path}: ${c.from} → ${c.to}`

export async function createPr(repoDir: string, p: Proposed, gh = findGh()): Promise<PrResult> {
  const run = async (cmd: string, args: string[], cwd: string) => {
    try {
      const { stdout } = await exec(cmd, args, { cwd, timeout: 60_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1' } })
      return stdout.trim()
    } catch (e) {
      const err = e as Error & { stderr?: string }
      throw new Error(`"${cmd.split('/').pop()} ${args.find((a) => !a.startsWith('-') && !a.includes('credential')) ?? ''}" failed: ${(err.stderr || err.message).trim().slice(-400)}`)
    }
  }
  const title = `Tokens from Figma: ${p.changes.map(describe).join(', ')}`.slice(0, 200)

  const open = JSON.parse(await run(gh, ['pr', 'list', '--state', 'open', '--json', 'url,title', '--limit', '100'], repoDir)) as { url: string; title: string }[]
  const same = open.find((pr) => pr.title === title)
  if (same) return { url: same.url, existed: true }

  await run('git', ['fetch', '--quiet', 'origin', 'main'], repoDir)
  const tmp = await realpath(await mkdtemp(join(tmpdir(), 'figma-pr-')))
  const work = join(tmp, 'repo')
  const branch = `figma/tokens-${new Date().toISOString().replace(/\D/g, '').slice(0, 17)}`
  let added = false
  try {
    await run('git', ['worktree', 'add', '--quiet', '--no-track', '-b', branch, work, 'origin/main'], repoDir)
    added = true
    for (const f of EDITABLE_FILES)
      if ((await readFile(join(work, f), 'utf8')) !== p.before[f])
        throw new Error(`${f} in your folder does not match main on GitHub. Sync them (git pull or push) and compare again`)
    verifyPatch(p.before, p.after, p.changes)
    const changed = EDITABLE_FILES.filter((f) => p.after[f] !== p.before[f])
    for (const f of changed) await writeFile(join(work, f), p.after[f])

    // The manifest (tokens.json) is regenerated with the repo's script, which needs its dependencies.
    if (!existsSync(join(repoDir, 'node_modules'))) throw new Error('The code repo dependencies are missing: run npm install in it')
    await symlink(join(repoDir, 'node_modules'), join(work, 'node_modules'))
    await run(process.execPath, ['scripts/build-tokens.mjs'], work)

    await run('git', ['add', '--', ...changed, 'tokens/tokens.json'], work)
    await run('git', ['commit', '--quiet', '-m', title], work)
    await run('git', ['-c', 'credential.helper=', '-c', `credential.helper=!"${gh}" auth git-credential`, 'push', '--quiet', 'origin', branch], work)

    const body = [
      'Changes made in Figma and translated into code by the plugin.',
      '', ...p.changes.map((c) => `- ${describe(c)}`),
      '', `Proposed by \`${p.mode}\`: ${p.summary.replace(/@/g, '')}`,
      '', 'The service verified that the patch contains exactly these changes. `tokens/tokens.json` was regenerated with `scripts/build-tokens.mjs`.',
    ].join('\n')
    const out = await run(gh, ['pr', 'create', '--base', 'main', '--head', branch, '--title', title, '--body', body], work)
    const url = out.match(/https:\/\/\S+\/pull\/\d+/)?.[0]
    if (!url) throw new Error(`Branch ${branch} was pushed, but gh did not return the PR link`)
    return { url, branch, existed: false }
  } finally {
    // Cleanup: only what was created here (temporary copy and local branch; the remote branch belongs to the PR).
    if (added) {
      await run('git', ['worktree', 'remove', '--force', work], repoDir).catch(() => {})
      await run('git', ['branch', '--quiet', '-D', branch], repoDir).catch(() => {})
    }
    await rm(tmp, { recursive: true, force: true })
  }
}
