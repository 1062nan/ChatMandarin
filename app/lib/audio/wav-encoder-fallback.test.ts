import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AudioRecorder, RECORDING_CONVERSION_RETRY } from './wav-encoder'
import { validateConversationWav } from './conversation-wav'

const fixture = {
  sampleRate: 48000,
  trackStop: vi.fn(),
  close: vi.fn(async () => {}),
  startRendering: vi.fn(),
  ingest: null as null | ((event: unknown) => void),
}

const disconnect = () => ({ connect: vi.fn(), disconnect: vi.fn() })
class InputContext {
  state = 'running'
  sampleRate = fixture.sampleRate
  audioWorklet = { addModule: vi.fn(async () => {}) }
  destination = {}
  createMediaStreamSource = disconnect
  createGain = () => ({ ...disconnect(), gain: { value: 1 } })
  close = fixture.close
}
class Offline {
  destination = {}
  createBuffer = vi.fn(() => ({ copyToChannel: vi.fn() }))
  createBufferSource = vi.fn(() => ({ connect: vi.fn(), start: vi.fn() }))
  startRendering = fixture.startRendering
}
class Worklet {
  connect = vi.fn()
  disconnect = vi.fn()
  port = {
    set onmessage(next: (event: unknown) => void) { fixture.ingest = next },
    postMessage: vi.fn(),
    close: vi.fn(),
  }
}
function tone(rate: number, seconds = 1, hz = 440) {
  return Float32Array.from({ length: Math.round(rate * seconds) },
    (_, i) => 0.3 * Math.sin(2 * Math.PI * hz * i / rate))
}

async function recorder(rate: number, samples?: Float32Array) {
  fixture.sampleRate = rate
  const series = new AudioRecorder()
  await series.start()
  if (samples) fixture.ingest?.({ data: { type: 'audio', samples } })
  return series
}

beforeEach(() => {
  vi.resetAllMocks()
  fixture.ingest = null
  fixture.close.mockResolvedValue(undefined)
  fixture.startRendering.mockRejectedValue(new Error('forced rendering failure'))
  vi.stubGlobal('window', { AudioContext: InputContext })
  vi.stubGlobal('OfflineAudioContext', Offline)
  vi.stubGlobal('AudioWorkletNode', Worklet)
  vi.stubGlobal('navigator', { mediaDevices: {
    getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: fixture.trackStop }] })),
  } })
  vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('WAV rate conversion after native OfflineAudioContext rejects', () => {
  it.each([16000, 44100, 48000, 8000, 96000])(
    'preserves one second at %i Hz and produces real 16 kHz mono PCM16',
    async rate => {
      const input = await recorder(rate, tone(rate))
      const output = await input.stop()
      expect(output).not.toBeNull()
      const bytes = await output!.blob.arrayBuffer()
      const view = new DataView(bytes)
      expect(validateConversationWav(bytes)).toMatchObject({ ok: true, durationSeconds: 1 })
      expect(output!.duration).toBe(1)
      expect(view.getUint16(22, true)).toBe(1)
      expect(view.getUint32(24, true)).toBe(16000)
      expect(view.getUint16(34, true)).toBe(16)
      expect(view.getUint32(40, true)).toBe(32000)
      let upcrosses = 0
      for (let i = 46; i < bytes.byteLength; i += 2) {
        if (view.getInt16(i - 2, true) <= 0 && view.getInt16(i, true) > 0) upcrosses++
      }
      expect(upcrosses).toBeGreaterThanOrEqual(439)
      expect(upcrosses).toBeLessThanOrEqual(441)
      expect(fixture.startRendering).toHaveBeenCalledTimes(rate === 16000 ? 0 : 1)
      expect(fixture.trackStop).toHaveBeenCalledOnce()
      expect(fixture.close).toHaveBeenCalledOnce()
      expect(await input.stop()).toBeNull()
    },
  )

  it.each([44100, 48000])('suppresses a high-band signal before decimation from %i Hz', async rate => {
    const input = await recorder(rate, tone(rate, 1, 11300))
    const result = await input.stop()
    const bytes = new DataView(await result!.blob.arrayBuffer())
    // Ignore the short edges where the FIR window lacks context.
    let e = 0
    let count = 0
    for (let i = 44 + 400; i < bytes.byteLength - 400; i += 2) {
      const value = bytes.getInt16(i, true) / 32768
      e += value * value
      count++
    }
    expect(Math.sqrt(e / count)).toBeLessThan(0.01)
  })

  it('does not ignore mismatched native buffer length or sample rate', async () => {
    fixture.startRendering.mockResolvedValue({
      sampleRate: 44100,
      getChannelData: () => new Float32Array(44100),
    })
    const input = await recorder(44100, tone(44100, .5))
    const result = await input.stop()
    expect(result?.duration).toBe(.5)
    expect(result?.blob.size).toBe(16044)
  })

  it('accepts valid native output without using the fallback result', async () => {
    fixture.startRendering.mockResolvedValue({
      sampleRate: 16000,
      getChannelData: () => new Float32Array(8000).fill(.5),
    })
    const input = await recorder(48000, tone(48000, .5))
    const result = await input.stop()
    const data = new DataView(await result!.blob.arrayBuffer())
    expect(data.getInt16(44, true)).toBe(16383)
  })

  it('cleans up before asynchronous rendering settles', async () => {
    let reject!: (error: Error) => void
    fixture.startRendering.mockReturnValue(new Promise((_, fail) => { reject = fail }))
    const input = await recorder(48000, tone(48000, .5))
    const pending = input.stop()
    expect(fixture.trackStop).toHaveBeenCalledOnce()
    expect(fixture.close).toHaveBeenCalledOnce()
    reject(new Error('offline setup aborted'))
    const result = await pending
    expect(result?.duration).toBe(.5)
  })

  it.each([0, NaN, 7999, 192001])('fails locally and cleans up at invalid rate %s', async rate => {
    const input = await recorder(rate, new Float32Array(12).fill(.5))
    await expect(input.stop()).rejects.toThrow(RECORDING_CONVERSION_RETRY)
    expect(fixture.startRendering).not.toHaveBeenCalled()
    expect(fixture.trackStop).toHaveBeenCalledOnce()
    expect(fixture.close).toHaveBeenCalledOnce()
  })

  it('rejects nonfinite microphone samples rather than uploading a WAV', async () => {
    const input = await recorder(48000, Float32Array.of(.4, NaN, .2))
    await expect(input.stop()).rejects.toThrow(RECORDING_CONVERSION_RETRY)
    expect(fixture.startRendering).not.toHaveBeenCalled()
    expect(fixture.trackStop).toHaveBeenCalledOnce()
  })

  it('rejects an overlong capture before allocating a merged buffer and can record again', async () => {
    const input = await recorder(48000)
    const tenSeconds = new Float32Array(480000).fill(.1)
    for (let i = 0; i < 31; i++) {
      fixture.ingest?.({ data: { type: 'audio', samples: tenSeconds } })
    }
    await expect(input.stop()).rejects.toThrow(RECORDING_CONVERSION_RETRY)
    expect(fixture.startRendering).not.toHaveBeenCalled()
    expect(fixture.trackStop).toHaveBeenCalledOnce()
    await input.start()
    fixture.ingest?.({ data: { type: 'audio', samples: tone(48000, .5) } })
    const result = await input.stop()
    expect(result?.duration).toBe(.5)
    expect(fixture.trackStop).toHaveBeenCalledTimes(2)
  })

  it('rejects expensive fallback without shortening the requested waveform', async () => {
    const input = await recorder(192000)
    const tenSeconds = new Float32Array(1920000).fill(.1)
    for (let i = 0; i < 5; i++) {
      fixture.ingest?.({ data: { type: 'audio', samples: tenSeconds } })
    }
    await expect(input.stop()).rejects.toThrow(RECORDING_CONVERSION_RETRY)
    expect(fixture.startRendering).toHaveBeenCalledOnce()
    expect(fixture.trackStop).toHaveBeenCalledOnce()
  })

  it('returns only empty diagnostic evidence when no samples were captured', async () => {
    const input = await recorder(48000)
    const result = await input.stop()
    expect(result?.blob.size).toBe(0)
    expect(result?.diagnostics.chunks).toBe(0)
    expect(validateConversationWav(await result!.blob.arrayBuffer()).ok).toBe(false)
    expect(fixture.trackStop).toHaveBeenCalledOnce()
  })
})
