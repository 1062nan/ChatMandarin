/**
 * WAV 编码 + AudioWorklet 录音器
 *
 * 唯一实现：AudioWorkletNode（替代废弃的 ScriptProcessorNode）
 * Worklet processor 文件：/public/audio-recorder-worklet.js
 */

/**
 * 将 Float32Array PCM 数据编码为 WAV Blob
 */
export function encodeWAV(samples: Float32Array, sampleRate: number = 16000): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2)
  const view = new DataView(buffer)

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i))
    }
  }

  writeString(0, 'RIFF')
  view.setUint32(4, 36 + samples.length * 2, true)
  writeString(8, 'WAVE')

  writeString(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)

  writeString(36, 'data')
  view.setUint32(40, samples.length * 2, true)

  let offset = 44
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]))
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true)
    offset += 2
  }

  return new Blob([buffer], { type: 'audio/wav' })
}

/**
 * 用 OfflineAudioContext 把任意采样率的 Float32 重采样到目标采样率
 */
const TARGET_RATE = 16000
const MAX_CAPTURE_SECONDS = 300

export const RECORDING_CONVERSION_RETRY =
  'Could not prepare this recording. Please record again or use WAV upload if available.'

function captureLength(inputLength: number, rate: number): number {
  if (!Number.isInteger(rate) || rate < 8000 || rate > 192000 ||
      !Number.isSafeInteger(inputLength) || inputLength < 1 ||
      inputLength > rate * MAX_CAPTURE_SECONDS) {
    throw new Error(RECORDING_CONVERSION_RETRY)
  }
  return Math.max(1, Math.round(inputLength * TARGET_RATE / rate))
}

function assertFiniteSamples(samples: Float32Array) {
  for (let i = 0; i < samples.length; i++) {
    if (!Number.isFinite(samples[i])) throw new Error(RECORDING_CONVERSION_RETRY)
  }
}

const PHASE_COUNT = 256
const FALLBACK_TAP_BUDGET = 110_000_000
const MAIN_THREAD_BUDGET_MS = 8

function interpolationKernel(ratio: number) {
  // The windowed sinc cuts off at 7.2 kHz after downsampling to 16 kHz.
  const radius = Math.ceil(9 * ratio)
  const cutoff = 0.9 / ratio
  const kernels = []
  for (let phase = 0; phase < PHASE_COUNT; phase++) {
    const fractional = phase / PHASE_COUNT
    const weights = new Float64Array(2 * radius + 1)
    for (let shift = -radius; shift <= radius; shift++) {
      const distance = shift - fractional
      if (Math.abs(distance) >= radius) continue
      const z = Math.PI * cutoff * distance
      const sinc = z === 0 ? 1 : Math.sin(z) / z
      const window = (1 + Math.cos(Math.PI * distance / radius)) * 0.5
      weights[shift + radius] = cutoff * sinc * window
    }
    kernels.push(weights)
  }
  return { kernels, radius }
}

/** Bounded local fallback with a fixed polyphase low-pass for downsampling. */
async function convertLocally(samples: Float32Array, rate: number, length: number) {
  const ratio = rate / TARGET_RATE
  const tapCount = ratio > 1 ? 2 * Math.ceil(9 * ratio) + 1 : 2
  // Keep native conversion's full length support; reject an impractical fallback.
  if (length * tapCount > FALLBACK_TAP_BUDGET) {
    throw new Error(RECORDING_CONVERSION_RETRY)
  }
  const output = new Float32Array(length)
  if (ratio <= 1) {
    for (let i = 0; i < length; i++) {
      const point = Math.min(samples.length - 1, i * ratio)
      const a = Math.floor(point)
      const b = Math.min(a + 1, samples.length - 1)
      output[i] = samples[a] + (samples[b] - samples[a]) * (point - a)
    }
  } else {
    const { kernels, radius } = interpolationKernel(ratio)
    let sliceStart = performance.now()
    for (let i = 0; i < length; i++) {
      if (i > 0 && (i & 1023) === 0 &&
          performance.now() - sliceStart >= MAIN_THREAD_BUDGET_MS) {
        await new Promise<void>(resolve => setTimeout(resolve, 0))
        sliceStart = performance.now()
      }
      const point = i * ratio
      const center = Math.floor(point)
      const phase = Math.floor((point - center) * PHASE_COUNT)
      const weights = kernels[phase]
      const begin = Math.max(-radius, -center)
      const end = Math.min(radius, samples.length - 1 - center)
      let value = 0
      let weightSum = 0
      for (let j = begin; j <= end; j++) {
        const weight = weights[j + radius]
        value += samples[center + j] * weight
        weightSum += weight
      }
      output[i] = value / weightSum
    }
  }
  assertFiniteSamples(output)
  return output
}

async function resample(samples: Float32Array, fromRate: number): Promise<Float32Array> {
  const length = captureLength(samples.length, fromRate)
  assertFiniteSamples(samples)
  if (fromRate === TARGET_RATE) return samples

  try {
    const offline = new OfflineAudioContext(1, length, TARGET_RATE)
    const buffer = offline.createBuffer(1, samples.length, fromRate)
    buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0)
    const src = offline.createBufferSource()
    src.buffer = buffer
    src.connect(offline.destination)
    src.start(0)
    const rendered = await offline.startRendering()
    const converted = rendered.getChannelData(0)
    if (rendered.sampleRate !== TARGET_RATE || converted.length !== length) {
      throw new Error('Unexpected render shape')
    }
    assertFiniteSamples(converted)
    return converted
  } catch {
    // Browser resampling can fail: convert from the real capture rate, not its header.
    return convertLocally(samples, fromRate, length)
  }
}

export interface RecorderDiagnostics {
  chunks: number
  durationMs: number
  contextSampleRate: number
  contextState: string
  blobSize: number
}

/**
 * 浏览器麦克风录音器（AudioWorklet）
 */
export class AudioRecorder {
  private audioContext: AudioContext | null = null
  private mediaStream: MediaStream | null = null
  private source: MediaStreamAudioSourceNode | null = null
  private workletNode: AudioWorkletNode | null = null
  private silentGain: GainNode | null = null
  private chunks: Float32Array[] = []
  private isRecording = false
  private generation = 0
  private starting = false
  private recordStartTs = 0
  private readonly targetSampleRate = TARGET_RATE

  onAudioLevel?: (level: number) => void

  /**
   * 预加载 worklet 模块（页面空闲时调用，避免首次录音卡顿）
   * 注意：每个 AudioContext 必须独立 addModule，浏览器内部会去重，所以这里只是 warm-up
   */
  static async preload(): Promise<boolean> {
    try {
      const Ctx = (window.AudioContext || (window as any).webkitAudioContext) as typeof AudioContext
      const ctx = new Ctx()
      await ctx.audioWorklet.addModule('/audio-recorder-worklet.js')
      console.log('[AudioRecorder] preload OK')
      ctx.close()
      return true
    } catch (e) {
      console.error('[AudioRecorder] preload FAILED:', e)
      return false
    }
  }

  async start(): Promise<void> {
    if (this.isRecording || this.starting) return

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      throw new Error('Browser does not support microphone access')
    }

    const generation = ++this.generation
    this.starting = true
    try {
      await this.startOwned(generation)
    } catch (error) {
      if (this.generation !== generation) return
      this.cleanup()
      throw error
    } finally {
      if (this.generation === generation) this.starting = false
    }
  }

  private async startOwned(generation: number): Promise<void> {
    let stream: MediaStream

    // 1. getUserMedia —— 显式指定 channelCount:1，部分设备/浏览器
    //    在多通道默认配置下会返回静音 stream
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          sampleRate: 48000,  // 让浏览器用默认采样率，避免它降采样到 16k 时出问题
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      })
    } catch (err) {
      if (this.generation !== generation) return
      const msg = (err as Error)?.message || ''
      console.error('[AudioRecorder] getUserMedia failed:', err)
      if (msg.includes('denied') || msg.includes('NotAllowed') || msg.includes('Permission')) {
        throw new Error('Microphone permission denied')
      }
      if (msg.includes('NotFound') || msg.includes('DevicesNotFoundError')) {
        throw new Error('No microphone device found')
      }
      throw new Error(`getUserMedia failed: ${msg}`)
    }

    if (this.generation !== generation) {
      stream.getTracks().forEach(track => track.stop())
      return
    }
    this.mediaStream = stream

    console.log(
      '[AudioRecorder] getUserMedia OK, tracks:',
      this.mediaStream.getTracks().map((t) => ({
        kind: t.kind,
        label: t.label,
        enabled: t.enabled,
        muted: t.muted,
        state: t.readyState,
      }))
    )

    // 2. AudioContext
    const Ctx = (window.AudioContext || (window as any).webkitAudioContext) as typeof AudioContext
    const context = new Ctx()
    this.audioContext = context
    console.log(
      '[AudioRecorder] AudioContext state:',
      context.state,
      'sampleRate:',
      context.sampleRate
    )

    if (context.state === 'suspended') {
      try {
        await context.resume()
        console.log('[AudioRecorder] resumed, state:', context.state)
      } catch (e) {
        if (this.generation !== generation) return
        console.warn('[AudioRecorder] resume failed:', e)
      }
    }

    if (this.generation !== generation) return

    // 3. AudioWorklet 模块（每个 AudioContext 必须独立 addModule）
    try {
      await context.audioWorklet.addModule('/audio-recorder-worklet.js')
      console.log('[AudioRecorder] audioWorklet module loaded')
    } catch (e) {
      if (this.generation !== generation) return
      console.error('[AudioRecorder] audioWorklet addModule FAILED:', e)
      this.cleanup()
      throw new Error(
        `AudioWorklet load failed (url=/audio-recorder-worklet.js): ${(e as Error).message}`
      )
    }

    if (this.generation !== generation) return

    // 4. 连接
    try {
      this.source = context.createMediaStreamSource(stream)
      this.workletNode = new AudioWorkletNode(context, 'audio-recorder-processor', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: 1,
      })

      let processCount = 0
      this.workletNode.port.onmessage = (e: MessageEvent) => {
        if (this.generation !== generation || !this.isRecording) return
        const msg = e.data
        if (msg?.type !== 'audio' || !(msg.samples instanceof Float32Array)) return

        processCount++
        const input = msg.samples

        if (processCount <= 3) {
          let max = 0
          let sum = 0
          for (let i = 0; i < input.length; i++) {
            const v = Math.abs(input[i])
            if (v > max) max = v
            sum += input[i] * input[i]
          }
          console.log(
            `[AudioRecorder] audio #${processCount}: len=${input.length} max=${max.toFixed(4)} rms=${Math.sqrt(sum / input.length).toFixed(4)}`
          )
        }

        this.chunks.push(input)

        if (this.onAudioLevel) {
          let sum = 0
          for (let i = 0; i < input.length; i++) sum += input[i] * input[i]
          const rms = Math.sqrt(sum / input.length)
          this.onAudioLevel(Math.min(1, rms * 5))
        }
      }

      this.workletNode.port.postMessage({ type: 'start' })

      // source → worklet → silentGain(0) → destination
      // silentGain=0 防啸叫但保持 worklet 处于活跃处理链
      this.source.connect(this.workletNode)
      this.silentGain = context.createGain()
      this.silentGain.gain.value = 0
      this.workletNode.connect(this.silentGain)
      this.silentGain.connect(context.destination)

      this.isRecording = true
      this.chunks = []
      this.recordStartTs = Date.now()
      console.log('[AudioRecorder] recording started')
    } catch (e) {
      console.error('[AudioRecorder] setup failed:', e)
      this.cleanup()
      throw new Error(`AudioWorklet setup failed: ${(e as Error).message}`)
    }
  }

  async stop(): Promise<{ blob: Blob; duration: number; diagnostics: RecorderDiagnostics } | null> {
    if (!this.isRecording) {
      this.cancel()
      return null
    }

    this.isRecording = false
    const generation = this.generation

    if (this.workletNode) {
      try { this.workletNode.port.postMessage({ type: 'stop' }) } catch {}
    }

    const contextSampleRate = this.audioContext?.sampleRate ?? 0
    const contextState = this.audioContext?.state || 'unknown'
    const chunksCount = this.chunks.length
    const durationMs = Date.now() - this.recordStartTs

    if (this.chunks.length === 0) {
      this.cleanup()
      return {
        blob: new Blob([], { type: 'audio/wav' }),
        duration: 0,
        diagnostics: {
          chunks: 0,
          durationMs,
          contextSampleRate,
          contextState,
          blobSize: 0,
        },
      }
    }

    // Release microphone, source, and worklet before awaiting the conversion.
    const chunks = this.chunks
    this.chunks = []
    this.cleanup()
    const totalLength = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
    captureLength(totalLength, contextSampleRate)
    const merged = new Float32Array(totalLength)
    let offset = 0
    for (const chunk of chunks) {
      merged.set(chunk, offset)
      offset += chunk.length
    }
    const finalSamples = await resample(merged, contextSampleRate)

    if (this.generation !== generation) return null
    const blob = encodeWAV(finalSamples, this.targetSampleRate)
    const duration = finalSamples.length / this.targetSampleRate

    const diagnostics: RecorderDiagnostics = {
      chunks: chunksCount,
      durationMs,
      contextSampleRate,
      contextState,
      blobSize: blob.size,
    }

    return { blob, duration, diagnostics }
  }

  cancel(): void {
    this.generation++
    this.starting = false
    this.isRecording = false
    this.chunks = []
    this.cleanup()
  }

  get recording(): boolean {
    return this.isRecording
  }

  private cleanup(): void {
    if (this.workletNode) {
      try { this.workletNode.disconnect() } catch {}
      try { this.workletNode.port.close() } catch {}
      this.workletNode = null
    }
    if (this.silentGain) {
      try { this.silentGain.disconnect() } catch {}
      this.silentGain = null
    }
    if (this.source) {
      try { this.source.disconnect() } catch {}
      this.source = null
    }
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((t) => t.stop())
      this.mediaStream = null
    }
    if (this.audioContext) {
      try { void this.audioContext.close().catch(() => {}) } catch {}
      this.audioContext = null
    }
  }
}
