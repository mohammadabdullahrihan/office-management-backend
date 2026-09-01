/**
 * GET / — a small human-facing status page, purely so visiting the API's
 * root URL (in a browser, or when checking a fresh deploy) shows something
 * reassuring instead of a bare 404 from notFoundHandler. Everything here is
 * cosmetic: it reads live data from /api/health (already existed) and
 * renders it, nothing it shows is itself a source of truth. Self-contained
 * (no external fonts/scripts) so it renders identically offline, in a
 * sandboxed preview, or on a fresh Vercel deploy with no other assets around.
 */
export function renderStatusPage(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Fieldwise API</title>
<style>
  :root {
    --bg: #f7f7f5;
    --surface: #ffffff;
    --border: #e9e9e7;
    --text: #37352f;
    --text-muted: #787774;
    --accent: #2383e2;
    --good: #2f9e44;
    --good-bg: #ebfbee;
    --bad: #e03131;
    --bad-bg: #fff5f5;
    --mono: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
    --sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, Helvetica, Arial, sans-serif;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #191919;
      --surface: #202020;
      --border: #2f2f2f;
      --text: #e9e9e7;
      --text-muted: #9b9b98;
      --good-bg: #0f2a17;
      --bad-bg: #2e1414;
    }
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    min-height: 100vh;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--bg);
    color: var(--text);
    font-family: var(--sans);
    padding: 24px;
  }
  .card {
    width: 100%;
    max-width: 480px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 14px;
    padding: 32px;
    box-shadow: 0 1px 2px rgba(0,0,0,0.04), 0 8px 24px rgba(0,0,0,0.05);
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-bottom: 24px;
  }
  .brand-mark {
    width: 32px;
    height: 32px;
    border-radius: 8px;
    background: var(--accent);
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .brand-name {
    font-size: 15px;
    font-weight: 600;
    letter-spacing: -0.01em;
  }
  .brand-sub {
    font-size: 12px;
    color: var(--text-muted);
  }
  .status-row {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 14px 16px;
    border-radius: 10px;
    background: var(--good-bg);
    margin-bottom: 20px;
    transition: background 0.2s ease;
  }
  .status-row.is-down { background: var(--bad-bg); }
  .dot {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: var(--good);
    flex-shrink: 0;
    box-shadow: 0 0 0 0 rgba(47, 158, 68, 0.5);
    animation: pulse 2s infinite;
  }
  .status-row.is-down .dot {
    background: var(--bad);
    box-shadow: 0 0 0 0 rgba(224, 49, 49, 0.5);
    animation: none;
  }
  @keyframes pulse {
    0% { box-shadow: 0 0 0 0 rgba(47, 158, 68, 0.45); }
    70% { box-shadow: 0 0 0 8px rgba(47, 158, 68, 0); }
    100% { box-shadow: 0 0 0 0 rgba(47, 158, 68, 0); }
  }
  .status-text { font-size: 14px; font-weight: 500; }
  .status-text small {
    display: block;
    font-weight: 400;
    color: var(--text-muted);
    margin-top: 1px;
  }
  .grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 1px;
    background: var(--border);
    border: 1px solid var(--border);
    border-radius: 10px;
    overflow: hidden;
  }
  .stat {
    background: var(--surface);
    padding: 12px 14px;
  }
  .stat-label {
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--text-muted);
    margin-bottom: 4px;
  }
  .stat-value {
    font-family: var(--mono);
    font-size: 13px;
    font-weight: 500;
  }
  .stat-value.good { color: var(--good); }
  .stat-value.bad { color: var(--bad); }
  footer {
    margin-top: 20px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 12px;
    color: var(--text-muted);
  }
  footer a {
    color: var(--accent);
    text-decoration: none;
  }
  footer a:hover { text-decoration: underline; }
</style>
</head>
<body>
  <div class="card">
    <div class="brand">
      <div class="brand-mark" aria-hidden="true">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
          <path d="M4 21V9.5L12 4l8 5.5V21" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          <path d="M9 21v-7h6v7" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      </div>
      <div>
        <div class="brand-name">Fieldwise API</div>
        <div class="brand-sub">real-estate field-team backend</div>
      </div>
    </div>

    <div class="status-row" id="statusRow">
      <div class="dot" id="statusDot"></div>
      <div class="status-text">
        <span id="statusHeadline">Checking server…</span>
        <small id="statusSub">contacting /api/health</small>
      </div>
    </div>

    <div class="grid">
      <div class="stat">
        <div class="stat-label">Database</div>
        <div class="stat-value" id="dbValue">—</div>
      </div>
      <div class="stat">
        <div class="stat-label">Environment</div>
        <div class="stat-value" id="envValue">—</div>
      </div>
      <div class="stat">
        <div class="stat-label">Uptime</div>
        <div class="stat-value" id="uptimeValue">—</div>
      </div>
      <div class="stat">
        <div class="stat-label">Server time</div>
        <div class="stat-value" id="timeValue">—</div>
      </div>
    </div>

    <footer>
      <span>Fieldwise</span>
      <a href="/api/health" target="_blank" rel="noopener">raw health JSON →</a>
    </footer>
  </div>

  <script>
    function formatUptime(seconds) {
      if (typeof seconds !== 'number' || !isFinite(seconds)) return '—';
      var d = Math.floor(seconds / 86400);
      var h = Math.floor((seconds % 86400) / 3600);
      var m = Math.floor((seconds % 3600) / 60);
      var s = Math.floor(seconds % 60);
      var parts = [];
      if (d) parts.push(d + 'd');
      if (h || d) parts.push(h + 'h');
      if (m || h || d) parts.push(m + 'm');
      parts.push(s + 's');
      return parts.join(' ');
    }

    async function refresh() {
      var row = document.getElementById('statusRow');
      var dot = document.getElementById('statusDot');
      var headline = document.getElementById('statusHeadline');
      var sub = document.getElementById('statusSub');
      var dbValue = document.getElementById('dbValue');
      var envValue = document.getElementById('envValue');
      var uptimeValue = document.getElementById('uptimeValue');
      var timeValue = document.getElementById('timeValue');

      try {
        var res = await fetch('/api/health', { cache: 'no-store' });
        var json = await res.json();
        var data = json.data || {};

        row.classList.remove('is-down');
        headline.textContent = 'Server is running';
        sub.textContent = 'responding normally';

        dbValue.textContent = data.dbConnected ? 'Connected' : 'Not connected';
        dbValue.className = 'stat-value ' + (data.dbConnected ? 'good' : 'bad');

        envValue.textContent = data.env || '—';
        uptimeValue.textContent = formatUptime(data.uptimeSeconds);
        timeValue.textContent = data.timestamp ? new Date(data.timestamp).toLocaleTimeString() : '—';
      } catch (err) {
        row.classList.add('is-down');
        headline.textContent = 'Server unreachable';
        sub.textContent = 'no response from /api/health';
        dbValue.textContent = '—';
        dbValue.className = 'stat-value';
        envValue.textContent = '—';
        uptimeValue.textContent = '—';
        timeValue.textContent = '—';
      }
    }

    refresh();
    setInterval(refresh, 5000);
  </script>
</body>
</html>`;
}
