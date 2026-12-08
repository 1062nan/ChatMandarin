import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
const mocks = vi.hoisted(() => ({ client: vi.fn(), save: vi.fn(), history: vi.fn(), asr: vi.fn(), tts: vi.fn(), response: vi.fn(), mistakes: vi.fn(), prompt: vi.fn(), quota: vi.fn(), release: vi.fn(), session: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: mocks.client }))
vi.mock('@/lib/db/conversations', () => ({ getConversationContext: async (...args: unknown[]) => { const session = await mocks.session(...args); return session ? { session, turns: await mocks.history(...args) } : null } }))
vi.mock('@/lib/db/conversation-submission', () => ({ conversationFingerprint: () => 'hash', reserveConversation: mocks.quota, finishConversation: (_lease: string, args: unknown) => mocks.save(args), failConversation: mocks.release }))
vi.mock('@/lib/ai/volcengine-asr', () => ({ recognizeSpeech: mocks.asr }))
vi.mock('@/lib/ai/volcengine-tts', () => ({ synthesizeSpeech: mocks.tts }))
vi.mock('@/lib/ai/deepseek', () => ({ getConversationResponse: mocks.response }))
vi.mock('@/lib/ai/prompts', () => ({ buildConversationPrompt: mocks.prompt }))
vi.mock('@/lib/db/mistakes', () => ({ createMistakesFromErrors: mocks.mistakes }))
vi.mock('@/lib/audio/analyze', () => ({ analyzeAudio: () => ({ silent: false }) }))
vi.mock('@/lib/subscription/tier', () => ({ getSubscriptionContext: async () => ({ plan: 'plus' }), consumeConversationSeconds: vi.fn(() => { throw new Error('Legacy non-idempotent quota must not run') }) }))
vi.mock('@/lib/practice/request', async () => import('../../../../lib/practice/request'))
import { POST } from './route'
import { encodeWAV } from '@/lib/audio/wav-encoder'
function query(data: unknown) {
  const chain: any = {}
  for (const method of ['select', 'eq']) chain[method] = () => chain
  chain.single = chain.maybeSingle = async () => ({ data })
  return chain
}
function client(ended = false) {
  return { auth: { getUser: async () => ({ data: { user: { id: 'auth' } } }) }, from: (table: string) => query(table === 'profiles' ? { id: 'owner' } : table === 'conversations' ? { user_id: 'owner', scenario: 'real-scenario', hsk_level: 2, correction_mode: 'friendly', ended_at: ended ? 'yesterday' : null } : { name: { en: 'Real scenario' } }) }
}
function fixtureWav(seconds: number) {
  return encodeWAV(Float32Array.from({ length: seconds * 16000 }, (_, n) => 0.25 * Math.sin(n / 16000 * 2 * Math.PI * 440)))
}
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(r => { resolve = r })
  return { promise, resolve }
}
function request(audio: Blob = fixtureWav(1), turnIndex = 0) {
  const form = new FormData()
  form.append('audio', audio, 'recording.wav')
  form.append('conversation_id', 'session')
  form.append('turn_index', String(turnIndex))
  form.append('scenario_id', 'tampered')
  form.append('hsk_level', '6')
  return new NextRequest('http://localhost/api/conversation/turn', { method: 'POST', body: form })
}
beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('CONVERSATION_OVERLAP_TTS_SAVE', 'false')
  mocks.tts.mockResolvedValue({ audioBase64: null })
  mocks.client.mockResolvedValue(client())
  mocks.save.mockResolvedValue({ id: 'turn', user_text: '你好', ai_text: '你好', errors: [], grammar_score: null, word_choice_score: null })
  mocks.session.mockResolvedValue({ scenario_id: 'real-scenario', hsk_level: 2, correction_mode: 'friendly', completed_at: null })
  mocks.history.mockResolvedValue([])
  mocks.asr.mockResolvedValue({ text: '你好' })
  mocks.response.mockResolvedValue({ reply: '你好', errors: [], scores: { pronunciation: null, grammar: null, fluency: null, word_choice: null } })
  mocks.mistakes.mockResolvedValue(undefined)
  mocks.quota.mockResolvedValue({ state: 'reserved', lease_token: 'lease' })
  mocks.release.mockResolvedValue(true)
})
afterEach(() => vi.unstubAllEnvs())
describe('conversation turn persistence contract', () => {
  it('releases failed leases so identical audio can retry through the durable reservation', async () => {
    mocks.asr.mockRejectedValue(new Error('simulated ASR failure'))
    expect((await POST(request())).status).toBe(500)
    expect((await POST(request())).status).toBe(500)
    expect(mocks.quota).toHaveBeenCalledTimes(2)
    expect(mocks.quota.mock.calls[0].slice(1)).toEqual(mocks.quota.mock.calls[1].slice(1))
    expect(mocks.release).toHaveBeenCalledTimes(2)
    expect(mocks.save).not.toHaveBeenCalled()
  })
  it('rejects disguised non-audio before charging quota or calling ASR', async () => {
    const response = await POST(request(new Blob([new Uint8Array(32044)])))
    expect(response.status).toBe(400)
    expect(mocks.quota).not.toHaveBeenCalled()
    expect(mocks.asr).not.toHaveBeenCalled()
  })
  it('preserves unavailable scores and uses server-side learning settings', async () => {
    const response = await POST(request())
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(Object.values(body.scores)).toEqual([null, null, null, null])
    expect(Object.keys(body.timing).sort()).toEqual(['asr_ms', 'auth_ms', 'context_ms', 'durable_save_ms', 'form_data_ms', 'journal_ms', 'persistence_ms', 'profile_ms', 'quota_scenario_ms', 'reply_ms', 'server_ms', 'tts_ms'])
    for (const value of Object.values(body.timing)) expect(value).toEqual(expect.any(Number))
    expect(body.timing.server_ms).toBeGreaterThanOrEqual(body.timing.asr_ms)
    expect(mocks.prompt).toHaveBeenCalledWith(expect.objectContaining({ scenarioId: 'real-scenario', hskLevel: 2 }))
  })
  it('returns failure when the learner turn was not saved', async () => {
    mocks.save.mockRejectedValueOnce(new Error('insert failed'))
    expect((await POST(request())).status).toBe(500)
    expect(mocks.mistakes).not.toHaveBeenCalled()
  })
  it('replays a persisted turn before ASR or quota consumption', async () => {
    mocks.history.mockResolvedValueOnce([{ turn_index: 0, user_text: '之前', ai_text: '保存的回复', grammar_score: 80, word_choice_score: null }])
    const response = await POST(request())
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ ai_reply: '保存的回复', ai_audio: null, replayed: true })
    expect(mocks.tts).not.toHaveBeenCalled()
    expect(mocks.quota).not.toHaveBeenCalled()
    expect(mocks.asr).not.toHaveBeenCalled()
    expect(mocks.save).not.toHaveBeenCalled()
  })
  it('does not duplicate journal entries after a concurrent replay', async () => {
    mocks.save.mockResolvedValueOnce({ id: 'turn', duplicate: true, ai_text: 'Existing reply', errors: [], grammar_score: 70 })
    mocks.response.mockResolvedValueOnce({ reply: 'New reply', errors: [{ type: 'grammar', user_said: '你好', correct: '您好' }], scores: {} })
    const response = await POST(request())
    expect((await response.json()).ai_reply).toBe('Existing reply')
    expect(mocks.mistakes).not.toHaveBeenCalled()
  })
  it('does not invite duplicate practice when journal enrichment fails', async () => {
    mocks.response.mockResolvedValueOnce({ reply: '你好', errors: [{ type: 'grammar', user_said: '你好', correct: '您好' }], scores: {} })
    mocks.mistakes.mockRejectedValueOnce(new Error('subscription unavailable'))
    const response = await POST(request())
    expect(response.status).toBe(200)
    expect((await response.json()).warning).toContain('mistake journal')
  })
  it('rejects unowned context before quota or recognition', async () => {
    mocks.session.mockResolvedValueOnce(null)
    expect((await POST(request())).status).toBe(409)
    expect(mocks.quota).not.toHaveBeenCalled()
    expect(mocks.asr).not.toHaveBeenCalled()
  })
  it('denies exhausted quota without recognition or persistence', async () => {
    mocks.quota.mockResolvedValueOnce({ state: 'quota_denied', daily_remaining: 0 })
    expect((await POST(request())).status).toBe(429)
    expect(mocks.asr).not.toHaveBeenCalled()
    expect(mocks.save).not.toHaveBeenCalled()
  })
  it.each(['processing', 'conflict'])('does not recognize or release someone else reservation: %s', async state => {
    mocks.quota.mockResolvedValueOnce({ state })
    expect((await POST(request())).status).toBe(409)
    expect(mocks.asr).not.toHaveBeenCalled()
    expect(mocks.release).not.toHaveBeenCalled()
  })
  it('replays a concurrent completed reservation without recognition', async () => {
    mocks.quota.mockResolvedValueOnce({ state: 'completed', turn_data: { id: 'turn', ai_text: 'Saved' } })
    const response = await POST(request())
    expect(await response.json()).toMatchObject({ ai_reply: 'Saved', ai_audio: null, replayed: true })
    expect(mocks.tts).not.toHaveBeenCalled()
    expect(mocks.asr).not.toHaveBeenCalled()
    expect(mocks.release).not.toHaveBeenCalled()
  })
  it('clears a successful lease before optional journal work', async () => {
    expect((await POST(request())).status).toBe(200)
    expect(mocks.release).not.toHaveBeenCalled()
  })
  it('rejects a closed session before consuming quota or saving another turn', async () => {
    mocks.session.mockResolvedValueOnce({ completed_at: 'yesterday' })
    expect((await POST(request())).status).toBe(409)
    expect(mocks.quota).not.toHaveBeenCalled()
    expect(mocks.save).not.toHaveBeenCalled()
  })
})


describe('voice latency pilot estimators and invariants', () => {
  it.each([2, 7, 15])('overlaps entire TTS with saving on a %ss WAV, while keeping Mandarin response and voice', async duration => {
    vi.stubEnv('CONVERSATION_OVERLAP_TTS_SAVE', 'true')
    const audio = deferred<{ audioBase64: string }>()
    const save = deferred<unknown>()
    const reply = '当然可以。您要加冰吗？'
    const errors = [{ type: 'grammar', user_said: '我要一杯冰', correct: '我要一杯加冰的茶' }]
    mocks.tts.mockReturnValueOnce(audio.promise)
    mocks.asr.mockResolvedValueOnce({ text: '我要一杯冰' })
    mocks.response.mockResolvedValueOnce({ reply, errors, scores: { grammar: 80 } })
    mocks.save.mockReturnValueOnce(save.promise)
    let returned = false
    const requestFlight = POST(request(fixtureWav(duration))).then(result => { returned = true; return result })
    await vi.waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1))
    expect(mocks.tts).toHaveBeenCalledExactlyOnceWith(reply, 'BV700_streaming')
    expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({
      userAudioDurationMs: duration * 1000, aiResponseLatencyMs: undefined, aiText: reply, errors,
    }))
    audio.resolve({ audioBase64: 'test-audio' })
    await Promise.resolve()
    expect(returned).toBe(false)
    expect(mocks.mistakes).not.toHaveBeenCalled()
    save.resolve({ id: 'turn', ai_text: reply, errors, grammar_score: 80 })
    expect(await (await requestFlight).json()).toMatchObject({
      ai_reply: reply, ai_audio: 'test-audio', errors,
      timing_variant: 'overlap', timing_version: 2, latency_ms: null, replayed: false,
    })
    expect(mocks.quota).toHaveBeenCalledTimes(1)
    expect(mocks.mistakes).toHaveBeenCalledTimes(1)
    expect(mocks.release).not.toHaveBeenCalled()
  })

  it('defaults to serial when unset and persists the legacy latency field', async () => {
    vi.stubEnv('CONVERSATION_OVERLAP_TTS_SAVE', undefined)
    const audio = deferred<{ audioBase64: string }>()
    mocks.tts.mockReturnValueOnce(audio.promise)
    const flight = POST(request(fixtureWav(7)))
    await vi.waitFor(() => expect(mocks.tts).toHaveBeenCalledTimes(1))
    expect(mocks.save).not.toHaveBeenCalled()
    audio.resolve({ audioBase64: 'test-audio' })
    const body = await (await flight).json()
    expect(body).toMatchObject({ latency_ms: expect.any(Number), timing_variant: 'serial' })
    expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({ aiResponseLatencyMs: body.latency_ms }))
  })

  it('passes through server-selected Mandarin voice and identical prompt, history, and corrections in both variants', async () => {
    const transcript = '可以少放一点糖吗？'
    const reply = '可以。您想要微糖还是无糖？'
    const errors = [{ type: 'grammar', user_said: '少糖一点放', correct: '少放一点糖' }]
    const expectedHistory = [
      { role: 'user', content: '我要奶茶。' },
      { role: 'assistant', content: '您想要多甜？' },
      { role: 'user', content: transcript },
    ]
    mocks.prompt.mockReturnValue('canonical prompt')
    mocks.asr.mockResolvedValue({ text: transcript })
    mocks.response.mockResolvedValue({ reply, errors, scores: { grammar: 83 } })
    mocks.history.mockResolvedValue([{ turn_index: 0, user_text: '我要奶茶。', ai_text: '您想要多甜？' }])
    mocks.save.mockResolvedValue({ id: 'turn', user_text: transcript, ai_text: reply, errors, grammar_score: 83 })
    mocks.tts.mockResolvedValue({ audioBase64: 'same-audio-fixture' })
    const account = client()
    mocks.client.mockResolvedValue({
      ...account, from: (table: string) => table === 'profiles' ? query({ id: 'owner', tts_voice_type: 'BV701_streaming' }) : account.from(table),
    })
    async function run(mode: string) {
      vi.stubEnv('CONVERSATION_OVERLAP_TTS_SAVE', mode)
      const wav = fixtureWav(7)
      return POST(request(wav, 1))
    }
    const both = await Promise.all([await run('false'), await run('true')])
    for (const res of both) {
      expect(res.status).toBe(200)
      expect(await res.json()).toMatchObject({ user_text: transcript, ai_reply: reply, ai_audio: 'same-audio-fixture', errors, scores: { grammar: 83 } })
    }
    expect(mocks.response.mock.calls).toEqual([['canonical prompt', expectedHistory], ['canonical prompt', expectedHistory]])
    expect(mocks.tts.mock.calls).toEqual([[reply, 'BV701_streaming'], [reply, 'BV701_streaming']])
  })

  it('keeps a durable text reply if TTS fails, without attempting it again', async () => {
    vi.stubEnv('CONVERSATION_OVERLAP_TTS_SAVE', 'true')
    mocks.tts.mockRejectedValueOnce(new Error('provider error'))
    const result = await POST(request())
    expect(result.status).toBe(200)
    expect(await result.json()).toMatchObject({ ai_reply: '你好', ai_audio: null, replayed: false })
    expect(mocks.save).toHaveBeenCalledTimes(1)
    expect(mocks.tts).toHaveBeenCalledTimes(1)
  })

  it('returns no success or playback when the save fails with TTS in flight', async () => {
    vi.stubEnv('CONVERSATION_OVERLAP_TTS_SAVE', 'true')
    const audio = deferred<{ audioBase64: string }>()
    mocks.tts.mockReturnValueOnce(audio.promise)
    mocks.save.mockRejectedValueOnce(new Error('db failed'))
    const result = await POST(request())
    expect(result.status).toBe(500)
    expect(await result.json()).not.toHaveProperty('ai_audio')
    expect(mocks.release).toHaveBeenCalledTimes(1)
    expect(mocks.mistakes).not.toHaveBeenCalled()
    audio.resolve({ audioBase64: 'unused' })
  })
})
