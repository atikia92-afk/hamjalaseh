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
