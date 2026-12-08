# Private minutes processing

`GET /jobs/{id}/minutes` retrieves a cached report. `POST` generates one when the private text provider is configured. Both require the existing owner credential or processing cookie. Reports expire with their source transcription; the browser saves retrieved drafts with the meeting.

Install `minutes_service.py` beside `speech_service.py`. To configure future automatic generation, run `sudo python3 /opt/ashvin/configure_minutes.py` interactively on the server. Enter the OpenAI key at the hidden prompt; never put it in chat, shell arguments, the frontend or Git. Configuration stays in `/var/lib/ashvin/text-provider.json`, mode 0600. No restart is needed. This is separate from the Speechmatics transcription key.

Generation sends only the transcript, anonymous speaker labels and timestamps to OpenAI. The fixed endpoint uses `gpt-4.1-mini` with a strict JSON schema. Every topic, decision, action and open question must reference valid source segments. Names and dates remain unconfirmed until a person supplies them. A report is a draft for review; a discussion or suggestion is not automatically an approved decision.

Speaker naming applies only within the same uploaded recording. It does not perform biometric identification between meetings. Existing notes are preserved, repeated imports do not duplicate transcript or actions, and closed meetings require reopening before edits.

Validation: `python3 -m unittest -v test_speech_service test_minutes` in `server/`; `node server/test_frontend.cjs` and `node server/test_minutes_frontend.cjs` from the repository root. Production recordings and transcripts must never be included as fixtures in this public repository.
