# Krikbuzz Live

Krikbuzz Live is a FastAPI cricket companion built around one continuously simulated demo match. It provides a live score and delivery feed, fan predictions, a moderated match chat, a leaderboard, and match-data Q&A.

See [architecture.md](./architecture.md) for the system diagram, data model, and implementation trade-offs.

## Live deployment

- **Frontend:** [https://krikbuzz-frontend-brown.vercel.app](https://krikbuzz-frontend-brown.vercel.app)
- **Backend API:** [https://krikbuzz-server-im4x.onrender.com](https://krikbuzz-server-im4x.onrender.com)
- **Interactive API docs:** [https://krikbuzz-server-im4x.onrender.com/docs](https://krikbuzz-server-im4x.onrender.com/docs)

## Feature status

| Feature | Status |
| --- | --- |
| Demo match, persisted score, WebSocket replay, and connection status | Implemented |
| Ball-by-ball feed with asynchronous deterministic commentary | Implemented |
| Fan sign-up/login and protected predictions | Implemented |
| Prediction scoring and leaderboard | Implemented |
| Authenticated chat, server-side rate limit, and rules-based moderation | Implemented |
| Match Q&A grounded in stored match facts | Implemented as deterministic fact lookup; no external LLM is configured |
| Admin simulator controls and status endpoint | Implemented; requires explicit admin credentials |
| Licensed external cricket feed, external LLM, durable queue, and multi-instance fan-out | Not configured |
| Public hosted demo | Frontend and backend are deployed; links above |

## Run locally

PowerShell:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r BackEnd\requirements.txt
Copy-Item BackEnd\.env.example BackEnd\.env
Set-Location BackEnd
python -m uvicorn app.main:app --reload --reload-exclude "$PWD\.venv"
```

Open `http://127.0.0.1:8000`. Interactive API docs are at `/docs`.

The frontend is served from `FrontEnd/static`, and backend code lives in `BackEnd/app`. SQLite is used by default and `BackEnd/krikbuzz.db` is git-ignored. Set `DATABASE_URL` in `BackEnd/.env` to use PostgreSQL. The demo simulator emits a ball every two seconds.

## Accounts for testing

- **Fan:** Select **Sign in → Create an account** in the UI. There is intentionally no shared, hard-coded fan password.
- **Admin:** A fresh database has no admin account. To enable local admin controls, set both `ADMIN_EMAIL` and `ADMIN_PASSWORD` in your untracked `.env` before starting the app. Older ignored `krikbuzz.db` files may contain an account created by a previous version; review or replace old local accounts before sharing that database. Do not publish passwords or reuse production credentials.

For a stable JWT key across restarts or multiple workers, set `JWT_SECRET` in `.env` to a newly generated random value. Without it, the app creates a process-local random key; tokens expire when the process restarts. Never commit `.env`.

## API and WebSocket contract

These are the route names currently implemented; keep their paths and payload names unchanged:

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Health check |
| `POST` | `/api/auth/signup` | Register a fan |
| `POST` | `/api/auth/login` | Return a bearer token and user |
| `GET` | `/api/matches?since=0` | Demo match feed and current score |
| `GET` | `/api/matches/{match_id}/balls?since=0` | Deliveries and commentary after a sequence |
| `GET` | `/api/matches/{match_id}/score` | Current scorecard |
| `POST` | `/api/matches/{match_id}/predictions` | Submit `{innings, over, bucket}` |
| `GET` | `/api/matches/{match_id}/leaderboard` | Scored prediction standings |
| `POST` | `/api/matches/{match_id}/chat` | Submit `{text}` |
| `POST` | `/api/matches/{match_id}/ask` | Submit `{question}` and return grounded answer facts |
| `POST` | `/api/matches/{match_id}/simulate` | Admin-only simulator control |
| `GET` | `/api/admin/status` | Admin-only simulator and connection status |
| `WS` | `/ws?matchId=demo&since=<last_seq>` | Replay and stream live events |

The app exposes HTTP and WebSocket APIs; it does not currently define a separate named-tool interface. If the event brief requires additional endpoint or tool names, compare this list with that brief before submission.

## Rules and trust boundaries

- Predictions lock when the requested over starts. Buckets are `0-5`, `6-10`, and `11+`; exact predictions earn 10 points, adjacent predictions 3, and other predictions 0.
- Leaderboard ties are ordered by points descending, scored prediction count descending, then display name ascending.
- Chat is limited to five messages per user per ten seconds. The current demo moderation uses a local blocked-term list, not an external AI moderation service.
- Score and Q&A facts come from persisted deliveries. Commentary is a deterministic formatter; Ask the Match is a deterministic fact lookup. Neither currently calls a hosted LLM.
- AI-generated labels in the UI describe the demo commentary pipeline; do not present it as external generative AI.

## Tests

```powershell
Set-Location BackEnd
python -m pytest
```

## AI usage log

| Date | AI assistance | Validation / review |
| --- | --- | --- |
| 2026-12-26 | Copilot-assisted UI work for navigation, fan account forms, recent-delivery insights, and grounded-answer source details; AI also assisted with documentation and configuration hardening. | The existing test suite and JavaScript syntax check passed; a local browser check exercised navigation, account form modes, match pulse, and Q&A. Project-owner review is still required before submission. |

The running application does not use a hosted LLM. Its commentary and Q&A are deterministic, and chat moderation is rules-based.
