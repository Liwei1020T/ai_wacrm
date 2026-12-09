// Read-only crawl of one authorized Notion page tree (SPEC §12). No search,
// no writes: only the root and descendants discovered from it are requested.

export interface NotionPage {
  pageId: string
  title: string
  url: string
  content: string
  lastEdited: string | null
}

type Json = Record<string, unknown>
const API = 'https://api.notion.com/v1'
const MAX_PAGES = 300
const MAX_REQUESTS = 3000

export function normalizePageId(id: string): string {
  const hex = id.replace(/-/g, '').toLowerCase()
  if (!/^[0-9a-f]{32}$/.test(hex)) throw new Error('Invalid Notion page id')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

const plain = (rich: unknown) => Array.isArray(rich) ? rich.map(r => (r as Json).plain_text ?? '').join('') : ''

export async function crawlNotion(
  rootId: string, token: string, request = fetch,
  sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms)),
): Promise<NotionPage[]> {
  let requests = 0
  async function call(path: string, body?: Json): Promise<Json> {
    for (let attempt = 0; ; attempt++) {
      if (++requests > MAX_REQUESTS) throw new Error('Notion tree is larger than the sync limit')
      const response = await request(`${API}${path}`, {
        method: body ? 'POST' : 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(20_000),
        headers: { Authorization: `Bearer ${token}`, 'Notion-Version': '2022-06-28', 'Content-Type': 'application/json' },
        body: body && JSON.stringify(body),
      })
      if (response.status === 429 && attempt < 4) {
        await sleep(Math.min(Number(response.headers.get('Retry-After')) || 1, 30) * 1000)
        continue
      }
      // Any failure aborts the whole sync, so an outage never looks like deleted content.
      if (!response.ok) throw new Error(`Notion replied with HTTP ${response.status}`)
      return await response.json() as Json
    }
  }

  async function list(path: string, post: boolean): Promise<Json[]> {
    const rows: Json[] = []
    let cursor: string | null = null
    do {
      const data: Json = post
        ? await call(path, { page_size: 100, ...(cursor && { start_cursor: cursor }) })
        : await call(`${path}?page_size=100${cursor ? `&start_cursor=${encodeURIComponent(cursor)}` : ''}`)
      rows.push(...(data.results as Json[]))
      cursor = data.has_more ? data.next_cursor as string : null
    } while (cursor)
    return rows
  }

  const queue = [normalizePageId(rootId)]
  const seen = new Set(queue)
  const pages: NotionPage[] = []
  const enqueue = (id: string) => {
    if (seen.has(id)) return
    if (seen.size >= MAX_PAGES) throw new Error('Notion tree is larger than the sync limit')
    seen.add(id)
    queue.push(id)
  }

  while (queue.length) {
    const pageId = queue.shift()!
    const page = await call(`/pages/${pageId}`)
    const properties = Object.entries((page.properties ?? {}) as Record<string, Json>)
    const title = properties.map(([, p]) => p.type === 'title' ? plain(p.title) : '').join('').trim() || 'Untitled'
    // People, files and relations are skipped: only descriptive values reach review.
    const lines = properties.flatMap(([name, p]) => {
      const value = p.type === 'rich_text' ? plain(p.rich_text)
        : p.type === 'number' ? p.number
        : p.type === 'select' || p.type === 'status' ? (p[p.type as string] as Json | null)?.name
        : p.type === 'multi_select' ? (p.multi_select as Json[]).map(o => o.name).join(', ')
        : null
      return value === null || value === undefined || value === '' ? [] : [`${name}: ${value}`]
    })

    const walk = async (blockId: string, depth: number) => {
      for (const block of await list(`/blocks/${blockId}/children`, false)) {
        const type = block.type as string
        if (type === 'child_page') { enqueue(normalizePageId(block.id as string)); continue }
        if (type === 'child_database') {
          for (const row of await list(`/databases/${block.id}/query`, true)) enqueue(normalizePageId(row.id as string))
          continue
        }
        const data = (block[type] ?? {}) as Json
        const text = type === 'table_row' ? (data.cells as unknown[]).map(plain).join(' | ') : plain(data.rich_text)
        if (text) lines.push(text)
        if (block.has_children && depth < 6) await walk(block.id as string, depth + 1)
      }
    }
    await walk(pageId, 0)
    pages.push({
      pageId, title, url: String(page.url ?? ''), content: lines.join('\n').slice(0, 40_000),
      lastEdited: (page.last_edited_time as string) ?? null,
    })
  }
  return pages
}
