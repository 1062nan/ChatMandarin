import { PGlite } from '@electric-sql/pglite'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
const db = new PGlite()
const query = (sql) => db.query(sql)
const sample = "select public.record_conversation_perf('saved','{\"server_ms\":4420,\"auth_ms\":240,\"reply_ms\":1990}'::jsonb)"
try {
  await db.exec("create role anon; create role authenticated; create role service_role bypassrls; alter default privileges in schema public grant all on tables to anon, authenticated, service_role;")
  const migration = await readFile(new URL('../supabase/migrations/20270102033823_conversation_perf_daily.sql', import.meta.url),'utf8')
  await db.exec(migration)
  await db.exec(migration) // repeat safe
  for (const role of ['anon','authenticated']) {
    await db.exec('set role '+role)
    await assert.rejects(query('select * from public.conversation_perf_daily'),/permission denied/)
    await assert.rejects(query(sample),/permission denied/)
    await db.exec('reset role')
  }
  await db.exec('set role service_role')
  await query(sample); await query(sample)
  await query("select record_conversation_perf('saved','{\"server_ms\":4800,\"auth_ms\":200,\"reply_ms\":1000}')")
  await query("select record_conversation_perf('asr_failed','{\"server_ms\":20000,\"asr_ms\":18000}')")
  const rows = (await query("select outcome,stage,bucket_ms,sample_count::integer,total_ms::integer,max_ms from conversation_perf_daily order by outcome,stage,bucket_ms")).rows
  assert.equal(rows.length,6)
  assert.deepEqual(rows.find(r=>r.outcome==='saved'&&r.stage==='server_ms'),{outcome:'saved',stage:'server_ms',bucket_ms:5000,sample_count:3,total_ms:13640,max_ms:4800})
  assert.equal(rows.some(r=>r.outcome==='asr_failed'&&r.stage==='reply_ms'),false)
  for(const bad of [
    "select record_conversation_perf('saved','{\"server_ms\":1,\"user_id\":1}')",
    "select record_conversation_perf('saved','{\"server_ms\":-1}')",
    "select record_conversation_perf('saved','{\"server_ms\":120001}')",
    "select record_conversation_perf('saved','{\"server_ms\":1.5}')",
    "select record_conversation_perf('saved','{\"server_ms\":\"1\"}')",
    "select record_conversation_perf('saved','{\"reply_ms\":1}')",
    "select record_conversation_perf('unknown','{\"server_ms\":1}')",
    "select record_conversation_perf(null,'{\"server_ms\":1}')",
    "select record_conversation_perf('saved',null)",
  ]) await assert.rejects(query(bad),/invalid performance/)
  assert.equal((await query('select sum(sample_count)::int n from conversation_perf_daily')).rows[0].n,11)
  await db.exec('reset role')
  console.log('Conversation perf: role isolation, atomic buckets, bounded input, duplicate migration and absent-stage semantics PASS')
} finally { await db.close() }
