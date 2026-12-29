import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { z } from 'zod'

z.config({ jitless: true })
const date = z.iso.date().refine(value => value.startsWith('2026-12-'))
const rows = {
  A: [['03', 2], ['17', 4], ['28', 3]],
  B: [['17', 9]],
}
export function result(data) {
  return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data }
}

export async function serve(request, tenant) {
  const server = new McpServer({ name: 'fictional-training', version: '0.1.0' })
  const annotations = { readOnlyHint: true, openWorldHint: false }
  server.registerTool('list_training_dogs', {
    annotations, inputSchema: z.strictObject({}),
  }, () => result({ dogs: ['dog-1'] }))
  server.registerTool('read_training_logs', {
    annotations, description: 'Fictional December 2026 sessions, inclusive dates.',
    inputSchema: z.strictObject({
      dog: z.literal('dog-1'), from: date, through: date,
      limit: z.number().int().min(1).max(50).default(20),
    }),
  }, ({ from, through, limit }) => {
    if (from > through) throw new Error('Invalid date range')
    const sessions = rows[tenant].map(([day, skillsWorkedOnCount]) => ({
      sessionDate: '2026-12-' + day, phase: 'training', skillsWorkedOnCount,
    })).filter(row => row.sessionDate >= from && row.sessionDate <= through)
    return result({ asOf: '2026-12-31T23:59:59Z', sessions: sessions.slice(0, limit),
      truncated: sessions.length > limit })
  })
  return respond(request, server)
}

export async function respond(request, server) {
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined, enableJsonResponse: true,
  })
  await server.connect(transport)
  return transport.handleRequest(request)
}
