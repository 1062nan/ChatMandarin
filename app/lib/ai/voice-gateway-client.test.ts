import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { callVoiceGateway } from './voice-gateway-client'
beforeEach(() => {
  vi.stubEnv('VOICE_GATEWAY_SECRET','fixture-secret')
  vi.stubEnv('VOLCENGINE_ROUTE','cloudflare')
  vi.stubEnv('CLOUDFLARE_VOICE_GATEWAY_URL','https://primary.example')
  vi.stubEnv('TOKYO_VOICE_GATEWAY_URL','https://backup.example')
})
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();vi.restoreAllMocks()})
describe('bounded conversation voice fallback',()=>{
  it('uses the remaining total budget for fallback and never changes provider',async()=>{
    const fetcher=vi.fn().mockRejectedValueOnce(new Error('primary unavailable')).mockResolvedValueOnce(Response.json({text:'你好'}))
    vi.stubGlobal('fetch',fetcher)
    const timer=vi.spyOn(AbortSignal,'timeout')
    expect(await callVoiceGateway('/v1/asr',new Uint8Array([1,2]),'audio/wav',9_000)).toEqual({text:'你好'})
    expect(fetcher.mock.calls.map(x=>x[0])).toEqual(['https://primary.example/v1/asr','https://backup.example/v1/asr'])
    expect(timer.mock.calls[0][0]).toBeLessThanOrEqual(6_000)
    expect(timer.mock.calls[1][0]).toBeLessThanOrEqual(9_000)
    for(const call of fetcher.mock.calls) expect(call[1].headers['x-voice-signature']).toMatch(/^[0-9a-f]{64}$/)
  })
  it('does not start the secondary gateway when total time is exhausted',async()=>{
    let now=100000
    vi.spyOn(Date,'now').mockImplementation(()=>now)
    const f=vi.fn(async()=>{now+=9001;throw new Error('timed out')})
    vi.stubGlobal('fetch',f)
    await expect(callVoiceGateway('/v1/asr',new Uint8Array([1]),'audio/wav',9000)).rejects.toThrow('timed out')
    expect(f).toHaveBeenCalledTimes(1)
  })
})
