import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
const m = vi.hoisted(() => ({ server: vi.fn(), create: vi.fn(), llm: vi.fn(), tts: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: m.server }))
vi.mock('@/lib/db/conversations', () => ({ createConversation: m.create }))
vi.mock('@/lib/ai/deepseek', () => ({ getConversationResponse: m.llm }))
vi.mock('@/lib/ai/volcengine-tts', () => ({ synthesizeSpeech: m.tts }))
vi.mock('@/lib/ai/prompts', () => ({ buildConversationPrompt: () => 'prompt' }))
vi.mock('@/lib/ai/vocab-filter', () => ({ checkVocabularyLevel: () => ({ passed: true }) }))
import { POST } from './route'
function req(id: string) { return new NextRequest('https://example.test/api/conversation/start', { method:'POST', body: JSON.stringify({ scenario_id:id,hsk_level:2,correction_mode:'friendly'}) }) }
function setup(scenario: unknown) {
  m.server.mockResolvedValue({ auth: { getUser: async () => ({ data:{user:{id:'auth'}} }) }, from:(table:string) => {
    const c: any = { single: async()=>({data:{id:'profile'}}), maybeSingle:async()=>({data:scenario}) }
    c.select = c.eq = () => c
    return c
  } })
}
beforeEach(() => { vi.resetAllMocks(); setup({ name:{en:'Restaurant'} }); m.create.mockResolvedValue({id:'session',started_at:'now'}); m.llm.mockResolvedValue({reply:'欢迎！'}); m.tts.mockResolvedValue({audioBase64:'audio'}) })
describe('immediate curated opening',()=>{
  it('joins a durable restaurant session without waiting for LLM/TTS',async()=>{
    const r=await POST(req('restaurant')); expect(r.status).toBe(200)
    expect(await r.json()).toMatchObject({conversation_id:'session',opening_message:'您好！请问几位？',opening_audio:null,guided_opening:true})
    expect(m.create).toHaveBeenCalledOnce(); expect(m.llm).not.toHaveBeenCalled(); expect(m.tts).not.toHaveBeenCalled()
  })
  it('rejects unauthenticated requests without a middleware login check', async()=>{
    m.server.mockResolvedValueOnce({auth:{getUser:async()=>({data:{user:null}})}})
    expect((await POST(req('restaurant'))).status).toBe(401)
    expect(m.create).not.toHaveBeenCalled()
    expect(m.llm).not.toHaveBeenCalled()
  })
  it('retains dynamic opening for other scenarios',async()=>{
    const r=await POST(req('hotel')); expect((await r.json()).opening_message).toBe('欢迎！')
    expect(m.llm).toHaveBeenCalledOnce(); expect(m.tts).toHaveBeenCalledOnce()
  })
  it('does not create sessions for unavailable scenarios',async()=>{
    setup(null); expect((await POST(req('restaurant'))).status).toBe(404); expect(m.create).not.toHaveBeenCalled()
  })
})
