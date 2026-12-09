import { createHash } from 'node:crypto'
import { NextResponse } from 'next/server'
import { databaseError, requireAdminWrite } from '@/lib/academy/http'
import { loadAiConfig } from '@/lib/ai/config'
import { ingestDocument } from '@/lib/ai/knowledge'
import { isUuid } from '@/lib/api/v1/pagination'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { crawlNotion } from '@/lib/knowledge/notion'

export const maxDuration = 300

// The integration token belongs to one business, so syncing is tied to one account.
const configured = (accountId: string) => Boolean(process.env.NOTION_TOKEN && process.env.NOTION_ROOT_PAGE_ID
  && process.env.ARTSPORT_ACCOUNT_ID === accountId)

export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const { data, error } = await supabase.from('notion_documents')
      .select('id, title, source_url, content, status, fetched_at, last_edited_time, published_version, content_hash, published_hash')
      .order('title').limit(300)
    return error ? databaseError(error) : NextResponse.json({ configured: configured(accountId), documents: data })
  } catch (error) {
    return toErrorResponse(error)
  }
}

/** Sync: fetch the tree and queue changed pages for review. Nothing is published here. */
export async function POST() {
  try {
    const { accountId, limited } = await requireAdminWrite()
    if (limited) return limited
    if (!configured(accountId)) {
      return NextResponse.json({ error: 'Notion integration is not configured for this account' }, { status: 503 })
    }
    let pages
    try {
      pages = await crawlNotion(process.env.NOTION_ROOT_PAGE_ID!, process.env.NOTION_TOKEN!)
    } catch (error) {
      console.error('[notion] sync failed', error instanceof Error ? error.message : 'unknown')
      return NextResponse.json({ error: 'Notion sync failed; existing knowledge is unchanged' }, { status: 502 })
    }
    if (!pages.some(page => page.content)) {
      return NextResponse.json({ error: 'Notion returned no content; existing knowledge is unchanged' }, { status: 502 })
    }
    const db = supabaseAdmin()
    const existing = await db.from('notion_documents').select('page_id, content_hash, status').eq('account_id', accountId)
    if (existing.error) return databaseError(existing.error)
    const known = new Map(existing.data.map(row => [row.page_id, row]))
    let changed = 0
    for (const page of pages) {
      const hash = createHash('sha256').update(`${page.title}\n${page.content}`).digest('hex')
      const previous = known.get(page.pageId)
      known.delete(page.pageId)
      if (previous?.content_hash === hash && previous.status !== 'MISSING') continue
      changed++
      const { error } = await db.from('notion_documents').upsert({
        account_id: accountId, page_id: page.pageId, title: page.title, source_url: page.url, content: page.content,
        content_hash: hash, last_edited_time: page.lastEdited, fetched_at: new Date().toISOString(), status: 'PENDING_REVIEW',
      }, { onConflict: 'account_id,page_id' })
      if (error) return databaseError(error)
    }
    // A vanished page is flagged for review; its published copy stays until an admin acts.
    if (known.size) {
      const { error } = await db.from('notion_documents').update({ status: 'MISSING' })
        .eq('account_id', accountId).in('page_id', [...known.keys()])
      if (error) return databaseError(error)
    }
    return NextResponse.json({ pages: pages.length, changed, missing: known.size })
  } catch (error) {
    return toErrorResponse(error)
  }
}

/** Review: publish a page into the knowledge index, or unpublish/reject it. */
export async function PATCH(request: Request) {
  try {
    const { accountId, userId, limited } = await requireAdminWrite()
    if (limited) return limited
    const body = await request.json().catch(() => null)
    if (!isUuid(body?.id) || !['PUBLISH', 'REJECT'].includes(body?.decision)) {
      return NextResponse.json({ error: 'Invalid review' }, { status: 400 })
    }
    const db = supabaseAdmin()
    const { data: doc, error } = await db.from('notion_documents').select('*')
      .eq('id', body.id).eq('account_id', accountId).maybeSingle()
    if (error) return databaseError(error)
    if (!doc) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    // The admin approves exactly the text they saw.
    if (doc.content_hash !== body.contentHash) {
      return NextResponse.json({ error: 'The page changed. Reload and review again.' }, { status: 409 })
    }

    if (body.decision === 'REJECT') {
      if (doc.knowledge_document_id) {
        const removed = await db.from('ai_knowledge_documents').delete()
          .eq('id', doc.knowledge_document_id).eq('account_id', accountId)
        if (removed.error) return databaseError(removed.error)
      }
      const result = await db.from('notion_documents').update({ status: 'REJECTED', published_hash: null }).eq('id', doc.id)
      return result.error ? databaseError(result.error) : NextResponse.json({ ok: true })
    }

    let documentId = doc.knowledge_document_id as string | null
    const row = { title: doc.title, content: `${doc.title}\n${doc.content}` }
    const saved = documentId
      ? await db.from('ai_knowledge_documents').update(row).eq('id', documentId).eq('account_id', accountId).select('id').single()
      : await db.from('ai_knowledge_documents').insert({ ...row, account_id: accountId, created_by: userId }).select('id').single()
    if (saved.error) return databaseError(saved.error)
    documentId = saved.data.id
    const linked = await db.from('notion_documents').update({ knowledge_document_id: documentId }).eq('id', doc.id)
    if (linked.error) return databaseError(linked.error)
    // ingestDocument inserts the new chunks before removing the old ones.
    const config = await loadAiConfig(db, accountId, { requireActive: false }).catch(() => null)
    await ingestDocument(db, accountId, { embeddingsApiKey: config?.embeddingsApiKey ?? null }, documentId!, row.content)
    const published = await db.from('notion_documents').update({
      status: 'PUBLISHED', published_hash: doc.content_hash, published_version: doc.published_version + 1,
    }).eq('id', doc.id)
    return published.error ? databaseError(published.error) : NextResponse.json({ ok: true })
  } catch (error) {
    return toErrorResponse(error)
  }
}
