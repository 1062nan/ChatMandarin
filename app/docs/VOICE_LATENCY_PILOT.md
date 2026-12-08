# Voice latency pilot

No provider, model, prompt, voice ID, allowance or payment change. No DB migration.
With `CONVERSATION_OVERLAP_TTS_SAVE` unset the existing serial path remains.
Enable only on a test deployment with an approved test account. In that mode
the optional TTS task runs alongside durable save and optional journal work.
No success or audio is returned before save. A lost-response replay remains
saved text/feedback without regenerated audio or a new quota charge. TTS failure
leaves text/feedback; journal failure leaves the saved turn and its warning.
The legacy pre-save latency field is missing during the overlap variant rather
than falsely reporting a comparable measurement. Never enable that mode for
everyone based only on the mock suite.

Visit the voice conversation page with `?voiceTiming=1`. The opted-in local
browser console emits `[voice-timing-v2]` JSON with only numeric durations and
enumerated outcomes. There is no analytics request and nothing containing
audio/words, account, turn ID or conversation ID in this timing event. For
recording, the clock starts at the accepted stop handler and ends on the first
automatic `playing` event (a browser proxy for audible playback). Upload, retry
and manual events use separate labels. Compare recording with recording, not
with upload. Track playback-blocked, missing audio, failed requests, and saved
replays separately rather than dropping them from the acceptance criteria.

Use the same clean/noisy 2/7/15-second Mandarin fixtures in serial and overlap,
counterbalancing order and cold/warm requests in desktop Chrome and iPhone Safari.
For each browser/length require at least five pairs with successful automatic
playback in both variants. Keep deliberate fault fixtures as separate QA; do
not exclude unexpected failures from matched performance trials. Save only the timed fixture
label, browser, seconds and two sanitized console objects per row, e.g.
`{ "fixture": "restaurant-01", "browser": "chrome", "seconds": 7, "serial": {...}, "overlap": {...} }`.
Valid browser labels are `chrome` and `safari-ios`. Run
`node scripts/compare-voice-timings.mjs paired-fixtures.json`.
The gate requires 30% improvement in both p50 and p90 and no regression in
playback outcomes. Clean/noisy capture mix, uptime and network conditions must
match. Also listen to the effective Chinese voices and check recognition,
reply/correction accuracy, quota and one-save behavior for network loss;
the script does not score language quality. Soundness of speech cannot be
established by a generated test waveform or a passing fixture mock.

Use the per-turn optimistic bound (overlap can save at most the smaller of
TTS and durable save plus optional journal) before expecting large gains.
If measurements show that overlap cannot deliver the target, benchmark the
dominant provider stage before implementing a streaming change. Roll back by
unsetting the pilot flag and rebuilding the same application.
