// @vitest-environment jsdom
// Simulated media/HTTP; never connected to live learners or providers.
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
const m = vi.hoisted(() => ({ start: vi.fn(), stop: vi.fn(), cancel: vi.fn(), recorder: null as any }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }))
vi.mock('@/components/audio/mic-permission-banner', () => ({ MicPermissionBanner: () => null }))
vi.mock('@/lib/audio/wav-encoder', () => ({
  RECORDING_CONVERSION_RETRY:'retry', AudioRecorder: class {
    recording=false
    onAudioLevel?: (n:number)=>void
    constructor(){ m.recorder=this }
    async start(){ await m.start(); this.recording=true }
    async stop(){ this.recording=false; return m.stop() }
    cancel(){this.recording=false; m.cancel()}
  }
}))
import { ConversationClient } from './conversation-client'
let host: HTMLDivElement, root: Root, f: ReturnType<typeof vi.fn>
const props={scenarioId:'restaurant',scenarioName:'Restaurant',scenarioDescription:'Order',hskLevel:2,correctionMode:'friendly' as const,recommendedHsk:[2],durationMinutes:3}
function button(name:string):HTMLButtonElement {
  const b=[...host.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')===name||b.textContent?.includes(name))
  if(!b) throw Error('Missing button '+name)
  return b
}
async function click(name:string){await act(async()=>{button(name).click()})}
function result(body:unknown,ok=true){return {ok,json:async()=>body}}
beforeEach(async()=>{
  vi.resetAllMocks(); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)
  Element.prototype.scrollIntoView=vi.fn()
  vi.spyOn(HTMLMediaElement.prototype,'pause').mockImplementation(()=>{})
  vi.spyOn(HTMLMediaElement.prototype,'play').mockResolvedValue(undefined)
  m.start.mockResolvedValue(undefined)
  // jsdom Blob is not the Node Blob required by FormData; this test uses browser FormData.
  m.stop.mockResolvedValue({blob:new Blob([new Uint8Array(1500)]),duration:1})
  f=vi.fn(async(url:string)=>{
    if(url==='/api/conversation/start')return result({conversation_id:'c',opening_message:'您好！请问几位？',opening_audio:null})
    if(url==='/api/conversation/turn')return result({user_text:'两位，谢谢。',ai_reply:'请坐。',ai_audio:null})
    if(url==='/api/tts')return result({audio:'mock'})
    if(url==='/api/practice/funnel')return result({})
    throw Error('Unexpected path '+url)
  })
  vi.stubGlobal('fetch',f)
  host=document.createElement('div');document.body.append(host);root=createRoot(host)
  await act(async()=>root.render(createElement(ConversationClient,props)))
})
afterEach(async()=>{await act(async()=>root.unmount());host.remove();vi.restoreAllMocks();vi.unstubAllGlobals()})
describe('first conversation recording',()=>{
  it('provides a grounded example and tap-to-record, allowing delayed microphone permission to resolve',async()=>{
    expect(host.textContent).toContain('Liǎng wèi, xièxie.')
    expect(button('Start recording').disabled).toBe(false)
    let grant!:()=>void
    m.start.mockImplementationOnce(()=>new Promise<void>(r=>{grant=r}))
    await click('Start recording')
    expect(host.textContent).toContain('Waiting for microphone permission')
    // Releasing the original click no longer cancels the asynchronous permission request.
    await act(async()=>{grant()})
    expect(button('Stop and send recording').disabled).toBe(false)
    await act(async()=>{m.recorder.onAudioLevel(.25)})
    await click('Stop and send recording')
    expect(f.mock.calls.filter(c=>c[0]==='/api/conversation/turn')).toHaveLength(1)
    expect(host.textContent).toContain('Your last practice turn is saved')
    expect(host.textContent).toContain('请坐。')
    expect(host.textContent).not.toContain('Your first 30 seconds')
  })
  it('flushes adjacent funnel stages in one keepalive request on page exit',async()=>{
    await click('Start recording')
    await act(async()=>{m.recorder.onAudioLevel(.3)})
    await click('Stop and send recording')
    // Force a flush on navigation; actual practice already completed.
    await act(async()=>window.dispatchEvent(new Event('pagehide')))
    const batches=(f.mock.calls as unknown as Array<[string,RequestInit]>).filter(c=>c[0]==='/api/practice/funnel').map(c=>JSON.parse(String(c[1].body)).stages)
    expect(batches.flat()).toEqual(expect.arrayContaining(['scene_opened','session_ready','mic_requested','mic_ready','audio_prepared','turn_submitted','turn_ready']))
    expect(batches.some(stages=>stages.includes('audio_prepared')&&stages.includes('turn_submitted'))).toBe(true)
    expect(batches.length).toBeLessThan(batches.flat().length)
  })
  it('plays a sample only on demand and does not start a practice turn',async()=>{
    await click('Listen to example')
    expect(f.mock.calls.filter(c=>c[0]==='/api/tts')).toHaveLength(1)
    expect(f.mock.calls.filter(c=>c[0]==='/api/conversation/turn')).toHaveLength(0)
  })
  it('recovers from a denied microphone in English without counting a turn',async()=>{
    m.start.mockRejectedValueOnce(new Error('Microphone permission denied'))
    await click('Start recording')
    expect(host.textContent).toContain('Allow microphone access')
    expect(f.mock.calls.filter(c=>c[0]==='/api/conversation/turn')).toHaveLength(0)
    expect(button('Start recording').disabled).toBe(false)
  })
})
