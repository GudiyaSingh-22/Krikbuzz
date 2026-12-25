const matchId = "demo";
let ws;
let lastSeq = Number(localStorage.getItem("krikbuzz-last-seq") || 0);
let token = localStorage.getItem("krikbuzz-token");
let currentInnings = 1;
let nextOver = 1;
const seen = new Set();

const $ = (id) => document.getElementById(id);

const tabs = [...document.querySelectorAll(".tab")];

function activateTab(button) {
  tabs.forEach(tab => {
    const selected = tab === button;
    tab.classList.toggle("active", selected);
    tab.setAttribute("aria-selected", String(selected));
    tab.tabIndex = selected ? 0 : -1;
    $(tab.dataset.tab).classList.toggle("active", selected);
  });
}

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
  const response = await fetch(`/api/matches/${matchId}/balls?since=0`);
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
  $("prediction-status").textContent = `Predict over ${nextOver} for innings ${currentInnings}.`;
}

function renderBall(ball, refreshScore = true) {
  if (seen.has(ball.seq)) return;
  seen.add(ball.seq);
  lastSeq = Math.max(lastSeq, ball.seq);
  localStorage.setItem("krikbuzz-last-seq", String(lastSeq));
  const item = document.createElement("article");
  item.className = "ball";
  const extra = ball.extra_type ? ` · ${ball.extra_type}` : "";
  const wicket = ball.wicket ? ` · WICKET (${ball.wicket_type})` : "";
  item.innerHTML = `<span class="ball-seq">${ball.seq}</span><div><strong>${ball.batter}</strong> b <span>${ball.bowler}</span><br><small>${ball.over}.${ball.ball_in_over} · ${ball.is_legal ? "legal" : "extra"}${extra}${wicket}</small></div><strong>${ball.total_runs}</strong>`;
  $("balls").prepend(item);
  while ($("balls").children.length > 30) $("balls").lastElementChild.remove();
  if (refreshScore) {
    fetch(`/api/matches/${matchId}/balls?since=${lastSeq}`).then(r => r.ok && r.json()).then(data => data && renderScore(data.score));
  }
}

function connect() {
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  ws = new WebSocket(`${protocol}//${location.host}/ws?matchId=${matchId}&since=${lastSeq}`);
  $("connection").textContent = "Catching up";
  ws.onopen = () => $("connection").textContent = "Live";
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.type === "ball") renderBall(message);
    if (message.type === "chat") {
      const line = document.createElement("div");
      line.className = "chat-message";
      line.textContent = `${message.display_name}: ${message.text}`;
      $("chat-stream").prepend(line);
    }
  };
  ws.onclose = () => {
    $("connection").textContent = "Reconnecting";
    setTimeout(connect, 1500);
  };
  ws.onerror = () => $("connection").textContent = "Offline";
}

async function loadLeaderboard() {
  const response = await fetch(`/api/matches/${matchId}/leaderboard`);
  if (!response.ok) return;
  const data = await response.json();
  $("leaderboard-body").innerHTML = data.leaderboard.map(row =>
    `<tr><td>${row.rank}</td><td>${row.display_name}</td><td>${row.points}</td><td>${row.prediction_count}</td></tr>`).join("");
}

document.querySelectorAll(".buckets button").forEach(button => button.addEventListener("click", async () => {
  if (!token) { $("prediction-status").textContent = "Sign in to submit a prediction."; return; }
  const response = await fetch(`/api/matches/${matchId}/predictions`, {
    method:"POST",
    headers:{ "Content-Type":"application/json","Authorization":`Bearer ${token}` },
    body: JSON.stringify({ innings: currentInnings, over: nextOver, bucket:button.dataset.bucket })
  });
  $("prediction-status").textContent = response.ok ? "Prediction submitted." : await response.text();
}));

$("chat-form").addEventListener("submit", async event => {
  event.preventDefault();
  if (!token) { $("chat-feedback").textContent = "Sign in to chat."; return; }
  const response = await fetch(`/api/matches/${matchId}/chat`, {
    method:"POST", headers:{ "Content-Type":"application/json","Authorization":`Bearer ${token}` },
    body:JSON.stringify({text:$("chat-text").value})
  });
  $("chat-feedback").textContent = response.ok ? "Message sent." : await response.text();
  if (response.ok) $("chat-text").value = "";
});

$("ask-form").addEventListener("submit", async event => {
  event.preventDefault();
  const response = await fetch(`/api/matches/${matchId}/ask`, {
    method:"POST",
    headers:{ "Content-Type":"application/json" },
    body:JSON.stringify({question:$("question").value})
  });
  const data = await response.json();
  $("answer").innerHTML = `<strong>AI-generated answer</strong><p>${data.answer}</p><small>${data.source_note || ""}</small>`;
});

refresh()
  .catch(() => $("connection").textContent = "Offline")
  .finally(connect);
loadLeaderboard();
setInterval(loadLeaderboard, 5000);
