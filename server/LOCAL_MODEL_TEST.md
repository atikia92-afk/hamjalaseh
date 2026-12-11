# Local minutes benchmark

This is an isolated evaluation of the third Ashvin stage: transcript to draft minutes. It does not change production transcription, speaker assignment, attendees, credentials or deployment configuration.

Start a recent official llama.cpp `llama-server` on loopback, load a verified Qwen3.5-9B Q4_K_M GGUF, and use alias `ashvin-local-qwen9b`. Keep one inference slot, a bounded context and CPU thread count suited to the machine. Disable thinking for the initial report test. Download model files and runtime binaries outside this public checkout, record their revision and SHA-256, and verify them before execution.

Run:

```powershell
node server/benchmark_local_minutes.cjs --input C:\PRIVATE\excerpt.json --output C:\PRIVATE\result.json
```

The input contains `title`, `source`, and `segments` with `speaker`, `start` (seconds) and `text`. Segment evidence in the output refers to the zero-based positions in that input. State explicitly whether the input is a complete meeting, a continuous excerpt or selected passages. Keep real transcripts and generated reports private and outside the repository. The benchmark refuses non-loopback inference and output inside this checkout.

The script requests the same report fields as Ashvin, validates source references and speaker labels, and writes private JSON, raw response and readable Persian HTML. It records elapsed time and the runtime's token statistics. A structurally valid report is not proof of semantic accuracy: review proposed versus agreed decisions, omitted commitments, owners, deadlines and uncertain technical terms against the actual source. Use a synthetic control with known answers as well as real meeting excerpts. Do not present a small excerpt as a benchmark of a whole meeting or of transcription/diarization quality.

CPU inference uses a loopback HTTP request with an explicit 45-minute deadline, so a slow valid response is not aborted by the separate five-minute response-header timeout in Node's default fetch client.

## Compact, grounded comparison

The default `--profile compact-v2` removes repetitive prose, keeps all main topics, and treats needs and options as topics rather than approved decisions. It asks for explicit commitments before assigning an owner, unknown dates as `null`, and a short verbatim quote for each action and agreed decision. The validator checks that each quote occurs in a cited segment and that an assigned owner's supporting quote comes from that speaker. These checks do **not** establish that a quote is a genuine commitment or approval: semantic review is still required. Ambiguous transcription is flagged rather than silently corrected.

Use `--profile baseline-v1` to reproduce the earlier prompt and schema. For a fair comparison, preserve the exact input bytes and recorded SHA-256, model file, CPU threads, context, inference mode, seed, temperature and output-token ceiling. Start a fresh server for the real excerpt so prefix caching does not give the new run an advantage. Keep both raw outputs and metrics, report input processing and generation times separately, and do not claim the same speed for a complete meeting. Shortening output does not guarantee a quality improvement; compare coverage, unsupported actions/owners, fabricated deadlines and agreed-versus-proposed decisions against the transcript.

Run the synthetic evidence-validation checks with:

```powershell
node --test server/test_local_minutes.cjs
```
