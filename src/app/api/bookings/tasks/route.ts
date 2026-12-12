import { NextResponse } from 'next/server'
import { databaseError } from '@/lib/academy/http'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'

const CATEGORIES = ['all', 'attendance', 'coach', 'reminder', 'delivery', 'history']

export async function GET(request: Request) {
  try {
    const { accountId } = await getCurrentAccount()
    const params = new URL(request.url).searchParams
    const category = params.get('category') ?? 'all'
    const page = Number(params.get('page') ?? 0)
    if (!CATEGORIES.includes(category) || !Number.isSafeInteger(page) || page < 0 || page > 10_000) {
      return NextResponse.json({ error: 'Invalid task filter' }, { status: 400 })
    }
    const { data, error } = await supabaseAdmin().rpc('trial_workbench', {
      p_account_id: accountId, p_category: category, p_page: page,
    })
    if (error) return databaseError(error)
    return NextResponse.json({ tasks: data.slice(0, 25), more: data.length > 25 })
  } catch (error) {
    return toErrorResponse(error)
  }
}
