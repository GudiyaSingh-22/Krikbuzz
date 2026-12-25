# Krikbuzz Live

Krikbuzz Live is a FastAPI live-cricket companion with persistent deliveries, reconnect replay,
predictions, chat moderation, grounded match Q&A, and a continuously running demo simulator.

## Run locally

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python -m uvicorn app.main:app --reload --reload-exclude "$PWD\.venv"
```

Open `http://127.0.0.1:8000`. API documentation is at `/docs`.

## Environment

Copy `.env.example` to `.env`. For production, set a strong `JWT_SECRET`, configure explicit
`CORS_ORIGINS`, and use a PostgreSQL `DATABASE_URL`. SQLite is the default local database.

The demo admin is created from `ADMIN_EMAIL` and `ADMIN_PASSWORD`.

## API examples

- `GET /api/health`
- `GET /api/matches`
- `GET /api/matches/demo/balls?since=0`
- `POST /api/auth/signup` - `{"email":"fan@example.com","password":"Password123","name":"Fan"}`
- `POST /api/auth/login` - `{"email":"fan@example.com","password":"Password123"}`
- `POST /api/matches/demo/predictions` - `{"innings":1,"over":1,"bucket":"6-10"}`
- `GET /api/matches/demo/leaderboard`
- `POST /api/matches/demo/chat` - `{"text":"Great match"}`
- `POST /api/matches/demo/ask` - `{"question":"What is the current score?"}`
- `POST /api/matches/demo/simulate` - admin bearer token, `{"action":"pause"}`
- `WS /ws?matchId=demo&since=<last_seq>`

## Prediction rules

Predictions lock once the target over starts. Scoring uses the ordered buckets `0-5`, `6-10`,
and `11+`: exact is 10 points, adjacent is 3 points, otherwise 0. Scoring is idempotent.
Leaderboard tie handling is points descending, scored prediction count descending, then display
name ascending.

## Realtime and fallback behavior

The WebSocket subscribes before replaying persisted balls, then streams live events through bounded
per-client queues. Clients should store the highest processed `seq` and reconnect with `since`.
The simulator uses one application task and generates balls every two seconds. Commentary is created
asynchronously with a neutral pending state and a data-derived generated line. Commentary provider
failure never blocks score persistence or publication.

Chat moderation fails closed: abusive or disallowed terms return HTTP 422 and are not broadcast.
The rolling server-side limit allows five accepted messages per user in ten seconds.

## Tests

```powershell
python -m pytest
```
