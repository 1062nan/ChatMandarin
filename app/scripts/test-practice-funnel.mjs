import { PGlite } from '@electric-sql/pglite'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
const db = new PGlite()
try {
  await db.exec("create role anon; create role authenticated; create role service_role bypassrls; alter default privileges in schema public grant all on tables to anon, authenticated, service_role;")
  await db.exec(await readFile(new URL('../supabase/migrations/20261230064226_practice_funnel_daily.sql', import.meta.url),'utf8'))
  const insert="insert into public.practice_funnel_daily values ('2026-12-30',repeat('a',64),'mic_ready') on conflict do nothing;"
  for (const role of ['anon','authenticated']) {
    await db.exec('set role '+role)
    await assert.rejects(db.exec(insert),/permission denied/)
    await assert.rejects(db.query('select count(*) from public.practice_funnel_daily'),/permission denied/)
    await db.exec('reset role')
  }
  await db.exec('set role service_role')
  await db.exec(insert); await db.exec(insert)
  assert.equal((await db.query('select count(*)::int n from public.practice_funnel_daily')).rows[0].n,1)
  await assert.rejects(db.exec("insert into public.practice_funnel_daily values ('2026-12-30',repeat('a',64),'transcript')"),/check constraint/)
  await db.exec('reset role')
  console.log('Practice funnel RLS and deduplication: PASS')
} finally { await db.close() }
