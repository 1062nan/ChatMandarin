-- Daily pseudonymous diagnostic stage observations, never practice proof.
create table if not exists public.practice_funnel_daily (
  day date not null,
  learner_day_key text not null check (learner_day_key ~ '^[0-9a-f]{64}$'),
  stage text not null check (stage in (
    'quick_entry','scene_opened','session_ready','session_failed',
    'mic_requested','mic_ready','mic_denied','mic_failed','mic_silent',
    'audio_prepared','audio_invalid','turn_submitted','asr_failed',
    'no_speech','reply_failed','save_failed','turn_failed','turn_ready',
    'audio_played','audio_unavailable'
  )),
  primary key (day, learner_day_key, stage)
);
alter table public.practice_funnel_daily enable row level security;
revoke all on public.practice_funnel_daily from public, anon, authenticated;
grant select, insert, update, delete on public.practice_funnel_daily to service_role;
