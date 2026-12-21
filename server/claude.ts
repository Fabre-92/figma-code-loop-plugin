// El único sitio que habla con la API de Claude. La credencial la resuelve el SDK (ANTHROPIC_API_KEY en .env,
// o la sesión de `ant auth login`); nunca pasa por el plugin.
import Anthropic from '@anthropic-ai/sdk'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { z } from 'zod'
import { EDITABLE_FILES } from './patch.ts'
import type { Proposer } from './translate.ts'

export const MODEL = 'claude-haiku-5-5'

const Schema = z.object({
  summary: z.string().describe('Una o dos frases en español que describan el cambio, para el título y el cuerpo del PR'),
  edits: z.array(z.object({ file: z.enum(EDITABLE_FILES), old_text: z.string(), new_text: z.string() })),
})

const SYSTEM = `Traduces cambios de tokens de diseño hechos en Figma a ediciones de los archivos del repositorio.
Devuelve sustituciones de texto exactas: cada old_text debe aparecer una sola vez en su archivo (incluye el nombre de la variable o la clave).
Haz solo los cambios de la lista, sin tocar comentarios, formato ni ningún otro valor.
En tokens/roles.json, un rol nuevo (kind "role-added") se añade como una clave más y el JSON debe seguir siendo válido.`

export function claudeProposer(client: Anthropic = new Anthropic()): Proposer {
  return async (changes, files) => {
    const response = await client.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      system: SYSTEM,
      messages: [{ role: 'user', content: JSON.stringify({ changes, files }) }],
      output_config: { effort: 'low', format: zodOutputFormat(Schema) },
    })
    if (response.stop_reason === 'refusal') throw new Error('Claude rechazó la petición')
    if (response.stop_reason === 'max_tokens') throw new Error('La respuesta de Claude se cortó (max_tokens)')
    if (!response.parsed_output) throw new Error('Claude no devolvió un parche con el formato esperado')
    return response.parsed_output
  }
}

/** Errores de la API en palabras de quien usa el plugin. */
export function explainClaudeError(e: unknown): string {
  const help = 'Configura la credencial: `ant auth login`, o ANTHROPIC_API_KEY en el archivo .env, y reinicia el servicio.'
  if (e instanceof Anthropic.AuthenticationError) return 'La API de Claude no acepta la credencial. ' + help
  if (e instanceof Anthropic.RateLimitError) return 'Límite de peticiones de la API alcanzado: espera un poco y reintenta.'
  if (e instanceof Anthropic.APIConnectionError) return 'No pude conectar con la API de Claude.'
  if (e instanceof Anthropic.APIError) return `Error de la API de Claude (${e.status}): ${e.message}`
  const m = e instanceof Error ? e.message : String(e)
  return /authentication method|apiKey|credential/i.test(m) ? 'Falta la credencial de la API. ' + help : m
}
