import { timingSafeEqual } from 'node:crypto'
import { supabaseAdmin } from '@/lib/flows/admin-client'

export async function GET(request: Request) {
  const token = process.env.WORKER_HEALTH_TOKEN
  if (!token || token.length < 32) return new Response(null, { status: 404 })
  const supplied = Buffer.from(request.headers.get('authorization') ?? '')
  const expected = Buffer.from(`Bearer ${token}`)
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    return new Response(null, { status: 401 })
  }
  const { data, error } = await supabaseAdmin().rpc('worker_queue_metrics')
  if (error || !data) return Response.json({ healthy: false }, { status: 503 })
  const healthy = data.deadLetterCount === 0 && data.unknownDeliveryCount === 0
    && data.oldestConversationSeconds < 300 && data.oldestSendSeconds < 300
    && data.oldestCoachSendSeconds < 300 && !(data.channelDownCount > 0)
  return Response.json({ healthy, ...data }, {
    status: healthy ? 200 : 503, headers: { 'Cache-Control': 'no-store' },
  })
}
