#!/usr/bin/env node
/**
 * LeeTKOB PA#5 Load Test — 80 concurrent student submissions within 10 seconds.
 *
 * Environment variables:
 *   BASE_URL          (required) e.g. https://leetkob.example.com
 *   TA_TOKEN          (required) TA/Admin bearer token for lab setup & metrics
 *   CLASS_ID          (optional) default: class-1
 *   LAB_ID            (optional) reuse an existing lab instead of creating one
 *   OBS_TOKEN         (optional) read-only obs token (defaults to TA_TOKEN)
 *   STUDENT_COUNT     (optional) default: 80
 *   SEND_WINDOW_MS    (optional) default: 8000 (<= 10000ms required by rubric)
 *   TIMEOUT_MS        (optional) default: 900000 (15 minutes max)
 *   POLL_INTERVAL_MS  (optional) default: 1500
 *   MAX_429_RETRIES   (optional) default: 5
 */

import { randomUUID } from 'node:crypto';

const BASE_URL = (process.env.BASE_URL || '').replace(/\/+$/, '');
const TA_TOKEN = process.env.TA_TOKEN || '';
const OBS_TOKEN = process.env.OBS_TOKEN || TA_TOKEN;
const CLASS_ID = process.env.CLASS_ID || 'class-1';
const EXISTING_LAB_ID = process.env.LAB_ID || '';
const STUDENT_COUNT = Number(process.env.STUDENT_COUNT) || 80;
const SEND_WINDOW_MS = Math.min(
  10000,
  Number(process.env.SEND_WINDOW_MS) || 8000
);
const TIMEOUT_MS = Number(process.env.TIMEOUT_MS) || 15 * 60 * 1000;
const POLL_INTERVAL_MS = Number(process.env.POLL_INTERVAL_MS) || 2500;
const POLL_CONCURRENCY = Math.max(1, Number(process.env.POLL_CONCURRENCY) || 8);
const MAX_429_RETRIES = Number(process.env.MAX_429_RETRIES) || 5;

if (!BASE_URL || !TA_TOKEN) {
  console.error(
    'ERROR: BASE_URL and TA_TOKEN environment variables are required.'
  );
  process.exit(1);
}

const SAMPLE_CPP = `#include <iostream>
#include <vector>
using namespace std;

void mergeVec(vector<int>& a, int l, int m, int r) {
  vector<int> tmp;
  int i = l, j = m + 1;
  while (i <= m && j <= r) {
    if (a[i] <= a[j]) tmp.push_back(a[i++]);
    else tmp.push_back(a[j++]);
  }
  while (i <= m) tmp.push_back(a[i++]);
  while (j <= r) tmp.push_back(a[j++]);
  for (int k = 0; k < (int)tmp.size(); ++k) a[l + k] = tmp[k];
}

void mergeSort(vector<int>& a, int l, int r) {
  if (l >= r) return;
  int m = l + (r - l) / 2;
  mergeSort(a, l, m);
  mergeSort(a, m + 1, r);
  mergeVec(a, l, m, r);
}

int main() {
  int n;
  if (!(cin >> n)) return 0;
  vector<int> a(n);
  for (int i = 0; i < n; ++i) cin >> a[i];
  if (n > 0) mergeSort(a, 0, n - 1);
  for (int i = 0; i < n; ++i) {
    if (i) cout << ' ';
    cout << a[i];
  }
  return 0;
}
`;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function percentile(values, p) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)
  );
  return Math.round(sorted[idx]);
}

async function fetchJson(path, options = {}) {
  const res = await fetch(`${BASE_URL}${path}`, options);
  const text = await res.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { res, body };
}

async function getObsSummary() {
  try {
    const { res, body } = await fetchJson('/api/v1/obs/summary', {
      headers: { Authorization: `Bearer ${OBS_TOKEN}` },
    });
    if (!res.ok) return null;
    return body;
  } catch {
    return null;
  }
}

/**
 * Submissions the server holds for this lab, per student id. Read before and
 * after the run, so "created twice" is what the server stored, not a guess
 * from the ids in our own responses (a retried request whose first attempt
 * was stored would otherwise go unnoticed).
 */
async function countServerSubmissions(labId) {
  const { res, body } = await fetchJson(
    `/api/v1/classes/${encodeURIComponent(CLASS_ID)}/labs/${encodeURIComponent(labId)}/submissions`,
    { headers: { Authorization: `Bearer ${TA_TOKEN}` } }
  );
  if (!res.ok || !Array.isArray(body?.items)) {
    throw new Error(`Failed to list submissions: HTTP ${res.status}`);
  }
  const counts = new Map();
  for (const item of body.items) {
    counts.set(
      item.studentAnonymousId,
      (counts.get(item.studentAnonymousId) || 0) + 1
    );
  }
  return counts;
}

async function ensureLab() {
  if (EXISTING_LAB_ID) return EXISTING_LAB_ID;
  const { res, body } = await fetchJson(
    `/api/v1/classes/${encodeURIComponent(CLASS_ID)}/labs`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TA_TOKEN}`,
      },
      body: JSON.stringify({
        title: `PA5 Load Test (${new Date().toISOString()})`,
        statement: 'Sort N integers using Merge Sort without std::sort.',
        testCases: [
          {
            id: 't1',
            input: '5\n5 2 4 1 3\n',
            expectedOutput: '1 2 3 4 5',
          },
        ],
        constraints: [
          {
            id: 'C1',
            type: 'ban-list',
            description: 'Do not call std::sort',
            deduction: 3,
          },
          {
            id: 'C2',
            type: 'semantic',
            description: 'Implement recursive Merge Sort',
            deduction: 4,
          },
        ],
      }),
    }
  );
  if (!res.ok || !body?.id) {
    throw new Error(`Failed to create load-test lab: HTTP ${res.status}`);
  }
  return body.id;
}

async function provisionStudents(count) {
  const students = [];
  for (let i = 1; i <= count; i++) {
    const suffix = String(i).padStart(2, '0');
    const student = {
      id: `load-std-${suffix}`,
      username: `load_student_${suffix}`,
      // A fresh unguessable token per run: the repository is public, so a fixed
      // token would let anyone act as these 80 students on the deployment.
      token: `load-${randomUUID()}`,
    };
    const { res } = await fetchJson(
      `/api/v1/classes/${encodeURIComponent(CLASS_ID)}/students`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${TA_TOKEN}`,
        },
        body: JSON.stringify(student),
      }
    );
    if (!res.ok) {
      throw new Error(`Failed to provision ${student.id}: HTTP ${res.status}`);
    }
    students.push(student);
  }
  return students;
}

async function submitWithRetry(labId, student, delayMs) {
  if (delayMs > 0) await sleep(delayMs);
  const startedAt = Date.now();
  let attempt = 0;

  while (attempt <= MAX_429_RETRIES) {
    attempt++;
    try {
      const { res, body } = await fetchJson(
        `/api/v1/classes/${encodeURIComponent(CLASS_ID)}/labs/${encodeURIComponent(labId)}/submissions`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${student.token}`,
          },
          body: JSON.stringify({ sourceCode: SAMPLE_CPP }),
        }
      );

      if (res.status === 429 && attempt <= MAX_429_RETRIES) {
        await sleep(300 * attempt + Math.floor(Math.random() * 250));
        continue;
      }

      if (res.status === 202 && body?.submissionId) {
        return {
          ok: true,
          studentId: student.id,
          token: student.token,
          submissionId: body.submissionId,
          submittedAt: startedAt,
          status: res.status,
          retries: attempt - 1,
        };
      }

      return {
        ok: false,
        studentId: student.id,
        status: res.status,
        error: typeof body === 'object' ? body?.detail || body?.title : body,
        retries: attempt - 1,
      };
    } catch (err) {
      return {
        ok: false,
        studentId: student.id,
        status: 0,
        error: err instanceof Error ? err.message : String(err),
        retries: attempt - 1,
      };
    }
  }

  return {
    ok: false,
    studentId: student.id,
    status: 429,
    error: 'Exhausted 429 retries',
    retries: MAX_429_RETRIES,
  };
}

async function main() {
  const runStartIso = new Date().toISOString();
  console.log(`=== LeeTKOB Load Test Started: ${runStartIso} ===`);
  console.log(
    `Target: ${BASE_URL} | Class: ${CLASS_ID} | Students: ${STUDENT_COUNT} | Send window: ${SEND_WINDOW_MS}ms`
  );

  const labId = await ensureLab();
  console.log(`Lab ID: ${labId}`);

  const students = await provisionStudents(STUDENT_COUNT);
  console.log(`Provisioned ${students.length} student accounts.`);

  const beforeObs = await getObsSummary();
  const beforeCounts = await countServerSubmissions(labId);

  // Spread submissions evenly across SEND_WINDOW_MS (<= 10 seconds).
  const sendStart = Date.now();
  const submitPromises = students.map((student, idx) => {
    const delayMs =
      STUDENT_COUNT > 1
        ? Math.floor(
            (idx / (STUDENT_COUNT - 1)) * Math.min(SEND_WINDOW_MS, 7500)
          )
        : 0;
    return submitWithRetry(labId, student, delayMs);
  });

  const submitResults = await Promise.all(submitPromises);
  const sendDurationMs = Date.now() - sendStart;

  const accepted = submitResults.filter((r) => r.ok);
  const failedSubmits = submitResults.filter((r) => !r.ok);
  const failedByStatus = {};
  for (const f of failedSubmits) {
    const key = String(f.status);
    failedByStatus[key] = (failedByStatus[key] || 0) + 1;
  }

  const uniqueSubmissionIds = new Set(accepted.map((a) => a.submissionId));
  const duplicateCount = accepted.length - uniqueSubmissionIds.size;

  console.log(
    `Sent ${STUDENT_COUNT} submissions in ${sendDurationMs}ms | Accepted: ${accepted.length} | Failed: ${failedSubmits.length}`
  );

  // Poll until all accepted submissions reach completed/failed or TIMEOUT_MS expires.
  const deadline = Date.now() + TIMEOUT_MS;
  const pending = new Map(accepted.map((a) => [a.submissionId, a]));
  const latenciesMs = [];
  let finalCompleted = 0;
  let finalFailed = 0;

  while (pending.size > 0 && Date.now() < deadline) {
    // Bound polling concurrency so status checks do not contend with judge file locks.
    const items = Array.from(pending.values());
    for (let i = 0; i < items.length; i += POLL_CONCURRENCY) {
      const batch = items.slice(i, i + POLL_CONCURRENCY);
      await Promise.all(
        batch.map(async (item) => {
          try {
            const { res, body } = await fetchJson(
              `/api/v1/submissions/${item.submissionId}`,
              {
                headers: { Authorization: `Bearer ${item.token}` },
              }
            );
            if (!res.ok || !body) return;
            if (body.status === 'completed' || body.status === 'failed') {
              pending.delete(item.submissionId);
              latenciesMs.push(Date.now() - item.submittedAt);
              if (body.status === 'completed') finalCompleted++;
              else finalFailed++;
            }
          } catch {
            // Keep polling.
          }
        })
      );
    }
    if (pending.size > 0) {
      await sleep(POLL_INTERVAL_MS);
    }
  }

  const drainTimeMs = Date.now() - sendStart;
  const afterObs = await getObsSummary();

  // Ask the server how many submissions each of our students has now.
  const afterCounts = await countServerSubmissions(labId);
  let serverNewSubmissions = 0;
  let createdTwice = 0;
  const studentsWithoutSubmission = [];
  for (const student of students) {
    const added =
      (afterCounts.get(student.id) || 0) - (beforeCounts.get(student.id) || 0);
    serverNewSubmissions += Math.max(0, added);
    if (added > 1) createdTwice += added - 1;
    if (added <= 0) studentsWithoutSubmission.push(student.id);
  }

  const modelCallsDelta =
    beforeObs && afterObs
      ? Math.max(0, afterObs.model.calls - beforeObs.model.calls)
      : null;
  const modelSpendDelta =
    beforeObs && afterObs
      ? Number(
          Math.max(
            0,
            afterObs.model.spendUsd - beforeObs.model.spendUsd
          ).toFixed(6)
        )
      : null;

  const report = {
    timestamp: runStartIso,
    baseUrl: BASE_URL,
    labId,
    studentCount: STUDENT_COUNT,
    sendDurationMs,
    acceptedSubmissions: accepted.length,
    reachedFinalJudgeResult: finalCompleted + finalFailed,
    completedCount: finalCompleted,
    judgeFailedCount: finalFailed,
    timedOutCount: pending.size,
    failedSubmissions: failedSubmits.length,
    failedByStatus,
    // Server-side count (C11): each student should have exactly one new submission.
    serverNewSubmissions,
    createdTwice,
    studentsWithoutSubmission: studentsWithoutSubmission.length,
    duplicateSubmissionIdsInResponses: duplicateCount,
    retries429: submitResults.reduce((s, r) => s + r.retries, 0),
    latencyP50Ms: percentile(latenciesMs, 50),
    latencyP95Ms: percentile(latenciesMs, 95),
    queueDrainTimeMs: drainTimeMs,
    submissionsReachedModel: modelCallsDelta,
    modelCostUsd: modelSpendDelta,
  };

  console.log('\n=== LOAD TEST REPORT ===');
  console.log(JSON.stringify(report, null, 2));

  if (
    failedSubmits.length > 0 ||
    pending.size > 0 ||
    duplicateCount > 0 ||
    createdTwice > 0 ||
    studentsWithoutSubmission.length > 0
  ) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('Load test failed:', err);
  process.exit(1);
});
