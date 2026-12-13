/**
 * The live dashboard: one HTML page and one script, served by the
 * matchmaker itself (no build step, no external requests). It polls
 * `/stats`; when the server has a METRICS_TOKEN, open
 * `/dashboard#token=<token>` and the page sends it as a bearer token.
 */
export const DASHBOARD_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>tickback matchmaker</title>
<style>
  :root { color-scheme: dark; --bg: #16141c; --panel: #211e2a; --line: #34303f; --text: #f1edf5; --muted: #a59fb1; --ok: #2fc9d6; --warn: #ffd166; --bad: #ff6b6b; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 15px/1.45 system-ui, sans-serif; background: var(--bg); color: var(--text); }
  header { display: flex; gap: 12px; align-items: baseline; padding: 14px 20px; border-bottom: 1px solid var(--line); }
  header strong { font-size: 18px; }
  header span { color: var(--muted); }
  #status[data-kind="bad"] { color: var(--bad); }
  main { display: grid; gap: 16px; padding: 20px; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); }
  section { background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 14px 16px; }
  h2 { margin: 0 0 10px; font-size: 13px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; color: var(--muted); }
  .big { display: flex; gap: 24px; }
  .big div { display: grid; }
  .big b { font-size: 32px; font-variant-numeric: tabular-nums; }
  .big small { color: var(--muted); }
  table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
  td, th { text-align: left; padding: 4px 10px 4px 0; border-bottom: 1px solid var(--line); }
  th { color: var(--muted); font-weight: 500; }
  td:last-child, th:last-child { text-align: right; padding-right: 0; }
  td.empty { text-align: left; }
  .reason-verified, .reason-forfeit { color: var(--ok); }
  .reason-void { color: var(--bad); }
  .reason-left, .reason-timeout { color: var(--warn); }
  svg { width: 100%; height: 80px; display: block; }
  .empty { color: var(--muted); }
</style>
</head>
<body>
<header><strong>tickback matchmaker</strong><span id="version"></span><span id="status" role="status" aria-live="polite">connecting…</span></header>
<main>
  <section aria-labelledby="now-h"><h2 id="now-h">Right now</h2>
    <div class="big">
      <div><b id="online">–</b><small>players online</small></div>
      <div><b id="matches">–</b><small>matches in progress</small></div>
      <div><b id="parties">–</b><small>parties</small></div>
    </div>
  </section>
  <section aria-labelledby="hist-h"><h2 id="hist-h">Players online, last 10 minutes</h2>
    <svg id="history" viewBox="0 0 300 80" preserveAspectRatio="none" role="img" aria-label="Players online over time"><polyline id="line" fill="none" stroke="#2fc9d6" stroke-width="2" points=""/></svg>
  </section>
  <section aria-labelledby="q-h"><h2 id="q-h">Queues</h2>
    <table><thead><tr><th>Mode</th><th>Waiting</th></tr></thead><tbody id="queues"></tbody></table>
  </section>
  <section aria-labelledby="r-h"><h2 id="r-h">Recent matches</h2>
    <table><thead><tr><th>When</th><th>Mode</th><th>Outcome</th><th>Length</th></tr></thead><tbody id="recent"></tbody></table>
  </section>
</main>
<script src="/dashboard.js" defer></script>
</body>
</html>
`;

export const DASHBOARD_JS = `'use strict';
const token = new URLSearchParams(location.hash.slice(1)).get('token');
const $ = (id) => document.getElementById(id);
const history = [];
const cell = (text, cls, span) => { const td = document.createElement('td'); td.textContent = text; if (cls) td.className = cls; if (span) td.colSpan = span; return td; };
const row = (cells) => { const tr = document.createElement('tr'); tr.append(...cells); return tr; };
const ago = (t) => { const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 60 ? s + ' s ago' : Math.round(s / 60) + ' min ago'; };
const length = (s) => (s < 60 ? s + ' s' : Math.floor(s / 60) + ' min ' + (s % 60) + ' s');

async function refresh() {
  try {
    const res = await fetch('/stats', { headers: token ? { authorization: 'Bearer ' + token } : {}, cache: 'no-store' });
    if (res.status === 401) throw new Error('This matchmaker needs a token: open /dashboard#token=…');
    if (!res.ok) throw new Error('The matchmaker answered ' + res.status);
    const s = await res.json();
    $('status').textContent = 'live · updated ' + new Date().toLocaleTimeString();
    $('status').dataset.kind = 'ok';
    $('version').textContent = 'version ' + s.version;
    $('online').textContent = s.online;
    $('matches').textContent = s.matches;
    $('parties').textContent = s.parties;
    $('queues').replaceChildren(...s.queues.map((q) => row([cell(q.mode), cell(String(q.size))])));
    $('recent').replaceChildren(
      ...(s.recent.length
        ? s.recent.slice(0, 15).map((m) => row([cell(ago(m.at)), cell(m.mode), cell(m.reason, 'reason-' + m.reason), cell(length(m.seconds))]))
        : [row([cell('No matches yet.', 'empty', 4)])]),
    );
    history.push(s.online);
    if (history.length > 300) history.shift();
    const max = Math.max(1, ...history);
    // Newest point on the right edge, one point per refresh.
    const start = 300 - (history.length - 1);
    $('line').setAttribute('points', history.map((v, i) => start + i + ',' + (78 - (v / max) * 74)).join(' '));
  } catch (error) {
    $('status').textContent = error.message;
    $('status').dataset.kind = 'bad';
  }
}
refresh();
setInterval(refresh, 2000);
`;
