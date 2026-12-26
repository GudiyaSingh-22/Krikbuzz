const API_BASE_URL = "https://krikbuzz-server-im4x.onrender.com";
const matchId = "demo";
let ws;
let lastSeq = Number(localStorage.getItem("krikbuzz-last-seq") || 0);
let token = localStorage.getItem("krikbuzz-token");
let userName = localStorage.getItem("krikbuzz-user-name") || "";
let currentInnings = 1;
let nextOver = 1;
let predictionTarget = null;
let signUpMode = false;
const seen = new Set();
const recentBalls = new Map();
const ballElements = new Map();

const $ = (id) => document.getElementById(id);

const tabs = [...document.querySelectorAll(".tab")];
const connectionDescriptions = {
  Connecting: "Connecting to live feed",
  "Catching up": "Restoring recent deliveries",
  Live: "Live updates",
  Reconnecting: "Reconnecting to live feed",
  Offline: "Live feed offline",
};

function setConnectionState(state) {
  $("connection").textContent = state;
  $("connection-copy").textContent = connectionDescriptions[state] || state;
}

function activateTab(button) {
  tabs.forEach(tab => {
    const selected = tab === button;
    tab.classList.toggle("active", selected);
    tab.setAttribute("aria-selected", String(selected));
    tab.tabIndex = selected ? 0 : -1;
    $(tab.dataset.tab).classList.toggle("active", selected);
  });
  document.querySelectorAll("[data-panel-link]").forEach(link => {
    if (link.dataset.panelLink === button.dataset.tab) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
}

function activatePanel(panelName) {
  const button = tabs.find(tab => tab.dataset.tab === panelName);
  if (button) activateTab(button);
}

document.querySelectorAll("[data-panel-link]").forEach(link => {
  link.addEventListener("click", event => {
    event.preventDefault();
    activatePanel(link.dataset.panelLink);
  });
});

tabs.forEach((button, index) => {
  button.addEventListener("click", () => activateTab(button));
  button.addEventListener("keydown", event => {
    let nextIndex;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % tabs.length;
    else if (event.key === "ArrowLeft") nextIndex = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = tabs.length - 1;
    else return;
    event.preventDefault();
    tabs[nextIndex].focus();
    activateTab(tabs[nextIndex]);
  });
});

async function refresh() {
  const response = await fetch(`${API_BASE_URL}/api/matches/${matchId}/balls?since=0`);
  if (!response.ok) throw new Error("Unable to load match");
  const data = await response.json();
  renderScore(data.score);
  data.balls.slice(-30).forEach(ball => renderBall(ball, false));
  const serverLatestSeq = data.balls.length ? data.balls[data.balls.length - 1].seq : 0;
  lastSeq = serverLatestSeq < lastSeq ? serverLatestSeq : Math.max(lastSeq, serverLatestSeq);
  localStorage.setItem("krikbuzz-last-seq", String(lastSeq));
}

function renderScore(score) {
  $("home-team").textContent = score.home_team;
  $("away-team").textContent = score.away_team;
  $("innings").textContent = `Innings ${score.innings}`;
  $("runs").textContent = score.runs;
  $("wickets").textContent = score.wickets;
  $("overs").textContent = score.overs;
  $("run-rate").textContent = score.run_rate;
  currentInnings = score.innings;
  nextOver = Math.floor(score.legal_balls / 6) + 1;
  const target = `${currentInnings}/${nextOver}`;
  if (target !== predictionTarget) {
    predictionTarget = target;
    $("prediction-status").textContent = token
      ? `Predict over ${nextOver} for innings ${currentInnings}.`
      : "Sign in to submit a prediction.";
  }
  updateMatchPulse();
}

function renderBall(ball, refreshScore = true) {
  const existing = ballElements.get(ball.seq);
  if (existing) {
    recentBalls.set(ball.seq, ball);
    updateBallCommentary(existing, ball.commentary);
    updateMatchPulse();
    return;
  }
  if (seen.has(ball.seq)) return;
  seen.add(ball.seq);
  recentBalls.set(ball.seq, ball);
  lastSeq = Math.max(lastSeq, ball.seq);
  localStorage.setItem("krikbuzz-last-seq", String(lastSeq));
  const item = document.createElement("article");
  item.className = "ball";
  item.dataset.seq = String(ball.seq);

  const sequence = document.createElement("span");
  sequence.className = "ball-seq";
  sequence.textContent = String(ball.seq);

  const details = document.createElement("div");
  const pairing = document.createElement("div");
  const batter = document.createElement("strong");
  batter.textContent = ball.batter;
  const bowler = document.createElement("span");
  bowler.textContent = ` b ${ball.bowler}`;
  pairing.append(batter, bowler);

  const description = document.createElement("small");
  const deliveryType = ball.is_legal ? "legal" : `extra${ball.extra_type ? ` · ${ball.extra_type}` : ""}`;
  const wicket = ball.wicket ? ` · WICKET (${ball.wicket_type || "wicket"})` : "";
  description.textContent = `${ball.over}.${ball.ball_in_over} · ${deliveryType}${wicket}`;
  const commentary = document.createElement("p");
  commentary.className = "ball-commentary";
  details.append(pairing, description, commentary);

  const outcome = document.createElement("strong");
  outcome.textContent = String(ball.total_runs);
  item.append(sequence, details, outcome);
  updateBallCommentary(item, ball.commentary);
  $("balls").prepend(item);
  ballElements.set(ball.seq, item);
  while ($("balls").children.length > 30) {
    const oldest = $("balls").lastElementChild;
    const oldSeq = Number(oldest.dataset.seq);
    oldest.remove();
    ballElements.delete(oldSeq);
    recentBalls.delete(oldSeq);
  }
  while (recentBalls.size > 30) {
    const oldestSeq = Math.min(...recentBalls.keys());
    recentBalls.delete(oldestSeq);
  }
  updateMatchPulse();
  if (refreshScore) {
    fetch(`${API_BASE_URL}/api/matches/${matchId}/balls?since=${lastSeq}`).then(r => r.ok && r.json()).then(data => data && renderScore(data.score));
  }
}

function updateBallCommentary(item, commentary) {
  const label = document.createElement("strong");
  const text = item.querySelector(".ball-commentary");
  let description;
  if (!commentary || commentary.status === "pending") {
    label.textContent = "AI commentary · pending";
    description = "Commentary is being prepared.";
  } else if (commentary.status === "generated") {
    label.textContent = "AI-generated commentary";
    description = commentary.text;
  } else {
    label.textContent = "Commentary unavailable";
    description = commentary.text || "No commentary is available for this delivery.";
  }
  text.replaceChildren(label, document.createTextNode(description));
}

function updateMatchPulse() {
  const deliveries = [...recentBalls.values()]
    .filter(ball => ball.innings === currentInnings)
    .sort((a, b) => a.seq - b.seq)
    .slice(-6);
  const outcomes = $("momentum-balls");
  outcomes.replaceChildren();

  let runs = 0;
  let wickets = 0;
  deliveries.forEach(ball => {
    runs += ball.total_runs;
    if (ball.wicket) wickets += 1;

    const mark = document.createElement("span");
    mark.className = `momentum-ball${ball.wicket ? " wicket" : ball.total_runs >= 4 ? " boundary" : ""}`;
    mark.textContent = ball.wicket ? "W" : String(ball.total_runs);
    mark.title = `Ball ${ball.seq}: ${ball.total_runs} run${ball.total_runs === 1 ? "" : "s"}${ball.wicket ? ", wicket" : ""}`;
    outcomes.append(mark);
  });

  $("momentum-summary").textContent = deliveries.length
    ? `Last ${deliveries.length} deliveries: ${runs} runs, ${wickets} wicket${wickets === 1 ? "" : "s"}.`
    : "Waiting for deliveries.";
  if (deliveries.length) {
    const latest = deliveries[deliveries.length - 1];
    const result = `${latest.total_runs} run${latest.total_runs === 1 ? "" : "s"}`;
    const wicket = latest.wicket ? `, wicket (${latest.wicket_type || "wicket"})` : "";
    const extra = latest.extra_type ? `, ${latest.extra_type}` : "";
    $("latest-delivery").textContent = `${latest.batter} vs ${latest.bowler}: ${result}${wicket}${extra}.`;
  } else {
    $("latest-delivery").textContent = "Waiting for the next ball.";
  }
}

async function refreshRecentBalls() {
  const since = Math.max(0, lastSeq - 30);
  const response = await fetch(`${API_BASE_URL}/api/matches/${matchId}/balls?since=${since}`);
  if (!response.ok) throw new Error("Unable to refresh recent deliveries");
  const data = await response.json();
  renderScore(data.score);
  data.balls.forEach(ball => renderBall(ball, false));
}

function connect() {
  const wsUrl = new URL("/ws", API_BASE_URL);
  wsUrl.protocol = "wss:";
  wsUrl.searchParams.set("matchId", matchId);
  wsUrl.searchParams.set("since", String(lastSeq));
  ws = new WebSocket(wsUrl);
  setConnectionState("Catching up");
  ws.onopen = () => setConnectionState("Live");
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.type === "ball") renderBall(message);
    if (message.type === "chat") {
      const line = document.createElement("div");
      line.className = "chat-message";
      const author = document.createElement("strong");
      author.textContent = message.display_name;
      const text = document.createElement("span");
      text.textContent = message.text;
      const timestamp = document.createElement("time");
      timestamp.dateTime = message.timestamp;
      timestamp.textContent = new Date(message.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      line.append(author, text, timestamp);
      $("chat-stream").prepend(line);
    }
  };
  ws.onclose = () => {
    setConnectionState("Reconnecting");
    setTimeout(connect, 1500);
  };
  ws.onerror = () => setConnectionState("Offline");
}

async function loadLeaderboard() {
  const response = await fetch(`${API_BASE_URL}/api/matches/${matchId}/leaderboard`);
  if (!response.ok) throw new Error("Unable to load leaderboard");
  const data = await response.json();
  const body = $("leaderboard-body");
  body.replaceChildren();
  data.leaderboard.forEach(row => {
    const tr = document.createElement("tr");
    [row.rank, row.display_name, row.points, row.prediction_count].forEach(value => {
      const cell = document.createElement("td");
      cell.textContent = String(value);
      tr.append(cell);
    });
    body.append(tr);
  });
}

function updateAccountUI() {
  const signedIn = Boolean(token);
  $("account-button").textContent = signedIn ? userName || "Fan account" : "Sign in";
  $("signout-button").hidden = !signedIn;
  $("prediction-account-hint").hidden = signedIn;
  $("auth-form").hidden = signedIn;
  $("auth-mode-toggle").hidden = signedIn;
  $("account-signed-in").hidden = !signedIn;
  if (signedIn) $("account-signed-in").textContent = `Signed in as ${userName || "Fan"}. Your predictions and chat messages use this account.`;
}

function setAuthMode(signUp) {
  signUpMode = signUp;
  $("name-field").hidden = !signUpMode;
  $("auth-title").textContent = signUpMode ? "Create your fan account" : "Sign in to Krikbuzz";
  $("auth-submit").textContent = signUpMode ? "Create account" : "Sign in";
  $("auth-mode-toggle").textContent = signUpMode ? "Already a member? Sign in" : "New here? Create an account";
  $("auth-password").autocomplete = signUpMode ? "new-password" : "current-password";
  $("auth-feedback").textContent = "";
}

function openAccountDialog() {
  $("auth-feedback").textContent = "";
  updateAccountUI();
  $("account-dialog").showModal();
}

$("account-button").addEventListener("click", openAccountDialog);
$("account-close").addEventListener("click", () => $("account-dialog").close());
$("auth-mode-toggle").addEventListener("click", () => setAuthMode(!signUpMode));

$("signout-button").addEventListener("click", () => {
  localStorage.removeItem("krikbuzz-token");
  localStorage.removeItem("krikbuzz-user-name");
  token = null;
  userName = "";
  updateAccountUI();
  setAuthMode(false);
  $("prediction-status").textContent = "Sign in to submit a prediction.";
  $("chat-feedback").textContent = "You have signed out.";
});

$("auth-form").addEventListener("submit", async event => {
  event.preventDefault();
  const endpoint = signUpMode ? "signup" : "login";
  const payload = {
    email: $("auth-email").value.trim(),
    password: $("auth-password").value,
  };
  if (signUpMode && $("auth-name").value.trim()) payload.name = $("auth-name").value.trim();

  let response;
  try {
    response = await fetch(`${API_BASE_URL}/api/auth/${endpoint}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch (error) {
    console.error("Authentication request failed", error);
    $("auth-feedback").textContent = "Could not reach the server. Try again.";
    return;
  }

  const data = await response.json();
  if (!response.ok) {
    $("auth-feedback").textContent = typeof data.detail === "string"
      ? data.detail
      : "Check your email and password, then try again.";
    return;
  }

  token = data.token;
  userName = data.user.name;
  localStorage.setItem("krikbuzz-token", token);
  localStorage.setItem("krikbuzz-user-name", userName);
  updateAccountUI();
  $("account-dialog").close();
  $("prediction-status").textContent = `Signed in. Predict over ${nextOver} for innings ${currentInnings}.`;
  $("chat-feedback").textContent = "Signed in. You can now join the chat.";
});

document.querySelectorAll(".buckets button").forEach(button => button.addEventListener("click", async () => {
  if (!token) {
    $("prediction-status").textContent = "Sign in to submit a prediction.";
    openAccountDialog();
    return;
  }
  try {
    const response = await fetch(`${API_BASE_URL}/api/matches/${matchId}/predictions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${token}` },
      body: JSON.stringify({ innings: currentInnings, over: nextOver, bucket: button.dataset.bucket }),
    });
    const data = await response.json();
    $("prediction-status").textContent = response.ok
      ? `Prediction saved: ${data.bucket} runs for over ${data.over}.`
      : typeof data.detail === "string" ? data.detail : "Could not save this prediction.";
  } catch (error) {
    console.error("Prediction request failed", error);
    $("prediction-status").textContent = "Could not reach the server. Your prediction was not saved.";
  }
}));

$("chat-form").addEventListener("submit", async event => {
  event.preventDefault();
  if (!token) {
    $("chat-feedback").textContent = "Sign in to chat.";
    openAccountDialog();
    return;
  }
  try {
    const response = await fetch(`${API_BASE_URL}/api/matches/${matchId}/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${token}` },
      body: JSON.stringify({ text: $("chat-text").value }),
    });
    const data = await response.json();
    if (response.ok) {
      $("chat-feedback").textContent = "Message sent.";
      $("chat-text").value = "";
    } else {
      const detail = data.detail;
      $("chat-feedback").textContent = typeof detail === "string"
        ? detail
        : detail && typeof detail.message === "string" ? detail.message : "Message was not sent.";
    }
  } catch (error) {
    console.error("Chat request failed", error);
    $("chat-feedback").textContent = "Could not reach the server. Your message was not sent.";
  }
});

$("ask-form").addEventListener("submit", async event => {
  event.preventDefault();
  try {
    const response = await fetch(`${API_BASE_URL}/api/matches/${matchId}/ask`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: $("question").value }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(typeof data.detail === "string" ? data.detail : "Unable to answer this question.");

    const answer = $("answer");
    const heading = document.createElement("strong");
    heading.textContent = data.grounded ? "Answer based on match data" : "Match data unavailable";
    const paragraph = document.createElement("p");
    paragraph.textContent = data.answer;
    const source = document.createElement("small");
    source.textContent = data.source_note || "Based on match data";
    answer.replaceChildren(heading, paragraph, source);

    const facts = $("answer-facts");
    facts.replaceChildren();
    (data.source_facts || []).forEach(fact => {
      const item = document.createElement("li");
      item.textContent = fact;
      facts.append(item);
    });
    $("answer-sources").hidden = facts.children.length === 0;
    $("answer-sources").open = false;
  } catch (error) {
    console.error("Match question failed", error);
    $("answer").textContent = error.message || "Could not reach the server. Try again.";
    $("answer-sources").hidden = true;
  }
});

updateAccountUI();
setAuthMode(false);
refresh()
  .catch(() => setConnectionState("Offline"))
  .finally(connect);
loadLeaderboard().catch(error => console.error("Leaderboard refresh failed", error));
setInterval(() => loadLeaderboard().catch(error => console.error("Leaderboard refresh failed", error)), 5000);
setInterval(() => refreshRecentBalls().catch(error => console.error("Recent delivery refresh failed", error)), 5000);
