import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import app from '../../src/app.js';
import { JudgeWorker } from '../../src/queue/judge-worker.js';
import { SubmissionQueue } from '../../src/queue/submission-queue.js';
import * as sandboxRunner from '../../src/sandbox/runner.js';
import { DataStore, defaultDataStore } from '../../src/store/data-store.js';
import { dueIn, expectProblem } from './c-helpers.js';
import {
  ACCEPTED,
  createLab,
  decide,
  item,
  publish,
  S1,
  S2,
  submit,
} from './helpers.js';

const BASE = '/api/v1/classes/class-1/labs';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Moves only `Date` forward; supertest keeps its real timers. */
function jumpTo(timeMs: number) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(timeMs);
}

describe('C1: deadline (FAQ-03, FAQ-12)', () => {
  it('stores the deadline and shows it to students', async () => {
    const dueAt = dueIn(60 * 60_000);
    const labId = await createLab({ dueAt });
    const lab = await request(app)
      .get(`${BASE}/${labId}`)
      .set('Authorization', S1);
    expect(lab.status).toBe(200);
    expect(lab.body.dueAt).toBe(dueAt);
  });

  it('refuses a submission received after the deadline, and keeps one received before it', async () => {
    const dueAtMs = Date.now() + 60_000;
    const labId = await createLab({ dueAt: new Date(dueAtMs).toISOString() });
    const early = await submit(labId, S1);
    expect(early.status).toBe(202);
    expect(
      defaultDataStore.getSubmissionReceivedAt(early.body.submissionId)
    ).toEqual(expect.any(String));

    jumpTo(dueAtMs + 1);
    expectProblem(await submit(labId, S2), 409, 'submission-deadline-passed');
    // FAQ-03: received before the deadline, still waiting: still valid.
    expect(
      defaultDataStore.getSubmission(early.body.submissionId)
    ).not.toBeNull();
  });

  it('refuses Publish before the deadline and allows it after', async () => {
    const dueAtMs = Date.now() + 60_000;
    const labId = await createLab({ dueAt: new Date(dueAtMs).toISOString() });

    const status = await request(app)
      .get(`${BASE}/${labId}/publish-status`)
      .set('Authorization', 'Bearer ta-class-1');
    expect(status.body).toMatchObject({
      canPublish: false,
      unreviewedCount: 0,
      reasons: ['deadline-not-reached'],
    });
    expectProblem(await publish(labId), 409, 'deadline-not-reached');
    expect(defaultDataStore.getLab(labId)?.status).toBeUndefined();

    jumpTo(dueAtMs + 1);
    const published = await publish(labId);
    expect(published.status).toBe(200);
    expect(published.body.status).toBe('published');
  });

  it('keeps a lab without a deadline working as before (closes at Publish)', async () => {
    const labId = await createLab();
    expect((await publish(labId)).status).toBe(200);
  });
});

describe('C1: only the last submission counts (FAQ-02)', () => {
  it('reviews and marks the last submission only', async () => {
    const labId = await createLab();
    const first = (await submit(labId, S2, 'std::sort(a,a+n);')).body
      .submissionId as string;
    const firstViolation = item(labId, first, 'std-200', 'C1', 'violation', 3);
    defaultDataStore.completeSubmission(first, ACCEPTED, [
      { item: firstViolation },
    ]);
    const last = (await submit(labId, S2)).body.submissionId as string;
    const lastViolation = item(labId, last, 'std-200', 'C2', 'violation', 4);
    defaultDataStore.completeSubmission(last, ACCEPTED, [
      { item: lastViolation },
    ]);

    // The queue holds the last submission only; the first no longer blocks Publish.
    const queue = defaultDataStore.getReviewQueue(labId, { status: 'all' });
    expect(queue.items.map((i) => i.id)).toEqual([lastViolation.id]);
    expect(defaultDataStore.getPublishStatus(labId).unreviewedCount).toBe(1);
    expectProblem(
      await decide(labId, firstViolation.id, { decision: 'confirm' }),
      409,
      'submission-not-counted'
    );

    expect(
      (await decide(labId, lastViolation.id, { decision: 'confirm' })).status
    ).toBe(200);
    expect((await publish(labId)).status).toBe(200);

    const list = await request(app)
      .get(`${BASE}/${labId}/submissions`)
      .set('Authorization', S2);
    const byId = Object.fromEntries(
      list.body.items.map((s: { submissionId: string }) => [s.submissionId, s])
    );
    expect(byId[first]).toMatchObject({ published: true, counted: false });
    expect(byId[first]).not.toHaveProperty('score');
    expect(byId[last]).toMatchObject({
      published: true,
      counted: true,
      score: 6,
    });

    // Only the counted submission can be appealed.
    const appeal = await request(app)
      .post(`/api/v1/submissions/${first}/appeals`)
      .set('Authorization', S2)
      .send({ reviewItemId: firstViolation.id, reason: 'I did not use it.' });
    expectProblem(appeal, 409, 'submission-not-counted');
  });

  it('tells the student which submission counts before Publish', async () => {
    const labId = await createLab();
    const a = (await submit(labId, S1)).body.submissionId as string;
    const b = (await submit(labId, S1)).body.submissionId as string;
    const list = await request(app)
      .get(`${BASE}/${labId}/submissions`)
      .set('Authorization', S1);
    const counted = Object.fromEntries(
      list.body.items.map((s: { submissionId: string; counted: boolean }) => [
        s.submissionId,
        s.counted,
      ])
    );
    expect(counted).toEqual({ [a]: false, [b]: true });
  });

  it('does not run the constraint check for a submission already replaced', async () => {
    const store = new DataStore();
    const queue = new SubmissionQueue();
    store.createLab({
      id: 'lab-c1',
      classId: 'class-1',
      title: 'Lab',
      statement: '',
      testCases: [{ id: 't1', input: '', expectedOutput: '' }],
      constraints: [
        {
          id: 'C1',
          type: 'ban-list',
          description: 'No std::sort',
          deduction: 3,
        },
      ],
    });
    vi.spyOn(sandboxRunner, 'runSandboxCode').mockResolvedValue(ACCEPTED);
    const job = (submissionId: string) => ({
      submissionId,
      labId: 'lab-c1',
      studentAnonymousId: 'std-1',
      sourceCode: 'int main(){}',
    });
    for (const id of ['old', 'new']) {
      store.createSubmission(job(id));
      await queue.enqueue(job(id));
    }
    const worker = new JudgeWorker(queue, store, { seed: 1 });
    await worker.startAndDrain();

    expect(store.getSubmission('old')?.status).toBe('completed');
    const items = store.getReviewQueue('lab-c1', { status: 'all' }).items;
    expect(items.map((i) => i.submissionId)).toEqual(['new']);
  });

  it('keeps 10% of the counted pass verdicts in the queue after a resubmission (FAQ-10)', () => {
    const store = new DataStore();
    store.createLab({
      id: 'lab-s',
      classId: 'class-1',
      title: 'Lab',
      statement: '',
      testCases: [{ id: 't1', input: '', expectedOutput: '' }],
      constraints: [
        { id: 'C1', type: 'semantic', description: 'Merge sort', deduction: 2 },
      ],
    });
    const passOf = (submissionId: string, student: string) =>
      item('lab-s', submissionId, student, 'C1', 'pass', 0);
    const complete = (
      submissionId: string,
      student: string,
      verdict: 'pass' | 'violation'
    ) => {
      store.createSubmission({
        submissionId,
        labId: 'lab-s',
        studentAnonymousId: student,
        sourceCode: 'int main(){}',
      });
      const it =
        verdict === 'pass'
          ? passOf(submissionId, student)
          : item('lab-s', submissionId, student, 'C1', 'violation', 2);
      store.completeSubmission(
        submissionId,
        ACCEPTED,
        // randomValue 0.99: the sampler keeps only the first pass of a window.
        [verdict === 'pass' ? { item: it, randomValue: 0.99 } : { item: it }],
        () => 0
      );
    };

    complete('a1', 'A', 'pass'); // sampled: first pass of the window
    for (const s of ['B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J']) {
      complete(`${s}1`, s, 'pass'); // not sampled
    }
    // Student A resubmits and now breaks the constraint: a1 stops counting.
    complete('a2', 'A', 'violation');

    const items = store.getReviewQueue('lab-s', { status: 'all' }).items;
    const passes = items.filter((i) => i.verdict === 'pass');
    // 9 counted passes -> ceil(0.9) = 1 sample, taken from B..J.
    expect(passes).toHaveLength(1);
    expect(passes[0].submissionId).not.toBe('a1');
    expect(items.some((i) => i.submissionId === 'a2')).toBe(true);
    expect(items.some((i) => i.submissionId === 'a1')).toBe(false);
  });
});
