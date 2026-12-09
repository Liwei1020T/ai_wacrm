// Private, read-only MCP endpoint over published business data (SPEC §6.4).
// No tool accepts an account, customer or URL.
import { timingSafeEqual } from 'node:crypto'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { readCappedBody } from '@/lib/whatsapp/webhook-body'

const str = { type: 'string', maxLength: 200 }
const TOOLS: { name: string; description: string; properties: Record<string, unknown>; required?: string[] }[] = [
  { name: 'get_areas', description: 'Active areas', properties: {} },
  { name: 'get_venues', description: 'Active venues and addresses', properties: { area_id: str } },
  { name: 'get_classes', description: 'Active class types and age ranges', properties: {} },
  { name: 'get_pricing', description: 'Prices effective today (MYR)', properties: { class_id: str } },
  { name: 'get_available_sessions', description: 'Upcoming sessions open for a free trial', properties: { venue_id: str, class_id: str } },
  { name: 'search_knowledge', description: 'Search admin-published course information and FAQ', properties: { query: str }, required: ['query'] },
]

function authorized(header: string | null) {
  const token = process.env.MCP_READ_TOKEN
  if (!token || token.length < 32 || !header) return false
  const a = Buffer.from(header)
  const b = Buffer.from(`Bearer ${token}`)
  return a.length === b.length && timingSafeEqual(a, b)
}

const uuid = (value: unknown) => typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value) ? value : null

async function callTool(name: string, args: Record<string, unknown>, accountId: string) {
  const db = supabaseAdmin()
  const scoped = (table: string, columns: string) => db.from(table).select(columns).eq('account_id', accountId)
  const today = new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10)
  if (name === 'get_areas') return scoped('areas', 'id, code, name').eq('active', true).limit(100)
  if (name === 'get_venues') {
    const query = scoped('venues', 'id, area_id, name, address, maps_url').eq('active', true).limit(100)
    return uuid(args.area_id) ? query.eq('area_id', uuid(args.area_id)!) : query
  }
  if (name === 'get_classes') return scoped('class_types', 'id, name, description, min_age, max_age').eq('active', true).limit(100)
  if (name === 'get_pricing') {
    const query = scoped('pricing_plans', 'class_type_id, venue_id, amount, currency, billing_cycle')
      .eq('active', true).lte('effective_from', today).or(`effective_to.is.null,effective_to.gte.${today}`).limit(100)
    return uuid(args.class_id) ? query.eq('class_type_id', uuid(args.class_id)!) : query
  }
  if (name === 'get_available_sessions') {
    let query = scoped('class_sessions', 'id, start_at, end_at, venue_id, class_type_id')
      .eq('status', 'SCHEDULED').eq('trial_available', true).gt('start_at', new Date().toISOString())
      .order('start_at').limit(50)
    if (uuid(args.venue_id)) query = query.eq('venue_id', uuid(args.venue_id)!)
    if (uuid(args.class_id)) query = query.eq('class_type_id', uuid(args.class_id)!)
    return query
  }
  return db.rpc('match_ai_knowledge_fts', {
    p_account_id: accountId, p_query: String(args.query ?? '').slice(0, 200), p_match_count: 5,
  })
}

export async function POST(request: Request) {
  const accountId = process.env.ARTSPORT_ACCOUNT_ID
  if (!accountId || !process.env.MCP_READ_TOKEN) return new Response(null, { status: 404 })
  if (!authorized(request.headers.get('authorization'))) return new Response(null, { status: 401 })
  const raw = await readCappedBody(request)
  if (raw === null) return new Response(null, { status: 413 })
  let message: { id?: unknown; method?: string; params?: { name?: string; arguments?: Record<string, unknown>; protocolVersion?: string } }
  try {
    message = JSON.parse(raw)
  } catch {
    return new Response(null, { status: 400 })
  }
  // Notifications carry no id and expect no body.
  if (message?.id === undefined) return new Response(null, { status: 202 })
  const reply = (result: unknown) => Response.json({ jsonrpc: '2.0', id: message.id, result })
  const fail = (code: number, text: string) => Response.json({ jsonrpc: '2.0', id: message.id, error: { code, message: text } })

  if (message.method === 'initialize') {
    return reply({
      protocolVersion: message.params?.protocolVersion ?? '2025-03-26',
      capabilities: { tools: {} },
      serverInfo: { name: 'artsport-readonly', version: '1' },
    })
  }
  if (message.method === 'ping') return reply({})
  if (message.method === 'tools/list') {
    return reply({ tools: TOOLS.map(tool => ({
      name: tool.name,
      description: tool.description,
      inputSchema: { type: 'object', properties: tool.properties, required: tool.required ?? [], additionalProperties: false },
    })) })
  }
  if (message.method === 'tools/call') {
    const tool = TOOLS.find(t => t.name === message.params?.name)
    const args = message.params?.arguments ?? {}
    if (!tool || Object.keys(args).some(key => !Object.hasOwn(tool.properties, key))) return fail(-32602, 'Unknown tool or argument')
    const { data, error } = await callTool(tool.name, args, accountId)
    if (error) return reply({ isError: true, content: [{ type: 'text', text: 'Lookup failed' }] })
    return reply({ content: [{ type: 'text', text: JSON.stringify(data) }] })
  }
  return fail(-32601, 'Method not found')
}
