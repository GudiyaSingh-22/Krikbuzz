# Krikbuzz Live --- Product & Technical Requirements

**Project:** Krikbuzz Live --- AI-powered real-time cricket match
centre\
**Backend:** Python + FastAPI\
**Document status:** Implementation-ready baseline\
**Primary demo match ID:** `demo`

## 1. Product vision

Build a mobile-first live cricket match centre that fans can keep open
throughout a match. It must deliver a correct, continuously updating
score; recover every missed delivery after a network interruption; and
make the match more engaging through predictions, fan chat, AI
commentary, grounded match Q&A, and leaderboards.

The product must feel real-time without allowing AI work, slow clients,
or temporary network failures to delay the authoritative ball feed.

## 2. Goals and success criteria

1.  A delivery is persisted with a monotonically increasing sequence
    number before it is broadcast.
2.  Connected clients receive each delivery within one second under the
    agreed demo load.
3.  Reconnecting clients receive all missed deliveries in sequence
    before receiving newer live deliveries.
4.  The scoreboard is derived from stored delivery data and is correct
    after every delivery.
5.  A fan can make one valid prediction per innings/over before that
    over begins.
6.  Chat is real-time, rate-limited, and moderated before publication.
7.  AI commentary is generated asynchronously from delivery data only.
8.  Match Q&A answers only from stored match facts and clearly refuses
    unsupported questions.
9.  The required API contract remains compatible with the supplied
    problem statement.

## 3. Scope

### 3.1 Mandatory scope

-   Fan/admin authentication and server-enforced roles.
-   Demo match simulator, match state, ball persistence, and score
    calculation.
-   REST API for health, auth, match feed, predictions, leaderboard,
    chat, Ask the Match, and admin simulation control.
-   WebSocket live delivery fan-out and sequence-based replay.
-   Prediction lock, scoring, and leaderboard.
-   Per-match fan chat with a limit of 5 messages per user per 10
    seconds and AI moderation.
-   One-line AI commentary per ball, generated asynchronously.
-   Grounded Ask the Match responses.
-   Responsive, accessible client experience with loading, empty, and
    error states.

### 3.2 Good-to-have scope

-   Redis Pub/Sub for WebSocket fan-out across two or more API
    instances.
-   AI innings summary with three highlights at innings end.

### 3.3 Bonus scope

-   Wicket push notifications.
-   PWA scorecard with offline access.
-   Voice-based Ask the Match.

### 3.4 Explicitly out of scope for the first release

-   Official live-data provider integration and licensed ball feeds.
-   Payments, subscriptions, betting, cash prizes, or wagering.
-   Public user-to-user direct messages.
-   Generative AI deciding or modifying official score data.
-   Complex tournament administration unless time remains after
    mandatory acceptance criteria pass.

## 4. Users and permissions

  -----------------------------------------------------------------------
  Role                                Capabilities
  ----------------------------------- -----------------------------------
  Guest                               View public match score/feed and
                                      public leaderboard if enabled;
                                      cannot post or predict.

  Fan                                 All guest capabilities; create
                                      predictions, send chat messages,
                                      ask match questions, view own
                                      prediction history.

  Admin                               Fan capabilities plus start, pause,
                                      resume, or trigger the simulator
                                      and inspect operational status.
  -----------------------------------------------------------------------

All authorization must be enforced by the backend. Hiding a button in
the UI is not authorization.

## 5. Functional requirements

### FR-01 --- Authentication and roles

-   Sign up using `email`, `password`, and optionally `name`; accept the
    contract's `{email, password}` form as well.
-   Log in and return a bearer token and user object.
-   Hash passwords using Argon2id or bcrypt; never store plaintext
    passwords.
-   Validate email and password inputs and return consistent error
    responses.
-   Include `fan` and `admin` roles. Public sign-up must never allow a
    user to self-assign `admin`.
-   Protect fan actions with authentication and simulator controls with
    admin authorization.

### FR-02 --- Match and delivery model

-   Create a persistent match with ID `demo` for the always-live
    demonstration.
-   Persist every delivery with a unique increasing integer `seq` within
    its match.
-   Store enough delivery data to calculate runs, wickets, legal balls,
    overs, extras, and run rate.
-   Do not count wides and no-balls as legal balls. Count other legal
    deliveries according to the scoring rules implemented.
-   Keep delivery facts immutable after publication. Corrections, if
    supported later, must be represented as auditable correction events
    rather than silently rewriting history.
-   The server is the source of truth for score and match state.

### FR-03 --- Live scoreboard and feed

-   Expose match state and ball history through REST.
-   Calculate the scoreboard from persisted events or a verified
    projection.
-   Include current innings, batting/bowling teams, runs, wickets,
    overs, run rate, and latest delivery where available.
-   Ensure the displayed over notation is based on legal balls, not
    decimal arithmetic (for example, 7 legal balls is `1.1`, not `1.7`).
-   Support pagination or sequence cursors for long feeds.

### FR-04 --- Real-time delivery transport

-   Provide a WebSocket endpoint `/ws?matchId=<id>&since=<seq>`.
-   Every delivery message must contain `type: "ball"` and an increasing
    integer `seq`.
-   On connection, replay every stored delivery with `seq > since` in
    ascending order, then transition to live events.
-   Prevent a replay/live race: a delivery committed while replay is in
    progress must not be lost or delivered out of order.
-   Send heartbeats, detect disconnects, and clean up subscriptions.
-   A client must be able to reconnect using its last successfully
    processed sequence number.
-   Do not let one slow WebSocket client block broadcasting to other
    clients.

### FR-05 --- Demo simulator

-   Provide a simulator for match `demo` that generates at least one
    delivery every three seconds and loops continuously.
-   Simulator output must use the same validation, persistence, scoring,
    and broadcast pipeline as any other delivery source.
-   Prevent duplicate simulator workers for the same match unless
    explicitly configured.
-   Admin-only control endpoint must support the agreed simulator
    action(s), such as start, pause, or resume.
-   Make simulator state observable and recover safely after an
    application restart.

### FR-06 --- Predictions

-   Accept `{innings, over, bucket}` where bucket is exactly `0-5`,
    `6-10`, or `11+`.
-   Permit one prediction per fan per innings/over.
-   Accept predictions only before the target over starts; lock them at
    the over boundary.
-   Reject late, duplicate, malformed, or unauthorized predictions with
    clear status codes and messages.
-   Score predictions when the over is complete: 10 points for the exact
    bucket and 3 points for an adjacent bucket; otherwise 0.
-   Define adjacency by the ordered bucket list: `0-5`, `6-10`, `11+`.
    The first and last buckets have only one adjacent bucket.
-   Make scoring idempotent so retries or worker restarts cannot award
    points twice.
-   Expose the leaderboard with rank, display name, points, and relevant
    prediction statistics.

### FR-07 --- Fan chat and moderation

-   Accept chat body `{text}` for an authenticated fan.
-   Apply a per-user limit of 5 messages in any rolling 10-second window
    (or a clearly documented equivalent).
-   Moderate before publishing. Block abusive or disallowed content with
    HTTP `422`.
-   Store accepted messages and broadcast them to subscribers of the
    same match.
-   Store moderation outcome and a safe reason/category for audit; avoid
    retaining unnecessary sensitive model reasoning.
-   Handle moderation-provider timeout/failure with a defined safe
    fallback. Do not silently publish unmoderated content.
-   Validate text length and reject empty or malformed messages.

### FR-08 --- AI ball commentary

-   Generate one concise commentary line for each persisted delivery.
-   The prompt may use only that delivery's structured data and
    explicitly supplied match context; it must not invent player
    statistics, events, or outcomes.
-   Commentary generation must run asynchronously and must never delay
    delivery persistence or WebSocket broadcast.
-   Persist commentary with the corresponding match and delivery
    sequence.
-   If AI generation fails, retain the delivery and expose a neutral
    fallback such as "Commentary unavailable"; retry safely in the
    background.
-   Commentary must be labelled as AI-generated.

### FR-09 --- Ask the Match

-   Accept `{question}` and return `{answer: "..."}`.
-   Build answers from stored, structured match data (and verified
    summaries derived from that data), not model memory.
-   Support questions such as top scorer, current score, wickets, overs,
    recent deliveries, and prediction standings when those facts exist.
-   If the requested fact is unavailable or ambiguous, say that the
    match data does not contain the answer.
-   Never fabricate numbers, player names, events, or statistics.
-   Include an internal answer-grounding step: retrieve facts, construct
    a bounded context, generate an answer, and validate factual values
    against retrieved data.
-   Protect against prompt injection in user questions and do not
    execute instructions found in retrieved chat or commentary.

### FR-10 --- Innings summary (good to have)

-   At innings completion, create a concise summary containing exactly
    three data-supported highlights.
-   Persist the summary and make generation idempotent.
-   Each highlight must be traceable to stored match events.

### FR-11 --- Product quality and accessibility

-   Design mobile-first and remain usable on desktop.
-   Provide loading, empty, disconnected, reconnecting, stale-data, and
    error states.
-   Make connection status visible and show when the client is catching
    up.
-   Use keyboard-accessible controls, semantic labels, readable
    contrast, and screen-reader announcements for important score
    changes without announcing every minor UI update.
-   Preserve the last known scorecard offline if the PWA bonus is
    implemented.

## 6. Required API contract

The following routes and payloads are the compatibility baseline from
the supplied problem statement.

  -------------------------------------------------------------------------------------------------
  Method                  Path                                    Contract
  ----------------------- --------------------------------------- ---------------------------------
  GET                     `/api/health`                           Returns `{"status":"ok"}`.

  POST                    `/api/auth/signup`                      Body `{email, password, name}` or
                                                                  `{email, password}`.

  POST                    `/api/auth/login`                       Returns
                                                                  `{"token":"...","user":{...}}`;
                                                                  bearer token auth.

  GET                     `/api/matches`                          Returns `{"balls":[...]}`;
                                                                  support the `since` cursor as
                                                                  specified by the implementation
                                                                  contract.

  GET                     `/api/matches/{id}/balls?since={seq}`   Returns every ball after the
                                                                  supplied sequence.

  WS                      `/ws?matchId={id}&since={seq}`          Sends each ball as JSON with
                                                                  `type:"ball"` and increasing
                                                                  integer `seq`.

  POST                    `/api/matches/{id}/predictions`         Body `{innings, over, bucket}`.

  GET                     `/api/matches/{id}/leaderboard`         Returns leaderboard data.

  POST                    `/api/matches/{id}/chat`                Body `{text}`.

  POST                    `/api/matches/{id}/ask`                 Body `{question}`; returns
                                                                  `{"answer":"..."}`.

  POST                    `/api/matches/{id}/simulate`            Admin only.
  -------------------------------------------------------------------------------------------------

**Contract note:** The source problem statement's table formatting
places some request/response descriptions on adjacent rows. Implement
the route paths and payloads above, and document any additional response
fields without breaking the required fields.

## 7. Suggested technical architecture

### 7.1 Backend components

-   **FastAPI application:** REST routes, dependency injection,
    validation, OpenAPI docs.
-   **Domain/service layer:** match rules, innings/over transitions,
    prediction eligibility, scoring, permissions.
-   **Persistence layer:** SQLAlchemy 2.x or SQLModel with PostgreSQL;
    Alembic migrations.
-   **WebSocket manager:** per-match connection registry, replay
    coordination, heartbeats, and bounded outbound queues.
-   **Background workers:** simulator, AI commentary, moderation, and
    innings summary tasks. Use a durable queue such as Redis Queue,
    Celery, Dramatiq, or an equivalent; FastAPI background tasks alone
    are not a durable job system.
-   **Redis:** rate limiting, optional Pub/Sub fan-out, and distributed
    coordination when multiple instances are deployed.
-   **LLM adapter:** provider-independent interface supporting Gemini,
    Groq, OpenRouter, Bedrock, or another configured provider.
-   **Observability:** structured logs, metrics, tracing,
    health/readiness checks.

### 7.2 Recommended event flow

1.  Simulator creates a candidate delivery.
2.  Domain service validates it and assigns the next `seq`
    transactionally.
3.  Delivery is committed to PostgreSQL.
4.  An outbox event is committed in the same transaction.
5.  Publisher reads the outbox and fans out the ball event.
6.  Commentary job is queued independently.
7.  Clients update their score from the authoritative delivery event or
    refreshed match projection.
8.  Reconnecting clients replay persisted deliveries after their last
    processed `seq`.

Use a transactional outbox (or an equivalently reliable design) so a
process crash between database commit and broadcast does not permanently
lose a live event.

### 7.3 Suggested project structure

``` text
backend/
  app/
    main.py
    core/
      config.py
      security.py
      logging.py
    api/
      deps.py
      routes/
        health.py
        auth.py
        matches.py
        predictions.py
        leaderboard.py
        chat.py
        ask.py
        simulate.py
        websocket.py
    models/
      user.py
      match.py
      ball.py
      prediction.py
      chat_message.py
      commentary.py
      outbox_event.py
    schemas/
    repositories/
    services/
      scoring.py
      match_service.py
      prediction_service.py
      chat_service.py
      moderation_service.py
      commentary_service.py
      match_qa_service.py
    workers/
      simulator.py
      commentary_worker.py
      outbox_worker.py
    integrations/
      llm/
        base.py
        provider.py
    tests/
  alembic/
  alembic.ini
  pyproject.toml
  .env.example
```

## 8. Data model

Use PostgreSQL as the recommended source of truth.

  ---------------------------------------------------------------------------------------
  Entity                  Important fields        Notes
  ----------------------- ----------------------- ---------------------------------------
  `users`                 `id`, `email`,          Unique normalized email; role defaults
                          `password_hash`,        to `fan`.
                          `name`, `role`,         
                          `created_at`            

  `matches`               `id`, `status`,         `demo` is a stable match identifier.
                          `home_team`,            
                          `away_team`,            
                          `current_innings`,      
                          `created_at`,           
                          `updated_at`            

  `innings`               `id`, `match_id`,       Unique `(match_id, innings_number)`.
                          `innings_number`,       
                          `batting_team`,         
                          `bowling_team`,         
                          `status`                

  `balls`                 `id`, `match_id`,       Unique `(match_id, seq)`; immutable
                          `innings_number`,       event record.
                          `seq`, `over_number`,   
                          `ball_in_over`,         
                          `batter`, `bowler`,     
                          `runs_batter`,          
                          `extras`, `total_runs`, 
                          `wicket`,               
                          `wicket_type`,          
                          `is_legal`,             
                          `created_at`            

  `predictions`           `id`, `user_id`,        Unique
                          `match_id`, `innings`,  `(user_id, match_id, innings, over)`.
                          `over`, `bucket`,       
                          `points`, `status`,     
                          `created_at`,           
                          `scored_at`             

  `chat_messages`         `id`, `user_id`,        Index `(match_id, created_at)`.
                          `match_id`, `text`,     
                          `moderation_status`,    
                          `created_at`            

  `commentaries`          `id`, `match_id`,       Unique `(match_id, ball_seq)`.
                          `ball_seq`, `text`,     
                          `status`, `created_at`  

  `outbox_events`         `id`, `aggregate_id`,   Reliable event publication.
                          `event_type`,           
                          `payload`,              
                          `created_at`,           
                          `published_at`          

  `innings_summaries`     `id`, `match_id`,       Optional; unique
                          `innings_number`,       `(match_id, innings_number)`.
                          `highlights`,           
                          `created_at`            
  ---------------------------------------------------------------------------------------

Recommended indexes: - `balls(match_id, seq)` unique. -
`predictions(match_id, innings, over)`. -
`predictions(user_id, match_id, innings, over)` unique. -
`chat_messages(match_id, created_at)`. -
`commentaries(match_id, ball_seq)` unique. -
`outbox_events(published_at, created_at)`.

## 9. Non-functional requirements

  -----------------------------------------------------------------------
  Area                                Requirement
  ----------------------------------- -----------------------------------
  Latency                             Target delivery broadcast under 1
                                      second in the demo test
                                      environment.

  Ordering                            Per-match sequence is strictly
                                      increasing; clients process in
                                      sequence order.

  Recovery                            Reconnect replay is complete and
                                      ordered, with no replay/live gap.

  Availability                        AI provider failure must not stop
                                      scoring, persistence, or live
                                      delivery.

  Security                            Password hashing, JWT expiry, role
                                      checks, input validation, rate
                                      limits, secrets in environment
                                      variables.

  Data integrity                      Transactional sequence assignment,
                                      unique constraints, idempotent jobs
                                      and scoring.

  Scalability                         Keep WebSocket manager replaceable
                                      with Redis Pub/Sub for multiple
                                      instances.

  Maintainability                     Typed schemas, service/repository
                                      separation, migrations, API docs,
                                      tests.

  Accessibility                       Keyboard support, semantic
                                      controls, contrast, accessible
                                      status updates.

  Privacy                             Store only necessary user/chat
                                      data; do not log passwords, tokens,
                                      or full sensitive prompts.
  -----------------------------------------------------------------------

## 10. Security and reliability requirements

-   Use short-lived access tokens and secure password hashing.
-   Validate JWT signature, expiry, and role on every protected request.
-   Configure CORS explicitly; do not use wildcard origins with
    credentials in production.
-   Apply request size limits and validation to chat and Ask endpoints.
-   Rate-limit authentication, chat, and expensive AI endpoints.
-   Keep LLM keys and database credentials out of source control.
-   Set timeouts and bounded retries for LLM calls; use exponential
    backoff with jitter.
-   Never trust LLM output as match truth or as executable instructions.
-   Sanitize user-generated text before rendering.
-   Use database transactions and uniqueness constraints to protect
    against duplicate predictions, sequence collisions, and repeated
    scoring.

## 11. Testing and acceptance criteria

### Required automated tests

-   Auth: signup, duplicate email, login, invalid password, token
    expiry, fan/admin permissions.
-   Scoring: normal runs, boundaries between overs, wides, no-balls,
    byes/leg-byes, wickets, innings transition, run rate.
-   Sequence: concurrent delivery creation never duplicates or reorders
    `seq`.
-   WebSocket: initial connection, replay, reconnect, replay/live race,
    disconnect cleanup, slow client.
-   Predictions: valid submission, duplicate, late lock, exact bucket,
    adjacent bucket, non-adjacent bucket, idempotent scoring.
-   Chat: allowed message, 6th message within 10 seconds, abusive
    content returns 422, moderation timeout.
-   AI: commentary failure does not block feed; Q&A refuses unsupported
    data and does not invent values.
-   API contract: exact required paths, body fields, and response keys.
-   UI: mobile layout, keyboard navigation, loading/error/empty/offline
    states.

### Definition of done

-   [ ] All mandatory requirements M1--M7 in the supplied problem
    statement pass.
-   [ ] Required API paths and payloads are implemented.
-   [ ] `demo` continuously generates at least one ball every three
    seconds.
-   [ ] Every ball is persisted and has an increasing sequence number.
-   [ ] A reconnecting client receives all missed balls in order.
-   [ ] Prediction lock and scoring rules are correct and tested.
-   [ ] Chat rate limit and HTTP 422 moderation rejection are tested.
-   [ ] Commentary runs asynchronously and cannot delay the live feed.
-   [ ] Ask the Match is grounded in database facts and refuses
    unsupported questions.
-   [ ] README includes setup, environment variables, migrations, run
    commands, architecture, API examples, and test commands.
-   [ ] `.env.example` is committed; real secrets are not.
-   [ ] Demo script shows two clients, a disconnect/reconnect, a
    prediction, chat moderation, commentary, and a grounded Q&A.

## 12. Delivery plan

1.  **Foundation:** FastAPI setup, configuration, database, migrations,
    auth, role checks.
2.  **Match core:** match/innings/ball models, scoring service,
    simulator, REST feed.
3.  **Realtime correctness:** WebSocket fan-out, sequence replay,
    reconnect race tests.
4.  **Engagement:** predictions, locking, scoring, leaderboard, chat and
    rate limits.
5.  **AI layer:** moderation, async commentary, grounded Ask the Match.
6.  **Polish:** responsive UI, accessibility, observability,
    load/recovery tests, demo and documentation.
7.  **Stretch:** Redis multi-instance fan-out, innings summary,
    PWA/offline, wicket notifications, voice Q&A.

## 13. Assumptions to confirm during implementation

-   The frontend framework is not fixed by the source problem statement;
    this document specifies backend requirements and assumes a separate
    mobile-first web client.
-   The source specifies a demo simulator but does not provide real
    cricket data-provider credentials.
-   The source defines prediction buckets and scoring but not a detailed
    tie-break rule for leaderboard ranks; choose and document one.
-   The source does not define exact ball JSON fields beyond `type` and
    increasing `seq`; publish a stable schema and preserve the required
    fields.
-   The source does not define the exact admin simulation action
    payload; document it and keep the route admin-only.
