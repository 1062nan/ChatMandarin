import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AudioRecorder } from './wav-encoder'
import { MicHold } from './mic-hold'
import { validateConversationWav } from './conversation-wav'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
function stream() {
  const track = { stop: vi.fn() }
  return { value: { getTracks: () => [track] }, track }
}
const hardware = {
  permissions: [] as Array<ReturnType<typeof deferred<ReturnType<typeof stream>['value']>>>,
  contexts: [] as AudioContextMock[],
  nodes: [] as NodeMock[],
}
class AudioContextMock {
  state = 'running'
  sampleRate = 16000
  destination = {}
  module = deferred<void>()
  audioWorklet = { addModule: vi.fn(() => this.module.promise) }
  close = vi.fn(async () => {})
  createMediaStreamSource = vi.fn(() => ({ connect: vi.fn(), disconnect: vi.fn() }))
  createGain = vi.fn(() => ({ gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() }))
  constructor() { hardware.contexts.push(this) }
}
class NodeMock {
  port = {
    onmessage: null as null | ((event: { data: { type: string; samples: Float32Array } }) => void),
    close: vi.fn(),
    postMessage: vi.fn(),
  }
  connect = vi.fn()
  disconnect = vi.fn()
  constructor() { hardware.nodes.push(this) }
  speak() { this.port.onmessage?.({ data: { type: 'audio', samples: new Float32Array(8000).fill(.15) } }) }
}
const tick = async () => { for (let step = 0; step < 8; step++) await Promise.resolve() }

function fixture() {
  const hold = new MicHold()
  const recorder = new AudioRecorder()
  const submit = vi.fn()
  async function start(input: number | 'space') {
    const attempt = hold.begin(input)
    if (!attempt) return
    try {
      await recorder.start()
      if (recorder.recording) hold.ready(attempt)
    } catch (error) {
      if (!hold.isActive(attempt)) return
      hold.cancel()
      throw error
    }
  }
  async function release(input: number | 'space') {
    const phase = hold.release(input)
    if (phase === 'starting') recorder.cancel()
    if (phase === 'recording') {
      const value = await recorder.stop()
      if (value) submit(value.blob)
    }
  }
  function cancel() { hold.cancel(); recorder.cancel() }
  return { hold, recorder, submit, start, release, cancel }
}

beforeEach(() => {
  hardware.permissions.length = hardware.contexts.length = hardware.nodes.length = 0
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: () => {
    const request = deferred<ReturnType<typeof stream>['value']>()
    hardware.permissions.push(request)
    return request.promise
  } } })
  vi.stubGlobal('window', { AudioContext: AudioContextMock })
  vi.stubGlobal('AudioWorkletNode', NodeMock)
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('press-and-hold with asynchronously initialized microphone', () => {
  it.each([['mouse', 1], ['touch', 2], ['Space', 'space']] as const)(
    '%s release before browser permission discards late stream without creating a context',
    async (_label, key) => {
      const f = fixture()
      const waiting = f.start(key)
      await f.release(key)
      expect(f.hold.busy).toBe(false)
      const late = stream()
      hardware.permissions[0].resolve(late.value)
      await waiting
      expect(late.track.stop).toHaveBeenCalledOnce()
      expect(hardware.contexts).toHaveLength(0)
      expect(f.recorder.recording).toBe(false)
      expect(f.submit).not.toHaveBeenCalled()
    },
  )

  it.each(['touch cancellation', 'navigation cleanup'])(
    '%s during worklet setup stops stream and late setup cannot attach nodes',
    async () => {
      const f = fixture()
      const waiting = f.start(4)
      const mic = stream()
      hardware.permissions[0].resolve(mic.value)
      await tick()
      expect(hardware.contexts[0].audioWorklet.addModule).toHaveBeenCalledOnce()
      f.cancel()
      expect(mic.track.stop).toHaveBeenCalledOnce()
      expect(hardware.contexts[0].close).toHaveBeenCalledOnce()
      hardware.contexts[0].module.resolve()
      await waiting
      expect(hardware.nodes).toHaveLength(0)
      expect(f.recorder.recording).toBe(false)
      expect(f.submit).not.toHaveBeenCalled()
    },
  )

  it('old worklet rejection cannot interrupt a newer warm hold; its matching release submits WAV once', async () => {
    const f = fixture()
    const old = f.start(6)
    const firstMic = stream()
    hardware.permissions[0].resolve(firstMic.value)
    await tick()
    await f.release(6)
    const next = f.start('space')
    const secondMic = stream()
    hardware.permissions[1].resolve(secondMic.value)
    await tick()
    hardware.contexts[1].module.resolve()
    await next
    hardware.contexts[0].module.reject(new Error('stale worklet'))
    await old
    expect(secondMic.track.stop).not.toHaveBeenCalled()
    expect(f.recorder.recording).toBe(true)
    await f.release(6)
    expect(f.recorder.recording).toBe(true)
    hardware.nodes[0].speak()
    await f.release('space')
    await f.release('space')
    expect(f.submit).toHaveBeenCalledOnce()
    expect(validateConversationWav(await f.submit.mock.calls[0][0].arrayBuffer()).ok).toBe(true)
    expect(secondMic.track.stop).toHaveBeenCalledOnce()
  })

  it('late denial after cancellation is silent, active denial frees the gesture', async () => {
    const f = fixture()
    const old = f.start(3)
    f.cancel()
    hardware.permissions[0].reject(new Error('Permission denied'))
    await expect(old).resolves.toBeUndefined()
    const active = f.start(3)
    hardware.permissions[1].reject(new Error('Permission denied'))
    await expect(active).rejects.toThrow('Microphone permission denied')
    expect(f.hold.busy).toBe(false)
    expect(f.submit).not.toHaveBeenCalled()
  })
})
