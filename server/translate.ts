// Translates the Figma diff into a patch: asks the AI for the replacements and verifies them before returning.
import { applyEdits, checkChanges, EDITABLE_FILES, lineDiff, verifyPatch, type Change, type Edit, type Files } from './patch.ts'

export interface Proposal { summary: string; edits: Edit[] }
/** Who proposes the patch: Claude (claude.ts) or the mock (mock.ts). */
export type Proposer = (changes: Change[], files: Files) => Promise<Proposal>

export interface PatchResult { summary: string; changes: Change[]; files: { file: string; diff: string; after: string }[] }

export async function translate(input: unknown, files: Files, families: readonly string[], propose: Proposer): Promise<PatchResult> {
  const changes = checkChanges(input, files, families)
  const { summary, edits } = await propose(changes, files)
  const after = applyEdits(files, edits)
  verifyPatch(files, after, changes)
  return {
    summary,
    changes,
    files: EDITABLE_FILES.filter((f) => after[f] !== files[f]).map((f) => ({ file: f, diff: lineDiff(files[f], after[f]), after: after[f] })),
  }
}
