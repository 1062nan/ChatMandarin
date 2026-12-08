export type ReplyPlaybackOutcome = 'played' | 'blocked' | 'failed' | 'timeout' | 'interrupted'

// play() resolving is not the sample: count the first playing event only.
export function observeReplyPlayback(
  audio: Pick<HTMLAudioElement, 'play' | 'addEventListener' | 'removeEventListener'>,
  observe: (outcome: ReplyPlaybackOutcome) => void,
  deadlineMs = 10_000,
) {
  let done = false
  const onPlaying = () => finish('played')
  const onError = () => finish('failed')
  function finish(outcome: ReplyPlaybackOutcome) {
    if (done) return
    done = true
    clearTimeout(timeout)
    audio.removeEventListener('playing', onPlaying)
    audio.removeEventListener('error', onError)
    observe(outcome)
  }
  const reject = (error: unknown) => finish(
    typeof error === 'object' && error !== null && 'name' in error && error.name === 'NotAllowedError'
      ? 'blocked' : 'failed',
  )
  const timeout = setTimeout(() => finish('timeout'), deadlineMs)
  audio.addEventListener('playing', onPlaying)
  audio.addEventListener('error', onError)
  try {
    void audio.play().catch(reject)
  } catch (error) {
    reject(error)
  }
  return () => finish('interrupted')
}
