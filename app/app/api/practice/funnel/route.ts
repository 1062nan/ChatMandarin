import { createHash } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { createSupabaseServerClient, createSupabaseAdmin } from '@/lib/supabase/server'
import { isFunnelStage, FUNNEL_STAGES } from '@/lib/practice/funnel'
import { readBoundedBytes } from '@/lib/http/bounded-json'

export const runtime = 'nodejs'

export async function POST(request: NextRequest) {
  try {
    if (request.headers.get('sec-fetch-site') === 'cross-site') return new NextResponse(null, { status: 403 })
    const input = JSON.parse(new TextDecoder().decode(await readBoundedBytes(request, 512)))
    const batched = input && Object.keys(input).length === 1 && Array.isArray(input.stages)
    const stages = batched ? input.stages : [input?.stage]
    if (!input || Object.keys(input).length !== 1 || stages.length < 1 ||
        stages.length > FUNNEL_STAGES.length || !stages.every(isFunnelStage)) {
      return NextResponse.json({ error: 'Invalid stage' }, { status: 400 })
    }
    const db = await createSupabaseServerClient()
    const { data: { user } } = await db.auth.getUser()
    if (!user) return new NextResponse(null, { status: 401 })
    const day = new Date().toISOString().slice(0, 10)
    // UUID-based daily pseudonym: no name, address, IP, device fingerprint, transcript, or audio.
    // The daily pseudonym changes each day; it is not an anonymous identity guarantee.
    const learnerDayKey = createHash('sha256').update('activation-v1:' + day + ':' + user.id).digest('hex')
    const rows = Array.from(new Set<string>(stages)).map(stage => ({
      day, learner_day_key: learnerDayKey, stage
    }))
    const { error } = await createSupabaseAdmin().from('practice_funnel_daily').upsert(
      batched ? rows : rows[0], { onConflict: 'day,learner_day_key,stage', ignoreDuplicates: true }
    )
    if (error) return new NextResponse(null, { status: 503 })
    return new NextResponse(null, { status: 204 })
  } catch {
    return new NextResponse(null, { status: 400 })
  }
}
