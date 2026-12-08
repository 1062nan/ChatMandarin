#!/usr/bin/env node
// Input: a JSON array of paired fixture captures. See docs/VOICE_LATENCY_PILOT.md.
import { readFileSync } from 'node:fs'

const percentile = (values, q) => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted.length ? sorted[Math.ceil(q * sorted.length) - 1] : null
}
const summary = values => ({ p50: percentile(values, 0.5), p90: percentile(values, 0.9) })
const validMs = n => typeof n === 'number' && Number.isFinite(n) && n >= 0
const recognized = new Set(['played', 'blocked', 'failed', 'timeout', 'interrupted', 'saved_text_replay', 'no_audio', 'request_error', 'quota_denied', 'invalid_recording'])
const expectedGroups = ['chrome:2', 'chrome:7', 'chrome:15', 'safari-ios:2', 'safari-ios:7', 'safari-ios:15']

function comparison(pairs, minPerGroup = 5) {
  if (!Array.isArray(pairs)) throw new Error('expected a JSON array')
  const groupCounts = Object.fromEntries(expectedGroups.map(group => [group, 0]))
  const pairedPlayCounts = { ...groupCounts }
  const baselineOutcomes = {}, candidateOutcomes = {}
  const baseline = [], candidate = [], pairedBaseline = [], idealProjected = []
  const ids = new Set()
  let newMissingAudio = 0
  for (const { fixture, browser, seconds, serial, overlap } of pairs) {
    if (typeof fixture !== 'string' || !fixture || fixture.length > 96) throw new Error('each pair needs a synthetic fixture label')
    const group = `${browser}:${seconds}`
    if (!(group in groupCounts)) throw new Error('unexpected fixture/browser group')
    const key = group + ':' + fixture
    if (ids.has(key)) throw new Error('duplicate fixture pair')
    ids.add(key)
    groupCounts[group]++
    for (const [sample, label, counts] of [[serial, 'serial', baselineOutcomes], [overlap, 'overlap', candidateOutcomes]]) {
      if (!sample || (sample.outcome === 'played' && !validMs(sample.stop_to_playing_ms)) || !recognized.has(sample.outcome))
        throw new Error('invalid or missing outcome/playing duration')
      if (sample.variant !== label && !(sample.variant === 'unknown' && sample.outcome !== 'played'))
        throw new Error('missing or mismatched capture variant')
      if (!['recording', 'upload'].includes(sample.source) || serial.source !== overlap.source)
        throw new Error('manual plays, retries and unlike capture methods cannot be mixed with full attempts')
      counts[sample.outcome] = (counts[sample.outcome] || 0) + 1
    }
    if (serial.outcome === 'played') {
      const { tts_ms: tts, durable_save_ms: commit, journal_ms: journal } = serial.stages ?? {}
      if ([tts, commit, journal].every(validMs)) {
        pairedBaseline.push(serial.stop_to_playing_ms)
        idealProjected.push(Math.max(0, serial.stop_to_playing_ms - Math.min(tts, commit + journal)))
      }
      if (overlap.outcome !== 'played') newMissingAudio++
    }
    if (serial.outcome === 'played' && overlap.outcome === 'played') {
      pairedPlayCounts[group]++
      baseline.push(serial.stop_to_playing_ms)
      candidate.push(overlap.stop_to_playing_ms)
    }
  }
  const s = summary(baseline), o = summary(candidate)
  const gain = (a, b) => a > 0 && b !== null ? Number(((a - b) * 100 / a).toFixed(2)) : null
  const gains = { p50: gain(s.p50, o.p50), p90: gain(s.p90, o.p90) }
  const missingGroups = expectedGroups.filter(group => pairedPlayCounts[group] < minPerGroup)
  const idealBase = summary(pairedBaseline), idealNext = summary(idealProjected)
  const idealGain = { p50: gain(idealBase.p50, idealNext.p50), p90: gain(idealBase.p90, idealNext.p90) }
  return {
    attempts: pairs.length, groupCounts, pairedPlayCounts, inadequatePairedPlayGroups: missingGroups, pairedPlays: candidate.length, newMissingAudio,
    outcomes: { serial: baselineOutcomes, overlap: candidateOutcomes }, firstPlayMs: { serial: s, overlap: o },
    observedGainPercent: gains, idealOverlapGainPercent: idealGain,
    passesLatencyAndPlayback: !missingGroups.length && newMissingAudio === 0 &&
      Object.keys(candidateOutcomes).every(k => k === 'played' || candidateOutcomes[k] <= (baselineOutcomes[k] ?? 0)) &&
      gains.p50 !== null && gains.p50 >= 30 && gains.p90 !== null && gains.p90 >= 30,
  }
}

if (process.argv[2] === '--self-test') {
  const make = () => expectedGroups.flatMap(group => Array.from({ length: 5 }, (_, i) => {
    const [browser, seconds] = group.split(':')
    return {
      browser, seconds: Number(seconds), fixture: `fixture-${i}`,
      serial: { source: 'upload', variant: 'serial', outcome: 'played', stop_to_playing_ms: 6000, stages: { tts_ms: 1400, durable_save_ms: 300, journal_ms: 0 } },
      overlap: { source: 'upload', variant: 'overlap', outcome: 'played', stop_to_playing_ms: 5700 },
    }
  }))
  let a = make()
  let r = comparison(a)
  if (r.idealOverlapGainPercent.p90 !== 5 || r.passesLatencyAndPlayback) throw new Error('incorrect bound')
  for (const pair of a) pair.overlap.stop_to_playing_ms = 4000
  if (!comparison(a).passesLatencyAndPlayback) throw new Error('improvement not recognized')
  a[0].overlap = { ...a[0].overlap, outcome: 'saved_text_replay', stop_to_playing_ms: null }
  if (comparison(a).passesLatencyAndPlayback) throw new Error('failure concealed by latency percentiles')
  if (comparison(make().slice(0, 1)).passesLatencyAndPlayback) throw new Error('missing strata accepted')
  const symmetricFailures = make()
  symmetricFailures[0].overlap.stop_to_playing_ms = 4000
  for (const pair of symmetricFailures.slice(1)) {
    for (const version of ['serial', 'overlap']) {
      pair[version] = { ...pair[version], outcome: 'request_error', stop_to_playing_ms: null }
    }
  }
  const sparse = comparison(symmetricFailures)
  if (sparse.passesLatencyAndPlayback || sparse.pairedPlays !== 1 || sparse.attempts !== 30) {
    throw new Error('symmetric failures hid inadequate playback coverage')
  }
  console.log('Synthetic comparison self-test passed (no real data).')
} else if (process.argv[2]) {
  console.log(JSON.stringify(comparison(JSON.parse(readFileSync(process.argv[2], 'utf8'))), null, 2))
} else {
  console.error('Usage: node scripts/compare-voice-timings.mjs paired-fixtures.json')
  process.exitCode = 1
}
