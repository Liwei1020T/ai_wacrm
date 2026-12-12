import type { SupabaseClient } from '@supabase/supabase-js'
import { expect, it } from 'vitest'
import { claimIfUnassigned, releaseOwn } from './handler'

function recorder() {
  const calls: unknown[][] = []
  const chain: Record<string, unknown> = {}
  for (const name of ['from', 'update', 'eq', 'is']) {
    chain[name] = (...args: unknown[]) => { calls.push([name, ...args]); return chain }
  }
  chain.then = (resolve: (value: unknown) => unknown) => resolve({ error: null })
  return { db: chain as unknown as SupabaseClient, calls }
}

it('claims only a chat nobody holds', async () => {
  const { db, calls } = recorder()
  await claimIfUnassigned(db, 'c1', 'u1')
  expect(calls).toEqual([['from', 'conversations'], ['update', { assigned_agent_id: 'u1' }],
    ['eq', 'id', 'c1'], ['is', 'assigned_agent_id', null]])
})

it('releases only the caller’s own name', async () => {
  const { db, calls } = recorder()
  await releaseOwn(db, 'c1', 'u1')
  expect(calls).toEqual([['from', 'conversations'], ['update', { assigned_agent_id: null }],
    ['eq', 'id', 'c1'], ['eq', 'assigned_agent_id', 'u1']])
})
