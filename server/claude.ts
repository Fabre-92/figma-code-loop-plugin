// The only place that talks to the Claude API. The SDK resolves the credential (ANTHROPIC_API_KEY in .env,
// or the `ant auth login` session); it never goes through the plugin.
import Anthropic from '@anthropic-ai/sdk'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { z } from 'zod'
import { EDITABLE_FILES } from './patch.ts'
import type { Proposer } from './translate.ts'

export const MODEL = 'claude-haiku-5-5'

const Schema = z.object({
  summary: z.string().describe('One or two sentences in English describing the change, for the PR title and body'),
  edits: z.array(z.object({ file: z.enum(EDITABLE_FILES), old_text: z.string(), new_text: z.string() })),
})

const SYSTEM = `You translate design token changes made in Figma into edits to the repository files.
Return exact text replacements: each old_text must appear exactly once in its file (include the variable name or key).
Make only the listed changes, without touching comments, formatting or any other value.
In tokens/roles.json, a new role (kind "role-added") is added as one more key and the JSON must remain valid.`

export function claudeProposer(client: Anthropic = new Anthropic()): Proposer {
  return async (changes, files) => {
    const response = await client.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      system: SYSTEM,
      messages: [{ role: 'user', content: JSON.stringify({ changes, files }) }],
      output_config: { effort: 'low', format: zodOutputFormat(Schema) },
    })
    if (response.stop_reason === 'refusal') throw new Error('Claude refused the request')
    if (response.stop_reason === 'max_tokens') throw new Error('Claude\'s response was cut off (max_tokens)')
    if (!response.parsed_output) throw new Error('Claude did not return a patch in the expected format')
    return response.parsed_output
  }
}

/** API errors in the words of whoever is using the plugin. */
export function explainClaudeError(e: unknown): string {
  const help = 'Set up the credential: `ant auth login`, or ANTHROPIC_API_KEY in the .env file, then restart the service.'
  if (e instanceof Anthropic.AuthenticationError) return 'The Claude API rejected the credential. ' + help
  if (e instanceof Anthropic.RateLimitError) return 'API rate limit reached: wait a moment and try again.'
  if (e instanceof Anthropic.APIConnectionError) return 'Could not connect to the Claude API.'
  if (e instanceof Anthropic.APIError) return `Claude API error (${e.status}): ${e.message}`
  const m = e instanceof Error ? e.message : String(e)
  return /authentication method|apiKey|credential/i.test(m) ? 'The API credential is missing. ' + help : m
}
