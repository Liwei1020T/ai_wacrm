import { beforeEach, describe, expect, it, vi } from 'vitest'

// Records each query-builder call so the test can see which filters reached the database.
let calls: [string, ...unknown[]][] = []

vi.mock('@/lib/auth/account', async () => {
  const actual = await vi.importActual<typeof import('@/lib/auth/account')>('@/lib/auth/account')
  return {
    ...actual,
    getCurrentAccount: vi.fn(async () => ({
      supabase: {
        from: (table: string) => {
          calls.push(['from', table])
          const b: Record<string, unknown> = {}
          for (const name of ['select', 'eq', 'gte', 'in', 'or', 'order']) {
            b[name] = (...args: unknown[]) => { calls.push([name, ...args]); return b }
          }
          b.range = async () => ({ data: [], error: null, count: 0 })
          return b
        },
      },
    })),
  }
})

vi.mock('@/lib/academy/http', () => ({
  requireAdminWrite: async () => ({ accountId: 'acc', userId: 'u', limited: null }),
  databaseError: () => new Response(null, { status: 500 }),
}))
vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      calls.push(['from', table])
      const b: Record<string, unknown> = {}
      for (const name of ['update', 'in', 'eq']) b[name] = (...args: unknown[]) => { calls.push([name, ...args]); return b }
      b.select = async () => ({ data: [{ id: 'a' }, { id: 'b' }], error: null })
      b.insert = (row: unknown) => { calls.push(['insert', row]); return { select: () => ({ single: async () => ({ data: row, error: null }) }) } }
      return b
    },
  }),
}))

import { GET, PATCH, POST } from './route'

const VENUE = '11111111-1111-4111-8111-111111111111'
const get = (entity: string, query: string) =>
  GET(new Request(`http://x/api/academy/${entity}?${query}`), { params: Promise.resolve({ entity }) })
const used = (name: string) => calls.filter(c => c[0] === name).map(c => c.slice(1))

beforeEach(() => { calls = [] })

describe('GET /api/academy/[entity]', () => {
  it('narrows upcoming sessions by date and venue on the server', async () => {
    expect((await get('class_sessions', `date=2026-12-12&venue=${VENUE}`)).status).toBe(200)
    expect(used('gte')).toHaveLength(1)
    expect(used('eq')).toEqual([['local_date', '2026-12-12'], ['venue_id', VENUE]])
  })

  it('looks up referenced sessions by id, past ones included', async () => {
    await get('class_sessions', `ids=${VENUE}`)
    expect(used('in')).toEqual([['id', [VENUE]]])
    expect(used('gte')).toHaveLength(0)
  })

  it('searches students by name, parent or phone', async () => {
    await get('students', 'q=Ali')
    expect(String(used('or')[0][0])).toContain('name.ilike.*Ali*')
  })

  it('rejects malformed filters', async () => {
    expect((await get('class_sessions', 'date=12-12-2026')).status).toBe(400)
    expect((await get('coach_assignments', 'ids=not-a-uuid')).status).toBe(400)
  })
})

describe('PATCH a price shared by several venues', () => {
  const patch = (entity: string, body: unknown) =>
    PATCH(new Request(`http://x/api/academy/${entity}`, { method: 'PATCH', body: JSON.stringify(body) }), { params: Promise.resolve({ entity }) })
  const OTHER = '22222222-2222-4222-8222-222222222222'

  it('changes only the amount, on these rows of this account, in one statement', async () => {
    const response = await patch('pricing_plans', { ids: [VENUE, OTHER], amount: 150, active: false })
    expect(await response.json()).toEqual({ updated: 2 })
    expect(used('update')).toEqual([[{ amount: '150' }]]) // money travels as text, as for a single row
    expect(used('in')).toEqual([['id', [VENUE, OTHER]]])
    expect(used('eq')).toEqual([['account_id', 'acc']])
  })

  it.each([{ ids: [], amount: 1 }, { ids: ['x'], amount: 1 }, { ids: [VENUE] }, { ids: [VENUE], amount: -1 }, { ids: [VENUE], amount: '' }])(
    'refuses %o', async body => {
      expect((await patch('pricing_plans', body)).status).toBe(400)
      expect(used('update')).toEqual([])
    })

  it('is for prices only', async () => {
    expect((await patch('venues', { ids: [VENUE], amount: 1 })).status).toBe(400)
    expect(used('update')).toEqual([])
  })
})

describe('a new area', () => {
  const add = (body: unknown) =>
    POST(new Request('http://x/api/academy/areas', { method: 'POST', body: JSON.stringify(body) }), { params: Promise.resolve({ entity: 'areas' }) })

  it.each([
    [{ name: 'Bayan Lepas (South)', code: '' }, 'BAYAN_LEPAS_SOUTH'],
    [{ name: '大山脚' }, '大山脚'],
    [{ name: 'Penang', code: 'PG' }, 'PG'],
  ])('gets its code from %o', async (body, code) => {
    expect((await add(body)).status).toBe(201)
    expect(used('insert')[0][0]).toMatchObject({ code, account_id: 'acc' })
  })
})
