import { after } from 'next/server'
import { createSupabaseAdmin } from '@/lib/supabase/server'

export const PERF_STAGES = ['auth_ms','profile_ms','context_ms','quota_scenario_ms','asr_ms','reply_ms','tts_ms','persistence_ms','server_ms'] as const
export type PerfStage = typeof PERF_STAGES[number]
export type PerfOutcome = 'saved' | 'saved_without_audio' | 'asr_failed' | 'no_speech' | 'reply_failed' | 'save_failed' | 'turn_failed'

/** Record bounded, server-measured aggregate data, not a per-person trace.
 * The response has already been sent when this callback runs. Missing
 * analytics, timeout, or a missing migration cannot fail the exercise.
 */
export function queueConversationPerf(outcome: PerfOutcome, timing: Partial<Record<PerfStage, number>>) {
  const sample: Partial<Record<PerfStage, number>> = {}
  for (const key of PERF_STAGES) {
    const value = timing[key]
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
      sample[key] = Math.min(120000, Math.round(value))
    }
  }
  if (sample.server_ms === undefined) return
  try {
    after(async () => {
      try {
        const { error } = await createSupabaseAdmin().rpc('record_conversation_perf', {
          p_outcome: outcome, p_timings: sample,
        }).abortSignal(AbortSignal.timeout(2000))
        if (error) console.warn('[conversation-perf] aggregate write unavailable')
      } catch {
        console.warn('[conversation-perf] aggregate write unavailable')
      }
    })
  } catch {
    // A runtime without after() context must never change the tutoring result.
    console.warn('[conversation-perf] post-response telemetry unavailable')
  }
}
