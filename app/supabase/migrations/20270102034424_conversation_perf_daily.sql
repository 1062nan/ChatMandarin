-- Anonymous operational histograms: no learner/session/turn identifiers,
-- text, audio, network metadata or individual rows. Only trusted server writes.
create table if not exists public.conversation_perf_daily (
  day date not null,
  outcome text not null check (outcome in
    ('saved', 'saved_without_audio', 'asr_failed', 'no_speech', 'reply_failed', 'save_failed', 'turn_failed')),
  stage text not null check (stage in
    ('auth_ms','profile_ms','context_ms','quota_scenario_ms','asr_ms','reply_ms','tts_ms','persistence_ms','server_ms')),
  bucket_ms integer not null check (bucket_ms in
    (100,250,500,1000,2000,3000,4000,5000,8000,12000,20000,30000,60000,120000)),
  sample_count bigint not null check (sample_count > 0),
  total_ms bigint not null check (total_ms >= 0),
  max_ms integer not null check (max_ms between 0 and 120000),
  primary key (day, outcome, stage, bucket_ms)
);
alter table public.conversation_perf_daily enable row level security;
revoke all on public.conversation_perf_daily from public, anon, authenticated;
grant select, insert, update on public.conversation_perf_daily to service_role;

-- Atomic increments; no definer privilege or caller-selected date.
create or replace function public.record_conversation_perf(p_outcome text, p_timings jsonb)
returns void language plpgsql security invoker set search_path = '' as $$
declare k text; v jsonb; duration integer; bucket integer;
begin
  if p_outcome is null or p_outcome not in ('saved','saved_without_audio','asr_failed','no_speech','reply_failed','save_failed','turn_failed')
    or jsonb_typeof(p_timings) is distinct from 'object'
    or not (p_timings ? 'server_ms') then
    raise exception 'invalid performance sample';
  end if;
  for k,v in select key,value from jsonb_each(p_timings) loop
    if k not in ('auth_ms','profile_ms','context_ms','quota_scenario_ms','asr_ms','reply_ms','tts_ms','persistence_ms','server_ms')
       or jsonb_typeof(v) <> 'number' or v::text !~ '^[0-9]{1,6}$' then
      raise exception 'invalid performance stage';
    end if;
    duration := v::text::integer;
    if duration > 120000 then raise exception 'invalid performance duration'; end if;
    select min(b) into bucket from unnest(array[100,250,500,1000,2000,3000,4000,5000,8000,12000,20000,30000,60000,120000]) b where b >= duration;
    insert into public.conversation_perf_daily as d (day,outcome,stage,bucket_ms,sample_count,total_ms,max_ms)
    values ((now() at time zone 'UTC')::date,p_outcome,k,bucket,1,duration,duration)
    on conflict (day,outcome,stage,bucket_ms) do update
      set sample_count=d.sample_count+1,total_ms=d.total_ms+excluded.total_ms,max_ms=greatest(d.max_ms,excluded.max_ms);
  end loop;
end $$;
revoke all on function public.record_conversation_perf(text,jsonb) from public, anon, authenticated;
grant execute on function public.record_conversation_perf(text,jsonb) to service_role;
