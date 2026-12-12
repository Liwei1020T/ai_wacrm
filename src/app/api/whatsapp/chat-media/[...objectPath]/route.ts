import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { requireApiKey } from '@/lib/auth/api-context'
import { toApiErrorResponse } from '@/lib/api/v1/respond'
import { CHAT_MEDIA_BUCKET, chatMediaPath, chatMediaUrl } from '@/lib/media/chat-media'
import { mediaProxyHeaders } from '@/lib/media/proxy-response-headers'

export async function GET(request: Request, { params }: { params: Promise<{ objectPath: string[] }> }) {
  const usesApiKey = request.headers.has('authorization')
  try {
    const { supabase, accountId } = usesApiKey
      ? await requireApiKey(request, 'messages:read')
      : await getCurrentAccount()
    const { objectPath } = await params
    const path = chatMediaPath(chatMediaUrl(objectPath.join('/')), accountId)
    if (!path) return new Response(null, { status: 404 })

    if (usesApiKey) {
      const message = await supabase.from('messages')
        .select('id, conversations!inner(account_id)')
        .eq('conversations.account_id', accountId)
        .eq('media_url', chatMediaUrl(path)).limit(1).maybeSingle()
      if (message.error || !message.data) return new Response(null, { status: 404 })
    }

    const { data, error } = await supabase.storage.from(CHAT_MEDIA_BUCKET).download(path)
    if (error || !data) return new Response(null, { status: 404 })
    return new Response(data, {
      headers: { ...mediaProxyHeaders(objectPath.at(-1) ?? '', data.type), 'Cache-Control': 'private, no-store' },
    })
  } catch (error) {
    return usesApiKey ? toApiErrorResponse(error) : toErrorResponse(error)
  }
}
