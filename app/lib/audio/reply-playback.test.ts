import { afterEach, describe, expect, it, vi } from 'vitest'
import { observeReplyPlayback } from './reply-playback'

class Aud extends EventTarget {
  play = vi.fn(() => Promise.resolve())
}

afterEach(() => vi.useRealTimers())

describe('actual first audio event tracking', () => {
  it('does not treat play() resolution as audio and counts only first playing', async () => {
    const audio = new Aud()
    const end = vi.fn()
    observeReplyPlayback(audio, end)
    await Promise.resolve()
    expect(end).not.toHaveBeenCalled()
    audio.dispatchEvent(new Event('playing'))
    audio.dispatchEvent(new Event('playing'))
    expect(end).toHaveBeenCalledExactlyOnceWith('played')
  })
  it('distinguishes autoplay blocking, media error, timeout and interruption', async () => {
    vi.useFakeTimers()
    const a = new Aud(), b = new Aud(), c = new Aud(), d = new Aud()
    const denied = vi.fn(), failure = vi.fn(), timeout = vi.fn(), interrupted = vi.fn()
    a.play.mockRejectedValueOnce(new DOMException('autoplay blocked', 'NotAllowedError'))
    observeReplyPlayback(a, denied)
    observeReplyPlayback(b, failure)
    observeReplyPlayback(c, timeout, 500)
    const cancel = observeReplyPlayback(d, interrupted)
    b.dispatchEvent(new Event('error'))
    cancel()
    d.dispatchEvent(new Event('playing'))
    await vi.advanceTimersByTimeAsync(500)
    expect(denied).toHaveBeenCalledExactlyOnceWith('blocked')
    expect(failure).toHaveBeenCalledExactlyOnceWith('failed')
    expect(timeout).toHaveBeenCalledExactlyOnceWith('timeout')
    expect(interrupted).toHaveBeenCalledExactlyOnceWith('interrupted')
  })
})
