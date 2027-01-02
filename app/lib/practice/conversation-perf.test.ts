import { beforeEach, describe, expect, it, vi } from 'vitest'
const m = vi.hoisted(() => ({after:vi.fn(), rpc:vi.fn(), abort:vi.fn()}))
vi.mock('next/server', () => ({ after: m.after }))
vi.mock('@/lib/supabase/server', () => ({createSupabaseAdmin:()=>({rpc:m.rpc})}))
import {queueConversationPerf} from './conversation-perf'
beforeEach(()=>{
  vi.resetAllMocks()
  m.rpc.mockReturnValue({abortSignal:m.abort})
  m.abort.mockResolvedValue({error:null})
})
describe('anonymous post-response performance stats',()=>{
  it('defers a bounded allowlisted sample until after the response',async()=>{
    queueConversationPerf('saved',{server_ms:4321.4,auth_ms:180.2,asr_ms:Infinity,reply_ms:999999,tts_ms:-1, user_id:'private'} as any)
    expect(m.after).toHaveBeenCalledTimes(1)
    expect(m.rpc).not.toHaveBeenCalled()
    await m.after.mock.calls[0][0]()
    expect(m.rpc).toHaveBeenCalledWith('record_conversation_perf',{p_outcome:'saved',p_timings:{server_ms:4321,auth_ms:180,reply_ms:120000}})
    expect(m.abort).toHaveBeenCalledWith(expect.any(AbortSignal))
  })
  it('ignores a missing server timing and handles a failed write without throwing',async()=>{
    queueConversationPerf('saved',{reply_ms:123})
    expect(m.after).not.toHaveBeenCalled()
    m.abort.mockRejectedValueOnce(new Error('unavailable'))
    queueConversationPerf('save_failed',{server_ms:123,persistence_ms:25})
    await expect(m.after.mock.calls[0][0]()).resolves.toBeUndefined()
  })
  it('never changes the exercise if post-response callbacks are unavailable',()=>{
    m.after.mockImplementationOnce(()=>{throw new Error('no request context')})
    expect(()=>queueConversationPerf('saved',{server_ms:123})).not.toThrow()
    expect(m.rpc).not.toHaveBeenCalled()
  })
})
