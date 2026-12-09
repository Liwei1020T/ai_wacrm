import { describe, expect, it, vi } from 'vitest'
import { crawlNotion, normalizePageId } from './notion'

const root = '406ff8b9aeba8009b40ee186ff8077d6'
const child = '11111111111111111111111111111111'
const rich = (text: string) => ({ rich_text: [{ plain_text: text }] })

function fake(overrides: Record<string, Response[]> = {}) {
  return vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input))
    const path = url.pathname + url.search
    const queued = overrides[path]?.shift()
    if (queued) return queued
    expect(init?.method).toBe('GET')
    if (url.pathname.startsWith('/v1/pages/')) {
      return Response.json({ url: 'https://notion.so/x', properties: { title: { type: 'title', title: [{ plain_text: 'Courses' }] } } })
    }
    if (url.pathname.includes(normalizePageId(root))) {
      return url.searchParams.has('start_cursor')
        ? Response.json({ results: [{ type: 'child_page', id: child, child_page: {} }], has_more: false })
        : Response.json({ results: [
            { type: 'paragraph', paragraph: rich('Fee RM80') },
            // A link to a page outside the tree must not be followed.
            { type: 'link_to_page', link_to_page: { page_id: '22222222222222222222222222222222' } },
          ], has_more: true, next_cursor: 'c2' })
    }
    return Response.json({ results: [], has_more: false })
  })
}

describe('Notion crawl', () => {
  it('reads only the root tree, with pagination', async () => {
    const request = fake()
    const pages = await crawlNotion(root, 'secret', request)
    expect(pages.map(p => p.pageId)).toEqual([normalizePageId(root), normalizePageId(child)])
    expect(pages[0].content).toBe('Fee RM80')
    const urls = request.mock.calls.map(([url]) => String(url))
    expect(urls.some(u => u.includes('search') || u.includes('22222222'))).toBe(false)
  })

  it('waits on 429 and aborts on a permission error', async () => {
    const path = `/v1/pages/${normalizePageId(root)}`
    const sleep = vi.fn(async () => {})
    await crawlNotion(root, 's', fake({ [path]: [new Response('', { status: 429, headers: { 'Retry-After': '2' } })] }), sleep)
    expect(sleep).toHaveBeenCalledWith(2000)
    await expect(crawlNotion(root, 's', fake({ [path]: [new Response('', { status: 403 })] }))).rejects.toThrow('403')
  })

  it('rejects a URL where a page id is expected', () => {
    expect(() => normalizePageId('https://evil.example/x')).toThrow()
  })
})
