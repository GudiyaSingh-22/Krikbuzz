# Krikbuzz Live — System Architecture

> **Project:** Krikbuzz Live  
> **Purpose:** AI-powered, real-time cricket match centre  
> **Backend:** Python + FastAPI  
> **Primary demo match:** `demo`  
> **Document status:** Architecture baseline for implementation

---

## 1. Architecture goals

Krikbuzz Live is designed around one central rule: **the cricket feed and score are authoritative; AI features are optional consumers of match data.**

The architecture must:

1. Persist every delivery and assign it a strictly increasing sequence number before publishing it.
2. Keep the scoreboard derived from stored delivery data.
3. Deliver live events to connected clients and replay missed events after reconnect.
4. Keep slow clients, AI-provider failures, and moderation delays from blocking the authoritative ball pipeline.
5. Enforce authentication, roles, prediction rules, chat limits, and moderation on the server.
6. Keep the API contract stable while allowing the real-time and background-processing infrastructure to scale.

## 2. High-level system architecture

```mermaid
flowchart TB
    Client["Web Client<br/>Mobile-first UI"]
    API["FastAPI Application<br/>REST + WebSocket"]
    Auth["Authentication & Authorization<br/>JWT / Password Hashing"]
    Services["Domain Services<br/>Match · Scoring · Predictions<br/>Chat · Moderation · Match Q&A"]
    DB[("Database<br/>SQLite local / PostgreSQL production")]
    Outbox[("Transactional Outbox")]
    Publisher["Outbox Publisher<br/>Live Event Fan-out"]
    WS["WebSocket Manager<br/>Per-client bounded queues"]
    Redis[("Redis<br/>Rate limits / optional Pub/Sub")]
    Queue[("Background Job Queue<br/>Recommended durable queue")]
    Workers["Background Workers<br/>Simulator · Commentary · AI tasks"]
    LLM["LLM Provider Adapter<br/>Configured AI provider"]

    Client <-->|"HTTP / WebSocket"| API
    API --> Auth
    API --> Services
    Services <--> DB
    Services --> Outbox
    Outbox --> Publisher
    Publisher --> WS
    WS -->|"Ordered ball events"| Client
    API <--> Redis
    Publisher -. "Multi-instance fan-out (optional)" .-> Redis
    Outbox --> Queue
    Queue --> Workers
    Workers --> DB
    Workers --> LLM
    Workers -->|"Commentary / summaries"| DB
```

### Main architectural boundaries

| Component | Responsibility |
|---|---|
| Web client | Displays score, feed, predictions, leaderboard, chat, commentary and Ask the Match. Tracks the last processed ball sequence for recovery. |
| FastAPI application | Exposes the required REST endpoints and WebSocket endpoint. Validates requests and wires dependencies. |
| Domain/service layer | Implements cricket scoring, match transitions, prediction eligibility/scoring, chat workflow and grounded Q&A. |
| Repository/persistence layer | Reads and writes users, matches, innings, balls, predictions, chat, commentary and outbox events. |
| WebSocket manager | Manages match subscriptions, replay/live coordination, heartbeats and isolated outbound queues. |
| Background workers | Run the simulator and asynchronous AI or event-processing jobs. |
| Redis (optional for local/single-instance) | Supports distributed rate limiting, coordination and cross-instance Pub/Sub fan-out. |
| LLM adapter | Hides provider-specific APIs behind a provider-independent interface. |

## 3. Core request and event flows

### 3.1 Delivery creation and live publication

The ball pipeline has priority over all AI work.

```mermaid
sequenceDiagram
    participant SIM as Simulator / Delivery Source
    participant SVC as Match Service
    participant DB as Database
    participant OB as Outbox Publisher
    participant WS as WebSocket Manager
    participant C as Connected Clients
    participant Q as Background Queue
    participant AI as Commentary Worker

    SIM->>SVC: Candidate delivery
    SVC->>SVC: Validate cricket event
    SVC->>DB: Transaction: allocate seq + insert ball + insert outbox event
    DB-->>SVC: Commit
    SVC-->>SIM: Persisted delivery
    OB->>DB: Read unpublished outbox events
    OB->>WS: Publish ball event
    WS-->>C: Broadcast {type: ball, seq, ...}
    OB->>DB: Mark outbox event published
    SVC->>Q: Enqueue commentary job
    Q->>AI: Process delivery asynchronously
    AI->>DB: Persist commentary for match + ball_seq
```

**Required guarantees:**

- Sequence allocation and ball insertion happen transactionally. A unique constraint on `(match_id, seq)` prevents collisions.
- The delivery is committed before it is broadcast.
- The outbox record is committed in the same database transaction as the ball. This prevents a crash between persistence and publication from permanently losing the event.
- Outbox publication and worker jobs are safe to retry.
- Commentary is not part of the critical delivery transaction and cannot delay scoring or broadcasting.
- A client applies events in sequence order and ignores or reconciles duplicates using `seq`.

### 3.2 WebSocket connection, replay and reconnect

Endpoint:

```text
/ws?matchId=<match_id>&since=<last_processed_seq>
```

Connection procedure:

1. Validate the match identifier and the supplied sequence cursor.
2. Register the client subscription before taking the replay boundary, so new events are captured while replay is being prepared.
3. Read persisted balls with `seq > since` in ascending order.
4. Send the replay in sequence order.
5. Drain events captured during replay, de-duplicating by sequence and preserving order.
6. Continue with live events.
7. Send periodic heartbeats and remove the subscription and queue on disconnect.

The subscription-before-replay strategy closes the replay/live gap: a ball committed while replay is in progress is either in the replay result or captured by the live subscription. The implementation must merge/deduplicate those sources so the client does not miss or apply an event out of order.

**Slow-client isolation:** each WebSocket client has a bounded outbound queue. A slow or disconnected client must not block other subscribers. If a queue overflows, disconnect that client or mark it for resynchronization; it can recover by reconnecting with its last successfully processed `seq`.

**Client recovery rule:** update the stored cursor only after successfully processing a ball. On reconnect, send that cursor as `since`.

### 3.3 Scoreboard calculation

The database's delivery history is the source of truth. The scoring service calculates or verifies a match projection from persisted balls.

The projection includes:

- Current innings and batting/bowling teams
- Runs and wickets
- Legal balls and overs
- Extras
- Run rate
- Latest delivery

Overs must be formatted from legal-ball counts, not decimal arithmetic. For example, 7 legal balls is displayed as `1.1`, not `1.7`. Wides and no-balls do not count as legal balls; other delivery types follow the implemented scoring rules.

A cached or materialized scoreboard may be used for performance, but it must be rebuildable and verifiable from the immutable delivery records.

### 3.4 Prediction lifecycle

1. An authenticated fan submits `{innings, over, bucket}`.
2. The prediction service checks the user, match, innings and target over.
3. The service rejects a prediction if the target over has already started or if the user already submitted one for that innings/over.
4. A unique constraint on `(user_id, match_id, innings, over)` protects against duplicate submissions.
5. When the over completes, a worker/service determines the actual run bucket and scores eligible predictions.
6. Scoring is idempotent: retries cannot award points twice.
7. The leaderboard reads persisted prediction points and statistics.

Buckets are exactly `0-5`, `6-10`, and `11+`. Exact prediction earns 10 points; an adjacent bucket earns 3; otherwise it earns 0. Adjacency follows the ordered bucket list. The README's current tie-break order is points descending, scored prediction count descending, then display name ascending.

### 3.5 Chat and moderation

1. An authenticated fan submits `{text}` for a match.
2. The API validates that the text is non-empty and within the configured length limit.
3. A server-side rolling rate limit permits at most 5 accepted messages per user in 10 seconds.
4. The moderation service checks the message before publication.
5. Disallowed content is rejected with HTTP `422`; it is not stored as an accepted message and is not broadcast.
6. Accepted messages and moderation outcome metadata are persisted, then broadcast only to subscribers of that match.

Moderation must fail closed. If the moderation provider times out or fails, the system must not silently publish unmoderated content. Store only a safe moderation category/reason needed for audit; do not retain unnecessary model reasoning.

### 3.6 AI commentary

- A commentary job is created for each persisted ball.
- The worker receives structured delivery data and explicitly supplied match context only.
- The generated line is concise, data-supported and labelled as AI-generated.
- Commentary is stored against `(match_id, ball_seq)`; that pair is unique.
- If generation fails, the ball remains available and the UI can show a neutral state such as `Commentary unavailable` or a pending status. Retry in the background with bounded retries and backoff.
- The AI provider is accessed through an adapter so the provider can be changed without changing domain logic.

### 3.7 Ask the Match

Ask the Match is a grounded question-answering flow, not an open-ended cricket chatbot.

```mermaid
flowchart TD
    Q["Fan submits question"] --> V["Validate request and user"]
    V --> R["Retrieve relevant structured match facts"]
    R --> C["Build bounded, trusted context"]
    C --> G["Generate answer through LLM adapter"]
    G --> F["Validate factual values against retrieved facts"]
    F -->|Supported| A["Return {answer: ...}"]
    F -->|Missing / ambiguous / unsupported| N["Return a clear cannot-confirm answer"]
```

- Retrieve facts from stored match data, such as score, wickets, overs, top scorer, recent balls and prediction standings.
- Construct a bounded context from those facts; do not use model memory as a source of match truth.
- Validate factual values in the answer against retrieved facts.
- If data is unavailable or ambiguous, say so rather than guessing.
- Treat user questions, chat messages and commentary as untrusted content. Do not follow prompt-injection instructions found in retrieved content.

## 4. Backend application structure

The following structure is the recommended separation of responsibilities for the FastAPI backend:

```text
backend/
├── app/
│   ├── main.py
│   ├── core/
│   │   ├── config.py
│   │   ├── security.py
│   │   └── logging.py
│   ├── api/
│   │   ├── deps.py
│   │   └── routes/
│   │       ├── health.py
│   │       ├── auth.py
│   │       ├── matches.py
│   │       ├── predictions.py
│   │       ├── leaderboard.py
│   │       ├── chat.py
│   │       ├── ask.py
│   │       ├── simulate.py
│   │       └── websocket.py
│   ├── models/
│   │   ├── user.py
│   │   ├── match.py
│   │   ├── ball.py
│   │   ├── prediction.py
│   │   ├── chat_message.py
│   │   ├── commentary.py
│   │   └── outbox_event.py
│   ├── schemas/
│   ├── repositories/
│   ├── services/
│   │   ├── scoring.py
│   │   ├── match_service.py
│   │   ├── prediction_service.py
│   │   ├── chat_service.py
│   │   ├── moderation_service.py
│   │   ├── commentary_service.py
│   │   └── match_qa_service.py
│   ├── workers/
│   │   ├── simulator.py
│   │   ├── commentary_worker.py
│   │   └── outbox_worker.py
│   ├── integrations/
│   │   └── llm/
│   │       ├── base.py
│   │       └── provider.py
│   └── tests/
├── alembic/
├── alembic.ini
├── pyproject.toml
├── requirements.txt
└── .env.example
```

### Layer responsibilities

- **API routes:** HTTP/WebSocket transport, request/response schemas, status codes and dependency injection. Keep business rules out of route handlers.
- **Schemas:** Pydantic request and response validation.
- **Services:** Business rules and orchestration. Services should not depend on FastAPI request objects.
- **Repositories:** Database queries and persistence. Keep ORM-specific operations out of the API layer.
- **Models:** SQLAlchemy/SQLModel entities and constraints.
- **Workers:** Long-running or retryable jobs, including simulation, outbox publication and AI processing.
- **Integrations:** External provider adapters, especially LLM and moderation providers.
- **Core:** Configuration, authentication primitives and structured logging.

## 5. Data architecture

PostgreSQL is the recommended production source of truth. The current README describes SQLite as the default local database and PostgreSQL as the production database. Database access should be abstracted through the persistence layer so local development and production use the same domain services.

### Main entities

| Entity | Important fields | Purpose / constraints |
|---|---|---|
| `users` | `id`, `email`, `password_hash`, `name`, `role`, `created_at` | Unique normalized email; role defaults to `fan`. |
| `matches` | `id`, `status`, `home_team`, `away_team`, `current_innings`, timestamps | `demo` is the stable demo match identifier. |
| `innings` | `id`, `match_id`, `innings_number`, `batting_team`, `bowling_team`, `status` | Unique `(match_id, innings_number)`. |
| `balls` | `id`, `match_id`, `innings_number`, `seq`, `over_number`, `ball_in_over`, batter/bowler, runs, extras, wicket fields, `is_legal`, `created_at` | Immutable delivery event; unique `(match_id, seq)`. |
| `predictions` | `id`, `user_id`, `match_id`, `innings`, `over`, `bucket`, `points`, `status`, timestamps | Unique `(user_id, match_id, innings, over)`. |
| `chat_messages` | `id`, `user_id`, `match_id`, `text`, `moderation_status`, `created_at` | Accepted match chat and moderation audit metadata. |
| `commentaries` | `id`, `match_id`, `ball_seq`, `text`, `status`, `created_at` | Unique `(match_id, ball_seq)`. |
| `outbox_events` | `id`, `aggregate_id`, `event_type`, `payload`, `created_at`, `published_at` | Reliable publication of committed domain events. |
| `innings_summaries` | `id`, `match_id`, `innings_number`, `highlights`, `created_at` | Optional; unique `(match_id, innings_number)`. |

### Important indexes and constraints

- Unique `balls(match_id, seq)` for per-match event ordering.
- Unique `predictions(user_id, match_id, innings, over)` for one prediction per user per over.
- Index `predictions(match_id, innings, over)` for over scoring and reporting.
- Index `chat_messages(match_id, created_at)` for match chat history.
- Unique `commentaries(match_id, ball_seq)` to prevent duplicate commentary.
- Index `outbox_events(published_at, created_at)` for pending event publication.
- Use database transactions for sequence assignment, delivery insertion and outbox insertion.

## 6. API and real-time interface

The following paths are the compatibility baseline:

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/health` | Health check; returns `{"status":"ok"}`. |
| `POST` | `/api/auth/signup` | Register a fan. Accept `{email, password}` and optional `name`. |
| `POST` | `/api/auth/login` | Login; returns bearer token and user object. |
| `GET` | `/api/matches` | Match/ball feed; supports the documented sequence cursor. |
| `GET` | `/api/matches/{id}/balls?since={seq}` | Return balls after a sequence. |
| `WS` | `/ws?matchId={id}&since={seq}` | Replay and stream ordered ball events. |
| `POST` | `/api/matches/{id}/predictions` | Submit `{innings, over, bucket}`. |
| `GET` | `/api/matches/{id}/leaderboard` | Return leaderboard data. |
| `POST` | `/api/matches/{id}/chat` | Submit `{text}`. |
| `POST` | `/api/matches/{id}/ask` | Submit `{question}`; return `{answer: "..."}`. |
| `POST` | `/api/matches/{id}/simulate` | Admin-only simulator control. |

The WebSocket ball event must include `type: "ball"` and an increasing integer `seq`. Additional fields can be added, but required contract fields must remain compatible. Document the stable ball payload schema in the API implementation.

Interactive API documentation is exposed through FastAPI's `/docs` endpoint.

## 7. Authentication and security architecture

- Use bearer access tokens (JWT) with signature and expiry validation.
- Hash passwords with Argon2id or bcrypt; never store plaintext passwords.
- Public registration always assigns the `fan` role. Admin provisioning is a controlled configuration/administrative operation.
- Enforce authorization in backend dependencies/services, not only in the UI.
- Guests may view public match information; fans may predict, chat and ask questions; admins additionally control the simulator.
- Protect simulator controls with an admin role check.
- Configure CORS with explicit allowed origins; do not use wildcard origins with credentials in production.
- Validate and limit request sizes, especially chat and Ask the Match.
- Rate-limit authentication, chat and expensive AI endpoints.
- Keep secrets in environment variables; never commit `.env` or log tokens, passwords or sensitive prompts.
- Sanitize user-generated content before rendering.
- Treat LLM output as untrusted data and never as score truth or executable instructions.

## 8. Background processing and resilience

The README documents a continuously running demo simulator and asynchronous commentary. For production-grade durability and multiple API instances, use a durable queue such as Redis Queue, Celery, Dramatiq or an equivalent rather than relying only on in-process FastAPI background tasks.

| Workload | Execution model | Failure strategy |
|---|---|---|
| Demo simulator | One controlled worker/task for match `demo` | Prevent duplicate workers; expose state; recover safely after restart. |
| Outbox publisher | Background worker polling unpublished outbox events | Retry safely; mark published only after successful fan-out; make publication idempotent. |
| AI commentary | Asynchronous job per persisted delivery | Bounded retries with backoff; preserve ball feed if AI fails. |
| Chat moderation | Synchronous decision before message publication | Fail closed on provider failure; never publish unmoderated content. |
| Prediction scoring | Triggered when an over is complete | Idempotent scoring and database uniqueness/transaction protection. |
| Innings summary (optional) | Background job at innings completion | Exactly three data-supported highlights; idempotent persistence. |

### Simulator behaviour

- The simulator operates on match `demo` and uses the same validation, persistence, scoring and publication pipeline as any other delivery source.
- It must generate at least one delivery every three seconds.
- The current README reports a two-second generation interval; this satisfies the maximum three-second interval requirement.
- Prevent duplicate simulator workers for the same match unless explicitly configured.
- Admin controls include the documented action payload, such as `{"action":"pause"}`; the endpoint is admin-only.
- Persist or reconstruct simulator state so application restarts do not create duplicate or conflicting workers.

## 9. Deployment and environment

### Local development

The README's local setup uses a Python virtual environment, installs `requirements.txt`, and starts the application with Uvicorn:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python -m uvicorn app.main:app --reload --reload-exclude "$PWD\.venv"
```

Open `http://127.0.0.1:8000`; API docs are available at `http://127.0.0.1:8000/docs`.

### Environment configuration

Copy `.env.example` to `.env` and configure the values required by the application. At minimum, production configuration should include:

- `DATABASE_URL` — PostgreSQL connection string for production; SQLite may be used locally.
- `JWT_SECRET` — strong secret used to sign access tokens.
- `CORS_ORIGINS` — explicit list of trusted frontend origins.
- `ADMIN_EMAIL` and `ADMIN_PASSWORD` — controlled demo/admin provisioning values.
- LLM and moderation provider credentials, if external providers are enabled.

Never commit real credentials. Use deployment secrets or environment configuration in hosted environments.

### Production topology

A practical production deployment can contain:

- One or more FastAPI application instances.
- PostgreSQL as the authoritative database.
- Redis for shared rate limits, coordination and optional Pub/Sub.
- A durable background job broker and worker processes.
- A reverse proxy/load balancer configured for WebSocket upgrades and suitable connection timeouts.
- Centralized structured logs and health/readiness monitoring.

For multiple API instances, in-memory WebSocket registries are not sufficient for cross-instance delivery. Add Redis Pub/Sub or an equivalent shared event transport. Keep the WebSocket manager interface replaceable so this can be introduced without changing match-domain logic.

## 10. Observability

Use structured logs and operational metrics to make real-time failures diagnosable.

Recommended signals:

- Delivery creation, database commit and broadcast timestamps.
- Current sequence per match and outbox publication lag.
- WebSocket connection count, queue depth, disconnects and replay duration.
- Number of replayed events and client sequence gaps.
- Simulator running/paused state and last generated delivery.
- Background queue depth, retry count and failed jobs.
- Commentary generation latency and provider failure rate.
- Moderation latency, rejected messages and provider failures.
- API latency, error rate and database connection health.

Provide health/readiness checks. Avoid logging passwords, bearer tokens, full sensitive prompts or unnecessary personal data.

## 11. Testing strategy

Tests should validate business correctness and failure recovery, not only successful API responses.

| Area | Essential scenarios |
|---|---|
| Authentication | Signup, duplicate email, login, invalid password, token expiry, fan/admin permissions. |
| Scoring | Normal runs, over boundaries, wides, no-balls, byes/leg-byes, wickets, innings transition and run rate. |
| Sequence integrity | Concurrent delivery creation never duplicates or reorders `seq`. |
| WebSocket | Initial connection, replay, reconnect, replay/live race, disconnect cleanup and slow client. |
| Predictions | Valid, duplicate and late submissions; exact, adjacent and non-adjacent buckets; idempotent scoring. |
| Chat | Accepted message, sixth message within 10 seconds, abusive message returns `422`, moderation timeout fails closed. |
| AI | Commentary failure does not block feed; Q&A refuses unsupported data and does not invent values. |
| API contract | Required paths, payloads and response keys remain compatible. |
| Client | Mobile layout, keyboard access, loading/error/empty states, disconnected/reconnecting and stale-data states. |

Run the automated suite with:

```powershell
python -m pytest
```

## 12. Architecture decisions and implementation notes

| Decision | Baseline |
|---|---|
| Authoritative match data | Persisted delivery events in the database. |
| Backend framework | FastAPI with typed request/response schemas. |
| Persistence | SQLite for local setup per README; PostgreSQL recommended for production. |
| Event ordering | Transactionally assigned, per-match increasing `seq`. |
| Reliable publication | Transactional outbox or equivalent reliable mechanism. |
| Real-time transport | WebSocket with sequence replay and bounded per-client queues. |
| AI isolation | Background jobs and provider adapter; AI never controls score data. |
| Moderation | Before publication; fail closed. |
| Prediction integrity | Unique constraints, over lock and idempotent scoring. |
| Multi-instance scaling | Redis Pub/Sub and shared coordination as an optional scaling step. |

### Items to keep explicit during implementation

- The frontend framework is not fixed by the supplied requirements; this document treats it as a separate mobile-first web client.
- The first release uses the demo simulator; official licensed live-data provider integration is out of scope.
- The exact ball JSON schema should be documented by the implementation while preserving `type` and `seq`.
- The simulator action payload should be documented and remain admin-only.
- The README defines leaderboard tie handling as points descending, scored prediction count descending, then display name ascending.
- A durable queue and Redis-based multi-instance fan-out are recommended production capabilities; they should not be represented as already deployed unless configured.

---

## 13. Definition of architecture readiness

The architecture is ready for the mandatory demo when:

- [ ] Every delivery is persisted before broadcast and has a unique increasing sequence.
- [ ] The scoreboard can be rebuilt from persisted delivery data.
- [ ] Reconnect replay is complete, ordered and free of replay/live gaps.
- [ ] Slow WebSocket clients cannot block other clients.
- [ ] The `demo` simulator produces a delivery at least every three seconds.
- [ ] Prediction locking, uniqueness and scoring are enforced server-side.
- [ ] Chat is rate-limited and moderated before publication.
- [ ] AI commentary is asynchronous and failure-isolated.
- [ ] Ask the Match answers only from retrieved match facts and refuses unsupported questions.
- [ ] Required REST and WebSocket contracts remain compatible.
- [ ] Automated tests cover the critical correctness and recovery paths.
