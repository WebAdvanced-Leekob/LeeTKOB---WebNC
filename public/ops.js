(() => {
  const state = {
    token: sessionStorage.getItem('leetkob_obs_token') || '',
    timer: null,
  };

  const $ = (id) => document.getElementById(id);

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showError(msg) {
    const el = $('errorBanner');
    el.textContent = msg;
    el.classList.remove('hidden');
  }

  function clearError() {
    $('errorBanner').classList.add('hidden');
  }

  async function api(path) {
    const res = await fetch(path, {
      headers: { Authorization: `Bearer ${state.token}` },
    });
    const payload = await res.json();
    if (!res.ok) {
      throw new Error(payload.detail || payload.title || `HTTP ${res.status}`);
    }
    return payload;
  }

  async function loadVersion() {
    try {
      const v = await fetch('/version').then((r) => r.json());
      $('versionFooter').textContent =
        `Version: ${v.shortCommit} (${v.version})`;
    } catch {
      $('versionFooter').textContent = 'Version: unavailable';
    }
  }

  // Last 30 minutes, one row per minute (newest first); empty minutes hidden.
  function renderSeries(rows) {
    const body = $('seriesBody');
    if (!body) return;
    const active = rows
      .filter(
        (r) =>
          r.requests ||
          r.judged ||
          r.maxQueueDepth ||
          r.maxOldestUnfinishedAgeMs
      )
      .reverse();
    const peak = Math.max(1, ...active.map((r) => r.requests));
    body.innerHTML =
      active.length === 0
        ? '<tr><td colspan="7" class="muted">Chưa có dữ liệu trong 30 phút qua.</td></tr>'
        : active
            .map(
              (r) => `<tr>
                <td>${escapeHtml(new Date(r.minute).toLocaleTimeString())}</td>
                <td><span class="series-bar" style="width:${Math.round((r.requests / peak) * 80)}px"></span> ${escapeHtml(r.requests)}</td>
                <td>${escapeHtml(r.errors5xx)} / ${escapeHtml(r.errors4xx)}</td>
                <td>${escapeHtml(r.maxQueueDepth)}</td>
                <td>${escapeHtml(Math.round(r.maxOldestUnfinishedAgeMs / 1000))}s</td>
                <td>${escapeHtml(r.judged)}</td>
                <td>${escapeHtml(Math.round(r.maxResultLatencyMs / 1000))}s${r.sloBreaches ? ` (${escapeHtml(r.sloBreaches)} over SLO)` : ''}</td>
              </tr>`
            )
            .join('');
  }

  async function loadSummary() {
    const s = await api('/api/v1/obs/summary');
    $('sloBadge').textContent = s.slo.status;
    $('sloBadge').className = `badge badge-${s.slo.status}`;
    $('sloDescription').textContent =
      `SLO: ${s.slo.description} · Compliance: ${s.slo.observedCompliancePct}% (target ${s.slo.targetCompliancePct}%)`;

    $('kpiRpm').textContent = `${s.http.requestsPerMinute}/min`;
    // 5xx is the error rate; 4xx (refused requests) is shown apart.
    $('kpiErrors').textContent =
      `5xx: ${s.http.errorCount5xx} (${s.http.errorRatePct}%) · last 5 min ${s.http.last5m.errors5xx}/${s.http.last5m.requests} · 4xx: ${s.http.errorCount4xx}`;
    $('kpiQueueDepth').textContent = String(s.queue.depth);
    $('kpiOldestJob').textContent =
      `oldest queued: ${Math.round(s.queue.oldestQueuedAgeMs / 1000)}s · oldest unfinished: ${Math.round(s.queue.oldestUnfinishedAgeMs / 1000)}s`;
    renderSeries(s.timeseries || []);
    $('kpiJudgeP95').textContent = `p95: ${s.judge.p95Ms}ms`;
    $('kpiJudgeP50').textContent =
      `p50: ${s.judge.p50Ms}ms · ${s.judge.completedCount} done`;
    $('kpiModelCalls').textContent = String(s.model.calls);
    $('kpiModelHealth').textContent =
      `${s.model.errors} err · ${s.model.timeouts} timeout · ${s.model.avgLatencyMs}ms avg`;
    $('kpiUnsurePct').textContent = `${s.verdicts.unsureSharePct}%`;
    $('kpiUnsureCount').textContent =
      `${s.verdicts.unsure} / ${s.verdicts.total} verdicts`;

    $('kpiSpend').textContent = `$${s.model.spendUsd.toFixed(4)}`;
    if (s.model.costCapUsd !== null) {
      const pct = Math.min(100, s.model.spendPctOfCap || 0);
      $('spendBar').style.width = `${pct}%`;
      $('spendBar').style.background =
        pct >= 90 ? '#ef4444' : pct >= 70 ? '#f59e0b' : '#22c55e';
      $('kpiSpendCap').textContent =
        `cap: $${s.model.costCapUsd.toFixed(2)} (${s.model.spendPctOfCap}%)`;
    } else {
      $('spendBar').style.width = '0%';
      $('kpiSpendCap').textContent = 'cap: unset';
    }
  }

  async function loadAlerts() {
    const data = await api('/api/v1/obs/alerts');
    const items = data.items || [];
    $('alertCountBadge').textContent = `${items.length} fired`;
    const box = $('alertsList');
    box.innerHTML = '';
    if (items.length === 0) {
      box.innerHTML = '<div class="muted">No alerts fired yet.</div>';
      return;
    }
    for (const a of items) {
      const row = document.createElement('div');
      row.className = 'alert-row';
      row.innerHTML = `
        <div><strong>${escapeHtml(a.rule)}</strong> <span class="badge badge-${escapeHtml(a.status)}">${escapeHtml(a.status)}</span> <span class="muted">${escapeHtml(a.time)}</span></div>
        <div>${escapeHtml(a.message)}</div>
        ${a.relatedId ? `<div class="muted">id: <code>${escapeHtml(a.relatedId)}</code></div>` : ''}
      `;
      box.appendChild(row);
    }
  }

  async function loadTraceDetail(traceId) {
    const detail = $('traceDetail');
    try {
      const data = await api(
        `/api/v1/obs/traces/${encodeURIComponent(traceId)}`
      );
      const spans = data.spans || [];
      if (spans.length === 0) {
        detail.classList.add('hidden');
        return;
      }
      const minStart = Math.min(...spans.map((s) => Date.parse(s.startTime)));
      const maxEnd = Math.max(
        minStart + 1,
        ...spans.map((s) => Date.parse(s.endTime))
      );
      const totalMs = Math.max(1, maxEnd - minStart);

      detail.innerHTML = `
        <div class="section-head">
          <strong>Trace: <code>${data.traceId}</code></strong>
          <span class="muted">Total span window: ${totalMs}ms</span>
        </div>
        ${spans
          .map((sp) => {
            const leftPct =
              ((Date.parse(sp.startTime) - minStart) / totalMs) * 100;
            const widthPct = Math.max(
              1.5,
              ((Date.parse(sp.endTime) - Date.parse(sp.startTime)) / totalMs) *
                100
            );
            const attrs = sp.attributes
              ? Object.entries(sp.attributes)
                  .map(([k, v]) => `${k}=${v}`)
                  .join(' · ')
              : '';
            return `
              <div class="span-row">
                <div class="span-meta">
                  <span><strong>${escapeHtml(sp.name)}</strong> <span class="muted">(${escapeHtml(sp.service)})</span></span>
                  <span>${escapeHtml(sp.durationMs)}ms <span class="badge badge-${escapeHtml(sp.status)}">${escapeHtml(sp.status)}</span></span>
                </div>
                <div class="span-track">
                  <div class="span-bar ${sp.status === 'error' ? 'is-error' : ''}" style="left:${leftPct}%;width:${widthPct}%"></div>
                </div>
                ${attrs ? `<div class="muted" style="font-size:0.76rem;margin-top:2px;">${escapeHtml(attrs)}</div>` : ''}
              </div>
            `;
          })
          .join('')}
      `;
      detail.classList.remove('hidden');
    } catch (err) {
      showError(err.message);
    }
  }

  async function loadTraces() {
    const data = await api('/api/v1/obs/traces?limit=25');
    const items = data.items || [];
    const list = $('traceList');
    list.innerHTML = '';
    if (items.length === 0) {
      list.innerHTML = '<div class="muted">No traces recorded yet.</div>';
      return;
    }
    for (const tr of items) {
      const el = document.createElement('div');
      el.className = 'trace-item';
      el.innerHTML = `
        <span><code>${tr.traceId}</code> · ${tr.spanCount} spans · <span class="muted">${tr.services.join(', ')}</span></span>
        <span>${tr.totalDurationMs}ms ${tr.hasError ? '<span class="badge badge-error">error</span>' : ''}</span>
      `;
      el.addEventListener('click', () => {
        $('traceSearchInput').value = tr.traceId;
        void loadTraceDetail(tr.traceId);
      });
      list.appendChild(el);
    }
  }

  async function loadLogs() {
    const id = $('logIdInput').value.trim();
    const level = $('logLevelInput').value;
    const params = new URLSearchParams({ limit: '100' });
    if (id) params.set('id', id);
    if (level) params.set('level', level);

    const data = await api(`/api/v1/obs/logs?${params.toString()}`);
    const body = $('logsBody');
    body.innerHTML = '';
    const items = data.items || [];
    if (items.length === 0) {
      body.innerHTML =
        '<tr><td colspan="5" class="muted">No matching logs.</td></tr>';
      return;
    }
    for (const entry of items) {
      const tr = document.createElement('tr');
      const meta = entry.meta
        ? ` <span class="muted">${escapeHtml(JSON.stringify(entry.meta))}</span>`
        : '';
      tr.innerHTML = `
        <td>${escapeHtml(entry.time)}</td>
        <td><span class="badge badge-${escapeHtml(entry.level)}">${escapeHtml(entry.level)}</span></td>
        <td>${escapeHtml(entry.service)}</td>
        <td><code>${escapeHtml(entry.id)}</code></td>
        <td>${escapeHtml(entry.message)}${meta}</td>
      `;
      body.appendChild(tr);
    }
  }

  async function refreshAll() {
    try {
      clearError();
      await Promise.all([
        loadSummary(),
        loadAlerts(),
        loadTraces(),
        loadLogs(),
      ]);
    } catch (err) {
      showError(err.message);
    }
  }

  function startAutoRefresh() {
    if (state.timer) clearInterval(state.timer);
    if ($('autoRefreshToggle').checked) {
      state.timer = setInterval(() => void refreshAll(), 5000);
    }
  }

  async function openDashboard() {
    try {
      clearError();
      await api('/api/v1/obs/summary');
      $('authCard').classList.add('hidden');
      $('dashboard').classList.remove('hidden');
      $('refreshBtn').classList.remove('hidden');
      $('logoutBtn').classList.remove('hidden');
      $('autoRefreshWrap').classList.remove('hidden');
      await refreshAll();
      startAutoRefresh();
    } catch (err) {
      showError(`Access denied: ${err.message}`);
      state.token = '';
      sessionStorage.removeItem('leetkob_obs_token');
    }
  }

  $('authForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    state.token = $('obsTokenInput').value.trim();
    sessionStorage.setItem('leetkob_obs_token', state.token);
    await openDashboard();
  });

  $('logoutBtn').addEventListener('click', () => {
    if (state.timer) clearInterval(state.timer);
    state.token = '';
    sessionStorage.removeItem('leetkob_obs_token');
    location.reload();
  });

  $('refreshBtn').addEventListener('click', () => void refreshAll());
  $('autoRefreshToggle').addEventListener('change', () => startAutoRefresh());
  $('logFilterForm').addEventListener('submit', (e) => {
    e.preventDefault();
    void loadLogs();
  });
  $('traceLoadBtn').addEventListener('click', () => {
    const id = $('traceSearchInput').value.trim();
    if (id) void loadTraceDetail(id);
  });

  void loadVersion();
  if (state.token) {
    void openDashboard();
  }
})();
