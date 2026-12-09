# Private minutes processing

`GET /jobs/{id}/minutes` retrieves a cached report or returns HTTP 202 while generation is queued or running. `POST` idempotently queues generation (or retries a failed task). Both require the existing owner credential or processing cookie. Reports expire with their source transcription; the browser saves retrieved drafts with the meeting.

New uploads opt into the automatic workflow only with `X-Ashvin-Auto-Minutes: 1`, after the user agrees to audio transcription and text analysis. The microphone consent form offers this workflow by default, with a local-only option. Stopping a recording saves the audio locally before uploading it. The attendee and speaker introduction UI is unchanged.

The server worker continues polling transcription and generating minutes independently of the browser. SQLite keeps queue state across restarts. Missing text-provider configuration leaves work blocked without fabricating a report; after configuration, blocked jobs resume while their source transcript remains within its 24-hour retention. Old uploads without text-analysis consent are never automatically sent to the text model. Failed provider calls need an explicit retry.

Install `minutes_service.py` beside `speech_service.py`. To configure automatic generation, run `sudo python3 /opt/ashvin/configure_minutes.py` interactively on the server. Enter the OpenAI key at the hidden prompt; never put it in chat, shell arguments, the frontend or Git. A tiny synthetic API request verifies account access and billing before the key replaces the previous configuration. Configuration stays in `/var/lib/ashvin/text-provider.json`, mode 0600. No restart is needed. This is separate from the Speechmatics transcription key.

Generation sends only the transcript, anonymous speaker labels and timestamps to OpenAI. The fixed endpoint uses `gpt-4.1-mini` with a strict JSON schema. Every topic, decision, action and open question must reference valid source segments. Names and dates remain unconfirmed until a person supplies them. A report is a draft for review; a discussion or suggestion is not automatically an approved decision.

Speaker naming applies only within the same uploaded recording. It does not perform biometric identification between meetings. Existing notes are preserved, repeated imports do not duplicate transcript or actions, and closed meetings require reopening before edits.

Validation: `python3 -m unittest -v test_speech_service test_minutes test_workflow` in `server/`; `node server/test_frontend.cjs`, `node server/test_minutes_frontend.cjs` and `node server/test_auto_frontend.cjs` from the repository root. Production recordings and transcripts must never be included as fixtures in this public repository.
