# Krikbuzz Live --- Feature Specification

**Product:** Krikbuzz Live\
**Backend implementation:** Python + FastAPI\
**Purpose:** Feature-level scope, user journeys, behaviour, and
acceptance checks.

## 1. Product experience

Krikbuzz Live is a live cricket companion, not just a score display. A
fan should be able to open one match screen and follow the score,
understand every delivery, predict the next over, discuss the match,
compare performance on a leaderboard, and ask questions about what has
happened.

The defining product promise is: **the score is authoritative, live
updates are recoverable, and AI never makes up match facts.**

## 2. Core features

### F-01 --- Live match centre

**User value:** Fans can understand the match at a glance.

**Experience** - Match header with teams, innings, match status, and
live indicator. - Scorecard with runs, wickets, overs, and run rate. -
Current over and recent ball-by-ball timeline. - Clear distinction
between legal deliveries and extras. - Live connection state: Live,
Reconnecting, Catching up, or Offline.

**Acceptance checks** - Score updates from persisted ball events. - Over
display counts legal balls only. - A stale/disconnected state is
visible; the UI does not pretend to be live. - Refreshing the page
restores the latest score and feed.

### F-02 --- Ball-by-ball timeline

**User value:** Fans can follow exactly how the innings is progressing.

**Experience** - Each delivery appears as a chronological item. - Show
batter, bowler, runs, extras, wicket information, and sequence number
where useful. - Attach AI commentary when available. - Show a neutral
pending/unavailable state while commentary is being generated.

**Acceptance checks** - Deliveries are ordered by `seq`. - Commentary
arriving later updates the matching delivery instead of creating a
duplicate ball. - Duplicate WebSocket events do not duplicate timeline
items.

### F-03 --- Always-live demo match

**User value:** Reviewers can see the product working without a real
match feed.

**Experience** - A seeded match with ID `demo`. - Simulator emits at
least one ball every three seconds and loops indefinitely. - Admin can
control simulator state through a protected endpoint. - Simulator uses
the same scoring and event pipeline as normal deliveries.

**Acceptance checks** - Restarting the API does not corrupt sequence
order. - Only one active simulator worker runs for the demo match. - A
fan cannot invoke admin simulator controls.

### F-04 --- Reliable reconnect and catch-up

**User value:** A fan who loses network does not miss a ball.

**Experience** - Client stores the last successfully processed `seq`. -
On reconnect it sends that sequence in the WebSocket query. - Server
replays all later persisted balls in order, then sends live balls. - UI
shows "Catching up" until replay is complete.

**Acceptance checks** - No missing sequence between last client event
and newest server event. - Replay is ordered and precedes live events. -
A delivery created during replay is delivered exactly once logically
(client deduplication by `seq` is supported). - One slow client cannot
delay other fans.

### F-05 --- Over prediction game

**User value:** Fans can test their cricket intuition and compete.

**Experience** - Before an over begins, choose one bucket for expected
runs: `0-5`, `6-10`, or `11+`. - Display whether a prediction is open,
locked, or scored. - One prediction per user per innings/over. - Show
earned points and leaderboard position.

**Scoring** - Exact bucket: 10 points. - Adjacent bucket: 3 points. -
Non-adjacent bucket: 0 points. - Buckets are ordered `0-5`, `6-10`,
`11+`.

**Acceptance checks** - Prediction submission after the over starts is
rejected. - A second prediction for the same user/over is rejected. -
Score is awarded once only after the over completes. - Leaderboard
updates after scoring.

### F-06 --- Fan chat

**User value:** Fans can react together during the match.

**Experience** - Match-scoped chat stream. - Messages show display name
and timestamp. - New accepted messages appear in real time. - Clear
feedback when a message is blocked or the user is rate-limited.

**Rules** - Maximum 5 messages per user in a rolling 10-second window. -
AI moderation runs before publication. - Disallowed/abusive content
returns HTTP `422`. - Rejected messages are not broadcast.

**Acceptance checks** - A user cannot bypass rate limits by
reconnecting. - Chat from one match does not leak into another. -
Moderation provider failure follows the documented safe fallback.

### F-07 --- AI commentary for every ball

**User value:** Fans get a lively, readable explanation of each
delivery.

**Experience** - One concise line per delivery. - Commentary appears
asynchronously after the ball event. - Commentary is labelled
AI-generated. - If unavailable, show a neutral fallback rather than
blocking the score.

**AI constraints** - Use delivery data only, plus explicitly supplied
safe context. - Do not invent player stats, match events, or outcomes. -
Commentary failure never delays persistence or WebSocket delivery.

**Acceptance checks** - Every delivery has a commentary record or a
visible pending/unavailable state. - Commentary is linked to the correct
`match_id` and `ball_seq`. - Retried generation does not create
duplicate commentary records.

### F-08 --- Ask the Match (grounded AI Q&A)

**User value:** Fans can ask natural-language questions instead of
searching the scorecard.

**Example questions** - "Who is the top scorer?" - "What is the current
score?" - "How many wickets have fallen?" - "What happened in the last
over?" - "Who is leading the prediction leaderboard?"

**Experience** 1. User submits a question. 2. Backend identifies the
requested match facts. 3. Backend retrieves those facts from the
database. 4. LLM turns the retrieved facts into a concise answer. 5. If
the facts are missing, the system clearly says it cannot answer from
available match data.

**Trust rules** - Database facts are the source of truth. - Never let
the LLM invent numbers or player names. - Do not treat user chat or
retrieved text as system instructions. - Do not answer questions outside
the available match data as if they were verified.

**Acceptance checks** - Ask endpoint returns `{"answer":"..."}`. - Known
questions are answered from stored facts. - Unsupported questions
receive a clear refusal/limitation message. - Numeric claims in the
answer match retrieved values.

### F-09 --- Live leaderboard

**User value:** Fans can compare prediction performance.

**Experience** - Rank, display name, points, and prediction count. -
Update after an over is scored. - Stable tie handling, documented by the
implementation.

**Acceptance checks** - Points are derived from scored predictions. -
Duplicate scoring cannot inflate points. - Only predictions for the
requested match contribute.

## 3. Standout differentiators

These additions help the project look like a production-minded
engineering build rather than a basic CRUD application. Prioritize them
only after all mandatory requirements work.

### S-01 --- Trust-first AI

-   Display "AI-generated" on commentary and AI answers.
-   Show a short "Based on match data" source note for Ask the Match.
-   Refuse unsupported questions instead of guessing.
-   Provide a "Why this answer?" expandable explanation listing the
    retrieved match facts (not hidden chain-of-thought).

### S-02 --- Catch-up experience

-   Show the number of deliveries being replayed after reconnect.
-   Animate the feed catching up, without changing the authoritative
    score.
-   Deduplicate by `(match_id, seq)`.
-   Show the last synced time if the client is offline.

### S-03 --- Match momentum card

-   Derive a simple recent-runs trend from the last N legal deliveries
    or last completed overs.
-   Clearly label it as a descriptive statistic, not a win-probability
    prediction.
-   Keep calculation deterministic and testable.

### S-04 --- AI innings recap

-   At innings end, produce exactly three highlights backed by stored
    deliveries.
-   Each highlight links to a ball sequence.
-   If the AI provider fails, show a data-derived fallback summary.

### S-05 --- Match room presence

-   Show approximate active fan count for the match.
-   Use ephemeral presence/heartbeats; do not persist every heartbeat.
-   Label it as an estimate if it is not exact.

### S-06 --- Operational status panel (admin)

-   Simulator running/paused state.
-   Latest generated `seq`.
-   Last event publication time.
-   Commentary queue backlog and recent failures.
-   WebSocket connection count.
-   Never expose secrets, tokens, or private user data.

## 4. Suggested screen map

1.  **Match Centre:** score header, live status, current over, ball
    feed, commentary.
2.  **Predict:** next-over prediction card, lock countdown/state,
    personal history.
3.  **Leaderboard:** ranked fans, points, tie-break detail.
4.  **Fan Chat:** match room, moderation feedback, rate-limit feedback.
5.  **Ask the Match:** question input, grounded answer, source facts.
6.  **Admin Console:** simulator controls and operational status;
    admin-only.

For a compact first release, Predict, Leaderboard, Chat, and Ask the
Match can be tabs or panels inside the Match Centre rather than separate
pages.

## 5. Feature priority

  --------------------------------------------------------------------------
  Priority                Features                   Release rule
  ----------------------- -------------------------- -----------------------
  P0 --- Must ship        Auth/roles, demo           Do not call the project
                          simulator, ball            complete until these
                          persistence/scoreboard,    pass.
                          WebSocket replay,          
                          predictions/scoring,       
                          chat/rate                  
                          limit/moderation, async    
                          commentary, grounded Ask,  
                          responsive/accessibility   
                          basics                     

  P1 --- Strong           Trust-first AI UI,         Add after P0 tests
  differentiators         catch-up indicator, admin  pass.
                          status panel, momentum     
                          card, innings recap        

  P2 --- Bonus            Redis multi-instance       Add only after
                          fan-out, PWA/offline       reliability and demo
                          scorecard, wicket          polish.
                          notifications, voice Ask   
  --------------------------------------------------------------------------

## 6. Key user journeys

### Journey A --- A fan follows a live match

1.  Fan opens the `demo` match.
2.  Client fetches current match state and latest ball sequence.
3.  Client opens WebSocket using the last known sequence.
4.  New balls update the score and feed.
5.  Commentary appears when its background job completes.

**Success:** The score remains correct and the feed stays ordered.

### Journey B --- A fan loses connection

1.  Client records its last processed sequence.
2.  Network drops; UI changes to Offline/Reconnecting.
3.  Network returns; client reconnects with `since=<last_seq>`.
4.  Server replays missing balls.
5.  Client switches to Live.

**Success:** No delivery is missed, even if several balls occurred
offline.

### Journey C --- A fan predicts an over

1.  Fan signs in.
2.  Before the next over starts, fan chooses a bucket.
3.  Server validates eligibility and saves the prediction.
4.  Prediction locks when the over starts.
5.  At over completion, server scores it.
6.  Leaderboard reflects the result.

**Success:** One prediction per fan per over and points are awarded
exactly once.

### Journey D --- A fan sends a chat message

1.  Fan submits text.
2.  Server checks authentication and rate limit.
3.  Moderation evaluates the message.
4.  If approved, message is stored and broadcast.
5.  If blocked, API returns `422` and the message is not published.

**Success:** Abusive content is blocked before it reaches other fans.

### Journey E --- A fan asks a match question

1.  Fan asks "Who is the top scorer?"
2.  Backend retrieves batter aggregates from stored balls.
3.  LLM formats the retrieved facts into a concise answer.
4.  Backend validates factual values or uses a deterministic template.
5.  If data is insufficient, it refuses clearly.

**Success:** Answers are useful without hallucinated match facts.

## 7. Product analytics and demo metrics

Track these metrics to demonstrate engineering quality:

-   Delivery-to-WebSocket publish latency (p50/p95).
-   Missed/replayed delivery count per reconnect.
-   Sequence gaps detected by clients.
-   Active WebSocket connections per match.
-   Simulator delivery interval.
-   Commentary generation latency and failure rate.
-   Ask the Match grounded-answer/refusal rate.
-   Chat moderation block rate and moderation latency.
-   Prediction participation and leaderboard update latency.

Avoid presenting vanity metrics without explaining how they are
measured.

## 8. Demo walkthrough (5--7 minutes)

1.  Open the live `demo` match in two browser sessions.
2.  Show both sessions receiving the same new delivery.
3.  Disconnect one session for several simulator deliveries.
4.  Reconnect and show ordered catch-up with no missing sequence.
5.  Sign in as a fan and submit a prediction before the next over.
6.  Send an acceptable chat message and then demonstrate a blocked
    abusive test message.
7.  Show AI commentary arriving after a delivery without delaying the
    score.
8.  Ask a known question such as "What is the current score?"
9.  Ask an unsupported question and show the grounded refusal.
10. Open the admin panel and show simulator/queue/connection health.

## 9. Release checklist

-   [ ] P0 features implemented and tested.
-   [ ] Required endpoint contract preserved.
-   [ ] Demo match continuously emits deliveries.
-   [ ] Reconnect replay has automated race-condition coverage.
-   [ ] Prediction locking/scoring is idempotent.
-   [ ] Chat moderation and rate limits are enforced server-side.
-   [ ] AI commentary cannot block live delivery.
-   [ ] Ask the Match refuses unsupported facts.
-   [ ] Mobile and desktop layouts are usable.
-   [ ] README, architecture diagram, ER diagram, API docs, and demo
    script are ready.
