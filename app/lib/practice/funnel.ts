// Operational event counters only. These are not evidence of actual practice;
// saved, verified turns and completed lessons remain the source of truth.
export const FUNNEL_STAGES = [
  'quick_entry', 'scene_opened', 'session_ready', 'session_failed',
  'mic_requested', 'mic_ready', 'mic_denied', 'mic_failed', 'mic_silent',
  'audio_prepared', 'audio_invalid', 'turn_submitted', 'asr_failed',
  'no_speech', 'reply_failed', 'save_failed', 'turn_failed', 'turn_ready',
  'audio_played', 'audio_unavailable'
] as const
export type FunnelStage = typeof FUNNEL_STAGES[number]
export function isFunnelStage(value: unknown): value is FunnelStage {
  return typeof value === 'string' && (FUNNEL_STAGES as readonly string[]).includes(value)
}
