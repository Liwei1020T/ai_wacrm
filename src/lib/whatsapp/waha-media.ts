import { chatMediaUrl } from '@/lib/media/chat-media'
import { buildMediaPath, MEDIA_MAX_BYTES } from '@/lib/storage/upload-media'
import {
  MIRROR_BUCKET, MIRROR_FOLDER, mirrorFileName, normalizeMimeType, type MirrorStorage,
} from './mirror-inbound-media'

export type MediaContentType = 'image' | 'video' | 'audio' | 'document'

export function contentTypeForMime(mime: string): MediaContentType {
  const top = mime.split('/')[0]
  return top === 'image' || top === 'video' || top === 'audio' ? top : 'document'
}

export interface WahaMediaRef { url: string; mimetype?: string; filename?: string }

/**
 * Copy an attachment WAHA has just downloaded into `chat-media`. WAHA deletes its copy after
 * a few minutes (WHATSAPP_FILES_LIFETIME, 180 s by default), so this runs inside the webhook.
 * Best effort: any failure returns null and the message keeps its text placeholder.
 */
export async function mirrorWahaMedia(args: {
  storage: MirrorStorage
  accountId: string
  session: string
  providerMessageId: string
  timestamp: number
  media: WahaMediaRef
  baseUrl: string
  apiKey: string
  request?: typeof fetch
}): Promise<{ mediaUrl: string; mediaType: string; contentType: MediaContentType } | null> {
  const { storage, accountId, session, providerMessageId, timestamp, media, baseUrl, apiKey, request = fetch } = args
  try {
    // Only ever fetch WAHA's own file route for this session, from the configured WAHA host.
    const prefix = `/api/files/${session}/`
    const { pathname } = new URL(media.url)
    if (!pathname.startsWith(prefix) || !/^[A-Za-z0-9._-]+$/.test(pathname.slice(prefix.length))) return null
    const mediaId = (providerMessageId.split('_').pop() ?? '').replace(/[^A-Za-z0-9]/g, '').slice(0, 32)
    if (!mediaId) return null

    const response = await request(new URL(pathname, baseUrl), {
      headers: { 'X-Api-Key': apiKey }, redirect: 'error', signal: AbortSignal.timeout(15_000),
    })
    if (!response.ok) return null
    // shortcut: trusts Content-Length before buffering; stream with a byte cap if WAHA ever omits it.
    if (Number(response.headers.get('content-length')) > MEDIA_MAX_BYTES) return null
    const buffer = Buffer.from(await response.arrayBuffer())
    if (buffer.byteLength === 0 || buffer.byteLength > MEDIA_MAX_BYTES) return null

    const mime = normalizeMimeType(media.mimetype) ?? normalizeMimeType(response.headers.get('content-type'))
      ?? 'application/octet-stream'
    const path = buildMediaPath(
      accountId,
      mirrorFileName({ mediaId, mimeType: mime, fileName: media.filename, messageTimestamp: timestamp }),
      null,
      MIRROR_FOLDER,
    )
    const { error } = await storage.from(MIRROR_BUCKET).upload(path, buffer, {
      contentType: mime, cacheControl: '3600', upsert: true,
    })
    if (error) {
      console.warn(`[waha-media] upload refused (${mime}): ${error.message}`)
      return null
    }
    return { mediaUrl: chatMediaUrl(path), mediaType: mime, contentType: contentTypeForMime(mime) }
  } catch (error) {
    console.warn('[waha-media] could not copy attachment:', error instanceof Error ? error.message : error)
    return null
  }
}
