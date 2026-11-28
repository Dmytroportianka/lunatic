import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { z } from 'zod'
import { type ToolName, toolSchemas } from './contracts'

export type ToolCaller = <T extends ToolName>(name: T, args: Record<string, unknown>) => Promise<z.infer<(typeof toolSchemas)[T]>>

export class McpClientError extends Error {
  readonly kind: 'unconfigured' | 'unauthorized' | 'upstream' | 'contract' | 'timeout'
  constructor(kind: McpClientError['kind'], message: string) {
    super(message)
    this.name = 'McpClientError'
    this.kind = kind
  }
}

const callToolResultSchema = z.object({
  content: z.array(z.object({ type: z.string(), text: z.string().optional() })),
  isError: z.boolean().optional(),
})

export function parseToolResult<T extends ToolName>(name: T, result: unknown): z.infer<(typeof toolSchemas)[T]> {
  const envelope = callToolResultSchema.safeParse(result)
  if (!envelope.success) {
    throw new McpClientError('contract', `MCP tool ${name} returned a malformed result envelope.`)
  }
  const text = envelope.data.content.find((c) => c.type === 'text')?.text
  if (text === undefined) {
    throw new McpClientError('contract', `MCP tool ${name} returned no text content.`)
  }
  if (envelope.data.isError === true) {
    const kind = /unauthorized|401|API key/i.test(text) ? 'unauthorized' : 'upstream'
    throw new McpClientError(kind, text)
  }
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    throw new McpClientError('contract', `MCP tool ${name} returned non-JSON text.`)
  }
  const parsed = toolSchemas[name].safeParse(json)
  if (!parsed.success) {
    throw new McpClientError('contract', `MCP tool ${name} payload failed contract validation: ${parsed.error.message}`)
  }
  return parsed.data as z.infer<(typeof toolSchemas)[T]>
}

/** Caller for the folder's LOCAL MCP server. No API key is sent:
 * the user's provider key lives only in the MCP server's env. */
export function createMcpToolCaller(opts: { mcpUrl: string; timeoutMs: number }): ToolCaller {
  return async (name, args) => {
    const client = new Client({ name: 'lunatic-ui', version: '0.2.0' })
    const transport = new StreamableHTTPClientTransport(new URL(opts.mcpUrl))
    try {
      await client.connect(transport)
      const result = await client.callTool({ name, arguments: args }, undefined, { timeout: opts.timeoutMs })
      return parseToolResult(name, result) as never
    } catch (err) {
      if (err instanceof McpClientError) throw err
      const message = err instanceof Error ? err.message : String(err)
      if (/timeout|timed out/i.test(message)) {
        throw new McpClientError('timeout', `Local MCP timed out after ${opts.timeoutMs}ms. Retry shortly.`)
      }
      if (/401|unauthorized/i.test(message)) {
        throw new McpClientError('unauthorized', 'Provider key rejected by the data provider. Check the provider key in the MCP server environment on this VM (set outside chat).')
      }
      throw new McpClientError('upstream', `Local MCP unreachable at ${opts.mcpUrl} (${message}). Is the MCP server running on this VM? Retry shortly.`)
    } finally {
      await client.close().catch(() => undefined)
    }
  }
}
