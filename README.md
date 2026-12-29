# DispatchRelay — Twilio ConversationRelay Emergency Field-Service Voice AI

**Built for:** Twilio Voice AI Hackathon 2026–2027 (Track 1: *The Voice AI Agent*)  
**Live Browser Simulator & Console:** `https://ethansawyerpgh-collab.github.io/dispatchrelay-twilio-voice/public/`  
**Commercial Starter Kit (Polar.sh):** [Twilio Voice AI Receptionist & Barge-In Starter Kit ($29)](https://buy.polar.sh/polar_cl_rvwp3X6xlVDLAQkxNLbAF3nBfkpFe5TaRsS8L2wkZ63)  
**License:** MIT

## What DispatchRelay Solves
Local plumbing, HVAC, and electrical shops miss 40%+ of high-value urgent calls after 5 PM. Generic voice bots hallucinate fees or dangerously try to "schedule tomorrow" when a caller smells natural gas.

**DispatchRelay** is a **zero-dependency Node.js 22+ Twilio `<ConversationRelay>` server** + live browser dispatch console built for safety-critical after-hours phone triage:

- **Spec-Accurate Twilio `<ConversationRelay>` Integration:**
  - `POST /twiml` returns `<Response><Connect action="/handoff"><ConversationRelay url="wss://.../ws" dtmfDetection="true" interruptible="true" /></Connect></Response>`.
  - `WSS /ws` implements full bidirectional ConversationRelay JSON frames: `setup`, `prompt`, `dtmf`, `interrupt` (immediate `AbortController` barge-in cancellation), streamed `text` (`last: false/true`), and `end` (`handoffData`).
  - `POST /handoff` parses Twilio's `HandoffData` payload and returns `<Dial>` TwiML to connect a live on-call supervisor.
  - Built-in official **`X-Twilio-Signature` HMAC-SHA1** request verification (`ENFORCE_TWILIO_SIGNATURE=true`).
- **Safety-First Deterministic Triage Gate (Never Hallucinated by an LLM):**
  - Gas leaks, carbon monoxide alarms, and electrical fires bypass LLM phrasing and immediately stream exact evacuation + 911 instructions + warm-transfer `handoffData`.
  - P1 emergencies (burst pipe, no heat), P2 same-day issues, and P3 routine quotes quote exact flat diagnostic fees and book real tickets (`DR-XXXX`) streamed live to the web dispatch console via Server-Sent Events (`/api/events`).
- **Pluggable BYO-LLM + Zero-Key Fallback:** Drop in `OPENAI_API_KEY` (or Gemini / Groq / Ollama via `LLM_BASE_URL` & `LLM_MODEL`) for natural voice phrasing while deterministic code guards every safety directive, dollar fee, and ticket ID.

## Quick Start (60 Seconds)

```shell
# 1. Run all automated TwiML, HMAC-SHA1, WebSocket ConversationRelay, barge-in & gas-leak tests
node --test tests/dispatchrelay.test.mjs

# 2. Start the server locally (zero npm install needed!)
node src/server.js

# 3. Expose publicly for a live Twilio phone number (ngrok / Cloudflare Tunnel / Cloud Run)
#    Set your Twilio Phone Number "A Call Comes In" webhook to:
#    POST https://<your-public-host>/twiml
```

## Environment Variables (Optional — see `.env.example`)
- `PORT` (default `3000`)
- `PUBLIC_WS_URL` (optional explicit `wss://<host>/ws`)
- `SUPERVISOR_PHONE` (E.164 phone number for `<Dial>` warm transfer on `/handoff`)
- `TWILIO_AUTH_TOKEN` + `ENFORCE_TWILIO_SIGNATURE=true` (enables strict HMAC-SHA1 verification)
- `OPENAI_API_KEY` / `LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL` (optional streaming LLM phrasing)
