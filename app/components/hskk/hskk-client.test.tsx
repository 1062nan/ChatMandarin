// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { HSKKClient } from './hskk-client'
import { HSKK_CONTENT } from '@/lib/hskk/content'

// These are UI state tests, not microphone, speech-service or scoring tests.
vi.mock('@/lib/audio/wav-encoder', () => ({
  AudioRecorder: class {
    onAudioLevel = () => {}
    async start() {}
    async stop() { return { blob: new Blob([new Uint8Array(1200)]), duration: 1 } }
    cancel() {}
  },
  RECORDING_CONVERSION_RETRY: 'retry',
}))

let host: HTMLDivElement
let root: Root
let play: MockInstance<() => Promise<void>>
let fetchMock: ReturnType<typeof vi.fn>

function button(text: string) {
  const match = Array.from(host.querySelectorAll('button')).find(el =>
    el.textContent?.includes(text) || el.getAttribute('aria-label') === text)
  if (!match) throw new Error(`Button not found: ${text}`)
  return match
}
async function click(text: string) { await act(async () => { button(text).click() }) }
function answerEnabled(expected: boolean) {
  expect(button('Start recording').disabled).toBe(!expected)
  expect((host.querySelector('#hskk-qa-upload') as HTMLInputElement).disabled).toBe(!expected)
}
async function beginQuestion() {
  // Also exercise the previously clickable card when running against baseline.
  const entry = [...host.querySelectorAll('button, h3')].find(el => el.textContent?.includes('Beginner'))
  if (!entry) throw new Error('Beginner entry not found')
  await act(async () => { (entry as HTMLElement).click() })
  await click('Ready now')
  await click('Start recording')
  await click('Stop recording')
  await click('Start Q&A')
  expect(fetchMock).toHaveBeenCalledTimes(1)
  await act(async () => { await vi.advanceTimersByTimeAsync(300) })
}
async function mediaEvent(name: string) {
  await act(async () => { host.querySelector('audio')!.dispatchEvent(new Event(name)) })
}

beforeEach(async () => {
  vi.useFakeTimers()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  fetchMock = vi.fn().mockImplementation(async (url: string) => {
    if (url !== '/api/tts') throw new Error(`Unexpected request ${url}`)
    return { ok: true, json: async () => ({ audio: 'mock' }) }
  })
  vi.stubGlobal('fetch', fetchMock)
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => { root.render(createElement(HSKKClient, { tests: HSKK_CONTENT })) })
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('supplementary speaking practice entry and playback', () => {
  it('exposes all three difficulty cards as focusable native buttons', async () => {
    for (const name of ['Beginner', 'Intermediate', 'Advanced']) {
      const entry = button(name)
      entry.focus()
      expect(document.activeElement).toBe(entry)
      expect(entry.type).toBe('button')
    }
    await click('Beginner')
    expect(host.textContent).toContain('Section 1: Read Aloud')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('allows an answer only after normal prompt playback ends', async () => {
    await beginQuestion()
    answerEnabled(false)
    expect(play).toHaveBeenCalledTimes(1)
    await mediaEvent('ended')
    answerEnabled(true)
  })

  it('preserves a successful manual replay after autoplay is blocked', async () => {
    play.mockRejectedValueOnce(new Error('autoplay blocked'))
    await beginQuestion()
    answerEnabled(false)
    await click('Replay question')
    expect(play).toHaveBeenCalledTimes(2)
    answerEnabled(false)
    await mediaEvent('ended')
    answerEnabled(true)
    expect(host.textContent).not.toContain('Audio unavailable')
  })

  it('allows reading and answering when both playback attempts reject', async () => {
    play.mockRejectedValue(new Error('unsupported media'))
    await beginQuestion()
    answerEnabled(false)
    await click('Replay question')
    expect(host.textContent).toContain('Audio unavailable. Please read the question above.')
    answerEnabled(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('handles a real media error and does not inherit it on the next question', async () => {
    await beginQuestion()
    await mediaEvent('error')
    answerEnabled(true)
    await click('Start recording')
    await click('Stop recording')
    expect(host.textContent).toContain('Q&A 2/')
    expect(host.textContent).not.toContain('Audio unavailable')
    answerEnabled(false)
    await act(async () => { await vi.advanceTimersByTimeAsync(300) })
    await mediaEvent('ended')
    answerEnabled(true)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('does not let a rejected pending play overwrite a media error', async () => {
    let rejectPlay!: (error: Error) => void
    play.mockImplementationOnce(() => new Promise<void>((_, reject) => { rejectPlay = reject }))
    await beginQuestion()
    await mediaEvent('error')
    await act(async () => rejectPlay(new Error('aborted')))
    answerEnabled(true)
    expect(host.textContent).toContain('Audio unavailable')
  })
})
