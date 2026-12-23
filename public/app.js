(() => {
  const state = {
    token: sessionStorage.getItem('leetkob_token') || '',
    classId: sessionStorage.getItem('leetkob_class') || 'class-1',
    user: null,
    labs: [],
    activeLabId: '',
    activeStreamAbort: null,
    pollTimer: null,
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

  function showAlert(message, type = 'error') {
    const box = $('alertBox');
    box.textContent = message;
    box.className = `alert alert-${type}`;
    box.classList.remove('hidden');
  }

  function clearAlert() {
    $('alertBox').classList.add('hidden');
  }

  async function api(path, options = {}) {
    const headers = {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}),
      ...(options.headers || {}),
    };
    const res = await fetch(path, { ...options, headers });
    const contentType = res.headers.get('content-type') || '';
    const payload = contentType.includes('json')
      ? await res.json()
      : await res.text();
    if (!res.ok) {
      const problem = payload && typeof payload === 'object' ? payload : {};
      const detail = problem.detail || problem.title || `HTTP ${res.status}`;
      // Show the RFC 9457 type too (e.g. 409 lab-not-published), so a refusal
      // can be matched with the error the contract names.
      const slug =
        typeof problem.type === 'string' ? problem.type.split('/').pop() : '';
      throw new Error(`${detail} [${res.status}${slug ? ` ${slug}` : ''}]`);
    }
    return payload;
  }

  async function loadVersion() {
    try {
      const info = await fetch('/version').then((r) => r.json());
      $('versionFooter').textContent =
        `Version: ${info.shortCommit} (${info.version})`;
    } catch {
      $('versionFooter').textContent = 'Version: unavailable';
    }
  }

  function stopLiveTracking() {
    if (state.activeStreamAbort) {
      state.activeStreamAbort.abort();
      state.activeStreamAbort = null;
    }
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
  }

  function addConstraintRow(preset = {}) {
    const row = document.createElement('div');
    row.className = 'constraint-row';
    row.innerHTML = `
      <input data-field="id" placeholder="C1" value="${preset.id || ''}" required />
      <select data-field="type">
        <option value="ban-list" ${preset.type === 'ban-list' ? 'selected' : ''}>ban-list (Hard Rule)</option>
        <option value="semantic" ${preset.type === 'semantic' ? 'selected' : ''}>semantic (Model)</option>
      </select>
      <input data-field="description" placeholder="Mô tả ràng buộc..." value="${preset.description || ''}" required />
      <input data-field="deduction" type="number" step="0.5" min="0" max="10" value="${preset.deduction ?? 2}" required />
      <button type="button" class="btn btn-danger btn-sm">×</button>
    `;
    row.querySelector('button').addEventListener('click', () => row.remove());
    $('constraintsContainer').appendChild(row);
  }

  function dueAtText(lab) {
    if (!lab || !lab.dueAt)
      return 'Không đặt hạn nộp (nhận bài tới khi Publish)';
    const due = new Date(lab.dueAt);
    const passed = Date.now() >= due.getTime();
    return `Hạn nộp: ${due.toLocaleString()}${passed ? ' (đã hết hạn)' : ''}`;
  }

  function renderLabOptions() {
    const sel = $('labSelect');
    sel.innerHTML = '';
    for (const lab of state.labs) {
      const opt = document.createElement('option');
      opt.value = lab.id;
      opt.textContent = `${lab.title} [${lab.status || 'draft'}]`;
      sel.appendChild(opt);
    }
    if (
      !state.activeLabId ||
      !state.labs.some((l) => l.id === state.activeLabId)
    ) {
      state.activeLabId = state.labs[0]?.id || '';
    }
    sel.value = state.activeLabId;
    const active = state.labs.find((l) => l.id === state.activeLabId);
    $('labStatusSummary').innerHTML = active
      ? `Lab ID: <code>${escapeHtml(active.id)}</code> · <span class="badge badge-${escapeHtml(active.status || 'draft')}">${escapeHtml(active.status || 'draft')}</span> · ${escapeHtml(dueAtText(active))}`
      : 'Chưa có lab nào trong lớp này.';
  }

  async function loadLabs() {
    const data = await api(
      `/api/v1/classes/${encodeURIComponent(state.classId)}/labs`
    );
    state.labs = data.items || [];
    renderLabOptions();
    if (state.user?.role === 'student') {
      renderStudentLab();
      await loadStudentSubmissions();
    } else {
      await loadQueueAndPublishStatus();
      await loadTaAppeals();
    }
  }

  function renderStudentLab() {
    const lab = state.labs.find((l) => l.id === state.activeLabId);
    const list = $('studentConstraintsList');
    list.innerHTML = '';
    if (!lab) {
      $('studentLabTitle').textContent = 'Chọn một Lab';
      $('studentLabDueAt').textContent = '';
      $('studentLabStatement').textContent = '';
      return;
    }
    $('studentLabTitle').textContent = lab.title;
    $('studentLabDueAt').textContent = dueAtText(lab);
    $('studentLabStatement').textContent = lab.statement || '(Không có đề bài)';
    for (const c of lab.constraints || []) {
      const li = document.createElement('li');
      li.innerHTML = `<strong>${escapeHtml(c.id)}</strong> (${escapeHtml(c.type)}) — ${escapeHtml(c.description)} <em>(trừ ${escapeHtml(c.deduction)} điểm)</em>`;
      list.appendChild(li);
    }
  }

  // FAQ-02: the overall judge verdict and each test's verdict, never test data.
  function judgeSummaryHtml(r) {
    if (r.totalTests === undefined) return '';
    const verdict = r.judgeVerdict
      ? `<span class="badge badge-judge-${escapeHtml(r.judgeVerdict)}">${escapeHtml(r.judgeVerdict)}</span>`
      : '';
    const chips = (r.testResults || [])
      .map((t) => {
        const skipped = t.judgeVerdict === 'SKIPPED';
        const title = skipped
          ? 'không chạy: đã dừng ở test trước'
          : t.judgeVerdict;
        return `<span class="test-chip test-chip-${escapeHtml(t.judgeVerdict)}" title="Test ${escapeHtml(t.test)}: ${escapeHtml(title)}">#${escapeHtml(t.test)} ${skipped ? '—' : escapeHtml(t.judgeVerdict)}</span>`;
      })
      .join('');
    return `
      <div class="inline-row">${verdict}<span class="muted">${escapeHtml(r.passedTests)}/${escapeHtml(r.totalTests)} test đúng</span></div>
      ${chips ? `<div class="inline-row">${chips}</div>` : ''}
      ${r.judgeVerdict === 'CE' && r.compileOutput ? `<pre class="compile-output">${escapeHtml(r.compileOutput)}</pre>` : ''}
    `;
  }

  function renderLiveSnapshot(snap, transportLabel) {
    $('liveStatusCard').classList.remove('hidden');
    $('liveTransportBadge').textContent = transportLabel;
    const body = $('liveStatusBody');
    body.innerHTML = `
      <div class="inline-row">
        <span>Submission: <code>${escapeHtml(snap.submissionId)}</code></span>
        <span class="badge badge-${escapeHtml(snap.status)}">${escapeHtml(snap.status)}</span>
      </div>
      ${snap.totalTests !== undefined ? judgeSummaryHtml(snap) : '<p class="muted">Đang chờ sandbox xử lý...</p>'}
    `;
  }

  async function startPollingFallback(submissionId) {
    if (state.pollTimer) clearInterval(state.pollTimer);
    state.pollTimer = setInterval(async () => {
      try {
        const snap = await api(`/api/v1/submissions/${submissionId}`);
        renderLiveSnapshot(snap, 'Polling');
        if (snap.status === 'completed' || snap.status === 'failed') {
          clearInterval(state.pollTimer);
          state.pollTimer = null;
          await loadStudentSubmissions();
        }
      } catch {
        // Keep retrying briefly.
      }
    }, 1500);
  }

  async function trackSubmissionLive(submissionId) {
    stopLiveTracking();
    const controller = new AbortController();
    state.activeStreamAbort = controller;

    try {
      const res = await fetch(`/api/v1/submissions/${submissionId}/stream`, {
        headers: { Authorization: `Bearer ${state.token}` },
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        await startPollingFallback(submissionId);
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split('\n\n');
        buffer = parts.pop() || '';
        for (const chunk of parts) {
          const dataLine = chunk
            .split('\n')
            .find((line) => line.startsWith('data: '));
          if (!dataLine) continue;
          const snap = JSON.parse(dataLine.slice(6));
          renderLiveSnapshot(snap, 'SSE');
          if (snap.status === 'completed' || snap.status === 'failed') {
            await loadStudentSubmissions();
            return;
          }
        }
      }
      // Proxy closed SSE stream before reaching a terminal status: fall back to polling.
      if (!controller.signal.aborted) {
        await startPollingFallback(submissionId);
      }
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      await startPollingFallback(submissionId);
    }
  }

  async function loadStudentSubmissions() {
    const container = $('studentSubmissionsList');
    container.innerHTML = '';
    if (!state.activeLabId) return;
    const data = await api(
      `/api/v1/classes/${encodeURIComponent(state.classId)}/labs/${encodeURIComponent(state.activeLabId)}/submissions`
    );
    const items = data.items || [];
    if (items.length === 0) {
      container.innerHTML =
        '<p class="muted">Bạn chưa nộp bài nào cho lab này.</p>';
      return;
    }
    const counted = items.find((s) => s.counted);
    if (counted && !$('appealSubmissionId').value) {
      $('appealSubmissionId').value = counted.submissionId;
    }

    for (const sub of items) {
      const card = document.createElement('div');
      card.className = 'item-card stack-sm';

      let publishedHtml =
        '<p class="muted">Kết quả soát ràng buộc sẽ hiển thị sau khi TA Publish (FAQ-08).</p>';
      if (sub.published && sub.counted === false) {
        publishedHtml =
          '<p class="muted">Bài này không được chấm điểm: bạn đã nộp một bài sau nó (FAQ-02).</p>';
      } else if (sub.published) {
        const deductionsHtml =
          (sub.deductions || []).length === 0
            ? '<p class="muted">Không có khoản trừ.</p>'
            : sub.deductions
                .map((d) => {
                  const appeal = (sub.appeals || []).find(
                    (a) => a.reviewItemId === d.reviewItemId
                  );
                  const evidenceText = (d.evidence || [])
                    .map((e) => `L${e.line}: ${e.text}`)
                    .join(' | ');
                  const appealSection = appeal
                    ? `<div class="muted">Appeal: <span class="badge badge-${escapeHtml(appeal.status)}">${escapeHtml(appeal.status)}</span>${appeal.decisionReason ? ` — Lý do TA: ${escapeHtml(appeal.decisionReason)}` : ''}</div>`
                    : `<div class="inline-row">
                        <input data-appeal-input="${escapeHtml(d.reviewItemId)}" placeholder="Lý do khiếu nại..." />
                        <button type="button" class="btn btn-secondary btn-sm" data-appeal-btn="${escapeHtml(d.reviewItemId)}" data-sub="${escapeHtml(sub.submissionId)}">Appeal</button>
                      </div>`;
                  return `
                    <div class="item-card stack-sm">
                      <div>
                        <strong>${escapeHtml(d.constraintId)}</strong>: ${escapeHtml(d.constraintDescription)}
                        — ${d.removed ? '<em>(Đã gỡ khoản trừ)</em>' : `<strong>-${escapeHtml(d.deduction)} điểm</strong>`}
                      </div>
                      ${evidenceText ? `<div class="muted">Bằng chứng: <code>${escapeHtml(evidenceText)}</code></div>` : ''}
                      ${appealSection}
                    </div>
                  `;
                })
                .join('');

        const adjHtml =
          (sub.scoreAdjustments || []).length > 0
            ? `<div class="muted"><strong>Lịch sử điều chỉnh điểm:</strong><ul>${sub.scoreAdjustments
                .map(
                  (a) =>
                    `<li>${escapeHtml(a.action)}: ${escapeHtml(a.oldScore)} → ${escapeHtml(a.newScore)} (bởi <code>${escapeHtml(a.decidedBy)}</code> lúc ${escapeHtml(a.decidedAt)}) — ${escapeHtml(a.reason)}</li>`
                )
                .join('')}</ul></div>`
            : '';

        publishedHtml = `
          <div><strong>Điểm đã Publish: ${sub.score} / 10</strong> <span class="badge badge-published">published</span></div>
          ${deductionsHtml}
          ${adjHtml}
        `;
      }

      const countedBadge = sub.counted
        ? '<span class="badge badge-published">bài được tính</span>'
        : '<span class="badge">không được tính</span>';
      card.innerHTML = `
        <div class="inline-row">
          <code>${escapeHtml(sub.submissionId)}</code>
          <span class="badge badge-${escapeHtml(sub.status)}">${escapeHtml(sub.status)}</span>
          ${countedBadge}
          ${sub.receivedAt ? `<span class="muted">nhận lúc ${escapeHtml(new Date(sub.receivedAt).toLocaleString())}</span>` : ''}
          <button type="button" class="btn btn-secondary btn-sm" data-appeal-prefill="${escapeHtml(sub.submissionId)}">Khiếu nại bài này</button>
        </div>
        ${sub.totalTests !== undefined ? judgeSummaryHtml(sub) : '<p class="muted">Đang chờ chấm</p>'}
        ${publishedHtml}
      `;

      card
        .querySelector('[data-appeal-prefill]')
        .addEventListener('click', () => {
          $('appealSubmissionId').value = sub.submissionId;
          const first = (sub.deductions || []).find((d) => !d.removed);
          $('appealReviewItemId').value = first ? first.reviewItemId : '';
          $('appealReason').focus();
          $('studentAppealForm').scrollIntoView({ behavior: 'smooth' });
        });
      card.querySelectorAll('[data-appeal-btn]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const reviewItemId = btn.getAttribute('data-appeal-btn');
          const submissionId = btn.getAttribute('data-sub');
          const input = card.querySelector(
            `[data-appeal-input="${reviewItemId}"]`
          );
          try {
            clearAlert();
            await api(`/api/v1/submissions/${submissionId}/appeals`, {
              method: 'POST',
              body: JSON.stringify({
                reviewItemId,
                reason: input.value.trim(),
              }),
            });
            showAlert('Đã gửi khiếu nại thành công.', 'success');
            await loadStudentSubmissions();
          } catch (err) {
            showAlert(err.message, 'error');
          }
        });
      });

      container.appendChild(card);
    }
  }

  // FAQ-09: show the whole code, numbered like the evidence lines. Lines the
  // checker flagged are highlighted but not pre-ticked: the TA points to them.
  async function renderCodePanel(panel, base, item, selectable) {
    const src = await api(
      `${base}/submissions/${encodeURIComponent(item.submissionId)}/source`
    );
    const flagged = new Set((item.evidence || []).map((e) => e.line));
    const rows = src.lines
      .map((l) => {
        const box =
          selectable && l.text.trim()
            ? `<input type="checkbox" data-line="${l.line}" />`
            : selectable
              ? '<input type="checkbox" disabled />'
              : '';
        return `<label class="code-line${flagged.has(l.line) ? ' code-line-flagged' : ''}">${box}<span class="code-ln">${l.line}</span><code>${escapeHtml(l.text) || ' '}</code></label>`;
      })
      .join('');
    panel.innerHTML = `
      <div class="muted">${src.lineCount} dòng.${flagged.size ? ' Nền vàng: dòng bộ soát đã đánh dấu.' : ''}${selectable ? ' Tick các dòng làm bằng chứng trước khi chọn Violation.' : ''}</div>
      <div class="code-view">${rows}</div>
    `;
    panel.dataset.loaded = '1';
  }

  async function loadQueueAndPublishStatus() {
    const queueBox = $('reviewQueueList');
    const pubBox = $('publishStatusBox');
    queueBox.innerHTML = '';
    if (!state.activeLabId) {
      pubBox.textContent = 'Chọn hoặc tạo một lab để xem hàng chờ duyệt.';
      return;
    }

    const base = `/api/v1/classes/${encodeURIComponent(state.classId)}/labs/${encodeURIComponent(state.activeLabId)}`;
    const pub = await api(`${base}/publish-status`);
    const beforeDue = (pub.reasons || []).includes('deadline-not-reached');
    pubBox.innerHTML = `Trạng thái Publish: <strong>${pub.canPublish ? 'Sẵn sàng Publish' : 'Chưa thể Publish'}</strong> · Số mục chưa xử lý: <strong>${escapeHtml(pub.unreviewedCount)}</strong>${pub.dueAt ? ` · Hạn nộp: ${escapeHtml(new Date(pub.dueAt).toLocaleString())}${beforeDue ? ' (chưa hết hạn, FAQ-12)' : ''}` : ''}`;

    const status = $('queueStatusFilter').value;
    const data = await api(`${base}/review-queue?status=${status}&limit=50`);
    const items = data.items || [];
    if (items.length === 0) {
      queueBox.innerHTML =
        '<p class="muted">Không có mục nào trong hàng chờ.</p>';
      return;
    }

    for (const item of items) {
      const card = document.createElement('div');
      card.className = 'item-card stack-sm';
      const evidenceText = (item.evidence || [])
        .map((e) => `L${e.line}: ${e.text}`)
        .join(' | ');
      const canDecide = item.status === 'pending' || item.verdict === 'unsure';
      // FAQ-09: an unsure verdict has no default; the TA picks pass or violation.
      const canConfirm = canDecide && item.verdict !== 'unsure';
      card.innerHTML = `
        <div class="inline-row">
          <strong>${escapeHtml(item.constraintId)}</strong>
          <span class="badge badge-${escapeHtml(item.verdict)}">${escapeHtml(item.verdict)}</span>
          <span class="badge badge-${escapeHtml(item.status)}">${escapeHtml(item.status)}</span>
          <span class="muted">Sub: <code>${escapeHtml(item.submissionId)}</code></span>
          <span class="muted">Item: <code>${escapeHtml(item.id)}</code></span>
        </div>
        <div>${escapeHtml(item.constraintDescription)} (trừ ${escapeHtml(item.suggestedDeduction)})</div>
        ${evidenceText ? `<div class="muted">Bằng chứng: <code>${escapeHtml(evidenceText)}</code></div>` : ''}
        ${item.unsureReason ? `<div class="muted">Nguyên nhân unsure: <code>${escapeHtml(item.unsureReason)}</code></div>` : ''}
        <div class="inline-row">
          <button class="btn btn-secondary btn-sm" data-code-toggle>Xem code</button>
        </div>
        <div class="stack-sm hidden" data-code-panel></div>
        ${
          canDecide
            ? `<div class="inline-row">
                <button class="btn btn-success btn-sm" data-act="pass">Override: Pass</button>
                <button class="btn btn-danger btn-sm" data-act="violation">Override: Violation</button>
                ${canConfirm ? '<button class="btn btn-secondary btn-sm" data-act="confirm">Confirm</button>' : ''}
              </div>`
            : `<div class="muted">Đã duyệt bởi <code>${escapeHtml(item.reviewedBy)}</code> lúc ${escapeHtml(item.reviewedAt)}</div>`
        }
      `;
      const panel = card.querySelector('[data-code-panel]');
      const openCode = async () => {
        if (!panel.dataset.loaded) {
          await renderCodePanel(panel, base, item, canDecide);
        }
        panel.classList.remove('hidden');
      };
      card
        .querySelector('[data-code-toggle]')
        .addEventListener('click', async () => {
          try {
            if (panel.dataset.loaded && !panel.classList.contains('hidden')) {
              panel.classList.add('hidden');
              return;
            }
            await openCode();
          } catch (err) {
            showAlert(err.message, 'error');
          }
        });
      card.querySelectorAll('[data-act]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const act = btn.getAttribute('data-act');
          const evidenceLines = [
            ...panel.querySelectorAll('input[data-line]:checked'),
          ].map((box) => Number(box.getAttribute('data-line')));
          if (act === 'violation' && evidenceLines.length === 0) {
            try {
              await openCode();
              showAlert(
                'Chọn Violation phải tick ít nhất một dòng code làm bằng chứng (FAQ-09).',
                'error'
              );
            } catch (err) {
              showAlert(err.message, 'error');
            }
            return;
          }
          const body =
            act === 'confirm'
              ? { decision: 'confirm' }
              : {
                  decision: 'override',
                  newVerdict: act,
                  reason: `TA set ${act} via web UI`,
                  ...(act === 'violation' ? { evidenceLines } : {}),
                };
          try {
            clearAlert();
            await api(`${base}/review-queue/${item.id}/decision`, {
              method: 'POST',
              body: JSON.stringify(body),
            });
            showAlert(`Đã cập nhật mục ${item.id}.`, 'success');
            await loadQueueAndPublishStatus();
          } catch (err) {
            showAlert(err.message, 'error');
          }
        });
      });
      queueBox.appendChild(card);
    }
  }

  async function loadTaAppeals() {
    const box = $('taAppealsList');
    box.innerHTML = '';
    if (!state.activeLabId) return;
    const base = `/api/v1/classes/${encodeURIComponent(state.classId)}/labs/${encodeURIComponent(state.activeLabId)}`;
    const data = await api(`${base}/appeals`);
    const items = data.items || [];
    if (items.length === 0) {
      box.innerHTML = '<p class="muted">Chưa có khiếu nại nào cho lab này.</p>';
      return;
    }

    for (const a of items) {
      const card = document.createElement('div');
      card.className = 'item-card stack-sm';
      card.innerHTML = `
        <div class="inline-row">
          <strong>${escapeHtml(a.constraintId)}</strong>
          <span class="badge badge-${escapeHtml(a.status)}">${escapeHtml(a.status)}</span>
          <span class="muted">Sub: <code>${escapeHtml(a.submissionId)}</code></span>
          <span class="muted">ReviewItem: <code>${escapeHtml(a.reviewItemId)}</code></span>
        </div>
        <div>Lý do sinh viên: ${escapeHtml(a.studentReason)}</div>
        ${
          a.status === 'pending'
            ? `<div class="inline-row">
                <input data-reason placeholder="Nhập lý do chấp nhận / bác..." />
                <button class="btn btn-success btn-sm" data-dec="accept">Accept</button>
                <button class="btn btn-danger btn-sm" data-dec="reject">Reject</button>
              </div>`
            : `<div class="muted">Quyết định bởi <code>${escapeHtml(a.decidedBy)}</code> lúc ${escapeHtml(a.decidedAt)} — Lý do: ${escapeHtml(a.decisionReason)}</div>${
                a.status === 'rejected'
                  ? `<div><button class="btn btn-secondary btn-sm" type="button" data-prefill-adjust="1">Điều chỉnh điểm theo FAQ-14</button></div>`
                  : ''
              }`
        }
      `;
      const prefillBtn = card.querySelector('[data-prefill-adjust]');
      if (prefillBtn) {
        prefillBtn.addEventListener('click', () => {
          $('adjSubmissionId').value = a.submissionId;
          $('adjReviewItemId').value = a.reviewItemId;
          $('adjRemoveDeduction').checked = true;
          $('adjReason').focus();
          $('taAdjustForm').scrollIntoView({ behavior: 'smooth' });
        });
      }
      card.querySelectorAll('[data-dec]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const decision = btn.getAttribute('data-dec');
          const reason = card.querySelector('[data-reason]').value.trim();
          try {
            clearAlert();
            await api(`${base}/appeals/${a.id}/decision`, {
              method: 'POST',
              body: JSON.stringify({ decision, reason }),
            });
            showAlert(`Đã ${decision} appeal.`, 'success');
            await loadTaAppeals();
          } catch (err) {
            showAlert(err.message, 'error');
          }
        });
      });
      box.appendChild(card);
    }
  }

  async function initSession() {
    if (!state.token) {
      $('loginSection').classList.remove('hidden');
      $('workspaceSection').classList.add('hidden');
      $('userBadge').classList.add('hidden');
      $('logoutBtn').classList.add('hidden');
      return;
    }
    try {
      const user = await api('/api/v1/auth/me');
      state.user = user;
      $('userBadge').textContent = `${user.username} (${user.role})`;
      $('userBadge').classList.remove('hidden');
      $('logoutBtn').classList.remove('hidden');
      $('loginSection').classList.add('hidden');
      $('workspaceSection').classList.remove('hidden');
      $('activeClassLabel').textContent = state.classId;
      if (user.role === 'student') {
        $('taView').classList.add('hidden');
        $('studentView').classList.remove('hidden');
      } else {
        $('studentView').classList.add('hidden');
        $('taView').classList.remove('hidden');
      }
      await loadLabs();
    } catch (err) {
      showAlert(`Đăng nhập thất bại: ${err.message}`, 'error');
      state.token = '';
      sessionStorage.removeItem('leetkob_token');
    }
  }

  $('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    clearAlert();
    state.token = $('tokenInput').value.trim();
    state.classId = $('classIdInput').value.trim() || 'class-1';
    sessionStorage.setItem('leetkob_token', state.token);
    sessionStorage.setItem('leetkob_class', state.classId);
    await initSession();
  });

  $('logoutBtn').addEventListener('click', () => {
    stopLiveTracking();
    state.token = '';
    state.user = null;
    sessionStorage.removeItem('leetkob_token');
    location.reload();
  });

  $('labSelect').addEventListener('change', async (e) => {
    state.activeLabId = e.target.value;
    renderLabOptions();
    if (state.user?.role === 'student') {
      renderStudentLab();
      await loadStudentSubmissions();
    } else {
      await loadQueueAndPublishStatus();
      await loadTaAppeals();
    }
  });

  $('refreshLabsBtn').addEventListener('click', () =>
    loadLabs().catch((e) => showAlert(e.message))
  );
  $('refreshQueueBtn').addEventListener('click', () =>
    loadQueueAndPublishStatus().catch((e) => showAlert(e.message))
  );
  $('queueStatusFilter').addEventListener('change', () =>
    loadQueueAndPublishStatus().catch((e) => showAlert(e.message))
  );
  $('refreshAppealsBtn').addEventListener('click', () =>
    loadTaAppeals().catch((e) => showAlert(e.message))
  );
  $('refreshSubmissionsBtn').addEventListener('click', () =>
    loadStudentSubmissions().catch((e) => showAlert(e.message))
  );
  $('addConstraintBtn').addEventListener('click', () => addConstraintRow());

  $('createLabForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      clearAlert();
      const testCases = JSON.parse($('labTestCases').value);
      const constraints = Array.from(
        $('constraintsContainer').querySelectorAll('.constraint-row')
      ).map((row) => ({
        id: row.querySelector('[data-field="id"]').value.trim(),
        type: row.querySelector('[data-field="type"]').value,
        description: row
          .querySelector('[data-field="description"]')
          .value.trim(),
        deduction: Number(row.querySelector('[data-field="deduction"]').value),
      }));
      const capRaw = $('labSpendingCap').value.trim();
      const dueRaw = $('labDueAt').value;
      const lab = await api(
        `/api/v1/classes/${encodeURIComponent(state.classId)}/labs`,
        {
          method: 'POST',
          body: JSON.stringify({
            title: $('labTitle').value.trim(),
            statement: $('labStatement').value,
            testCases,
            constraints,
            ...(capRaw ? { spendingCapUsd: Number(capRaw) } : {}),
            ...(dueRaw ? { dueAt: new Date(dueRaw).toISOString() } : {}),
          }),
        }
      );
      state.activeLabId = lab.id;
      showAlert(`Đã tạo lab "${lab.title}".`, 'success');
      await loadLabs();
    } catch (err) {
      showAlert(err.message, 'error');
    }
  });

  // C4: the appeal form works before Publish too, so a refused appeal (409
  // lab-not-published, or 403 for someone else's submission) shows its error.
  $('studentAppealForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const submissionId = $('appealSubmissionId').value.trim();
    try {
      clearAlert();
      await api(
        `/api/v1/submissions/${encodeURIComponent(submissionId)}/appeals`,
        {
          method: 'POST',
          body: JSON.stringify({
            reviewItemId: $('appealReviewItemId').value.trim(),
            reason: $('appealReason').value.trim(),
          }),
        }
      );
      showAlert('Đã gửi khiếu nại thành công.', 'success');
      await loadStudentSubmissions();
    } catch (err) {
      showAlert(`Khiếu nại bị từ chối: ${err.message}`, 'error');
    }
  });

  $('publishLabBtn').addEventListener('click', async () => {
    if (!state.activeLabId) return;
    try {
      clearAlert();
      await api(
        `/api/v1/classes/${encodeURIComponent(state.classId)}/labs/${encodeURIComponent(state.activeLabId)}/publish`,
        { method: 'POST' }
      );
      showAlert('Đã Publish điểm thành công!', 'success');
      await loadLabs();
    } catch (err) {
      showAlert(err.message, 'error');
    }
  });

  $('taAdjustForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.activeLabId) return;
    try {
      clearAlert();
      const submissionId = $('adjSubmissionId').value.trim();
      const reviewItemId = $('adjReviewItemId').value.trim();
      const newScoreRaw = $('adjNewScore').value.trim();
      const reason = $('adjReason').value.trim();
      await api(
        `/api/v1/classes/${encodeURIComponent(state.classId)}/labs/${encodeURIComponent(state.activeLabId)}/submissions/${encodeURIComponent(submissionId)}/adjust`,
        {
          method: 'POST',
          body: JSON.stringify({
            ...(reviewItemId
              ? {
                  reviewItemId,
                  removeDeduction: $('adjRemoveDeduction').checked,
                }
              : {}),
            ...(newScoreRaw !== '' ? { newScore: Number(newScoreRaw) } : {}),
            reason,
          }),
        }
      );
      showAlert('Đã điều chỉnh điểm và ghi audit log.', 'success');
      await loadTaAppeals();
    } catch (err) {
      showAlert(err.message, 'error');
    }
  });

  $('submitCodeForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.activeLabId) return;
    try {
      clearAlert();
      const res = await api(
        `/api/v1/classes/${encodeURIComponent(state.classId)}/labs/${encodeURIComponent(state.activeLabId)}/submissions`,
        {
          method: 'POST',
          body: JSON.stringify({ sourceCode: $('sourceCodeInput').value }),
        }
      );
      showAlert(`Đã nộp bài: ${res.submissionId}`, 'success');
      renderLiveSnapshot(
        { submissionId: res.submissionId, status: res.status },
        'SSE'
      );
      await loadStudentSubmissions();
      void trackSubmissionLive(res.submissionId);
    } catch (err) {
      showAlert(err.message, 'error');
    }
  });

  // Default 2 constraints (1 hard rule + 1 model constraint) for quick lab creation.
  addConstraintRow({
    id: 'C1',
    type: 'ban-list',
    description: 'Cấm gọi trực tiếp std::sort',
    deduction: 3,
  });
  addConstraintRow({
    id: 'C2',
    type: 'semantic',
    description: 'Bắt buộc tự cài đặt thuật toán Merge Sort',
    deduction: 4,
  });

  void loadVersion();
  void initSession();
})();
