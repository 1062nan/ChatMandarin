import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
const m = vi.hoisted(() => ({ auth: vi.fn(), upsert: vi.fn(), from: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({ auth: { getUser: m.auth } }),
  createSupabaseAdmin: () => ({ from: m.from }),
}))
import { POST } from './route'
function req(input: unknown, headers = {}) { return new NextRequest('https://example.test/api/practice/funnel', { method: 'POST', body: JSON.stringify(input), headers }) }
beforeEach(() => {
  vi.resetAllMocks()
  m.auth.mockResolvedValue({ data: { user: { id: 'auth-user-a' } } })
  m.from.mockReturnValue({ upsert: m.upsert })
  m.upsert.mockResolvedValue({ error: null })
})
describe('daily practice diagnostics', () => {
  it('only accepts one allowlisted stage and deduplicates by day and authenticated daily pseudonym', async () => {
    expect((await POST(req({ stage: 'mic_ready' }))).status).toBe(204)
    expect((await POST(req({ stage: 'mic_ready' }))).status).toBe(204)
    const row = m.upsert.mock.calls[0][0]
    expect(row).toEqual(m.upsert.mock.calls[1][0])
    expect(row.learner_day_key).toMatch(/^[0-9a-f]{64}$/)
    expect(Object.keys(row).sort()).toEqual(['day','learner_day_key','stage'])
    expect(JSON.stringify(row)).not.toContain('auth-user-a')
    expect(m.upsert.mock.calls[0][1]).toEqual({ onConflict: 'day,learner_day_key,stage', ignoreDuplicates: true })
    m.auth.mockResolvedValue({ data: { user: { id: 'auth-user-b' } } })
    await POST(req({ stage: 'mic_ready' }))
    expect(m.upsert.mock.calls[2][0].learner_day_key).not.toBe(row.learner_day_key)
  })
  it.each([{}, { stage: 'arbitrary' }, { stage: 'mic_ready', audio: 'forbidden' }, { stage: 'mic_ready', user_id: 'other' }, { stage: 'x'.repeat(300) }])('rejects content-bearing or invalid payloads: %j', async input => {
    expect((await POST(req(input))).status).toBe(400)
    expect(m.upsert).not.toHaveBeenCalled()
  })
  it('batches adjacent distinct stages with one verified auth request', async () => {
    expect((await POST(req({stages:['mic_requested','mic_ready','mic_ready','audio_prepared','turn_submitted']}))).status).toBe(204)
    expect(m.auth).toHaveBeenCalledTimes(1)
    const rows=m.upsert.mock.calls[0][0]
    expect(rows).toHaveLength(4)
    expect(rows.map((r: any)=>r.stage)).toEqual(['mic_requested','mic_ready','audio_prepared','turn_submitted'])
    expect(rows.every((r: any)=>r.learner_day_key===rows[0].learner_day_key)).toBe(true)
  })
  it.each([{stages:[]},{stages:['mic_ready','invalid']},{stages:['mic_ready'],audio:'forbidden'},{stages:Array(21).fill('mic_ready')},{stages:'mic_ready'}])('rejects invalid batch: %j',async input=>{
    expect((await POST(req(input))).status).toBe(400)
    expect(m.auth).not.toHaveBeenCalled()
    expect(m.upsert).not.toHaveBeenCalled()
  })
  it('does not accept anonymous or cross-site writes', async () => {
    m.auth.mockResolvedValue({ data: { user: null } })
    expect((await POST(req({ stage: 'mic_ready' }))).status).toBe(401)
    expect((await POST(req({ stage: 'mic_ready' }, { 'sec-fetch-site': 'cross-site' }))).status).toBe(403)
    expect(m.upsert).not.toHaveBeenCalled()
  })
})
