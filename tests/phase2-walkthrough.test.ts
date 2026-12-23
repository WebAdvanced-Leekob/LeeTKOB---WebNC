import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import app from '../src/app.js';
import { defaultDataStore } from '../src/store/data-store.js';

describe('PA#5 Phase 2 walkthrough: publish, appeals, audit trail, and SSE', () => {
  it('supports the full 6-step walkthrough while enforcing FAQ-08, FAQ-12, FAQ-13, FAQ-14', async () => {
    // Step 1: TA creates a lab with tests and 2 constraints (1 hard rule, 1 model constraint).
    const createLabRes = await request(app)
      .post('/api/v1/classes/class-1/labs')
      .set('Authorization', 'Bearer ta-class-1')
      .send({
        title: 'PA5 Walkthrough Lab',
        statement: 'Implement Merge Sort without calling std::sort.',
        testCases: [{ id: 't1', input: '3\n3 1 2\n', expectedOutput: '1 2 3' }],
        constraints: [
          {
            id: 'C1',
            type: 'ban-list',
            description: 'Must not call std::sort',
            deduction: 3,
          },
          {
            id: 'C2',
            type: 'semantic',
            description: 'Must implement Merge Sort',
            deduction: 4,
          },
        ],
      });
    expect(createLabRes.status).toBe(201);
    const labId = createLabRes.body.id as string;

    // Step 2: Student 1 submits compliant code, Student 2 submits violating code.
    const sub1Res = await request(app)
      .post(`/api/v1/classes/class-1/labs/${labId}/submissions`)
      .set('Authorization', 'Bearer student-token')
      .send({ sourceCode: 'int main(){return 0;}' });
    expect(sub1Res.status).toBe(202);
    const sub1Id = sub1Res.body.submissionId as string;

    const sub2Res = await request(app)
      .post(`/api/v1/classes/class-1/labs/${labId}/submissions`)
      .set('Authorization', 'Bearer student-token-2')
      .send({ sourceCode: 'std::sort(a,a+n);' });
    expect(sub2Res.status).toBe(202);
    const sub2Id = sub2Res.body.submissionId as string;

    // Simulate worker completion + review queue item for student 2 violation.
    const reviewItemId = randomUUID();
    defaultDataStore.completeSubmission(
      sub1Id,
      {
        compileSuccess: true,
        compileOutput: '',
        status: 'ACCEPTED',
        passedTests: 1,
        totalTests: 1,
        cpuTimeMs: 10,
        memoryKb: 1024,
        stdout: '1 2 3',
        stderr: '',
      },
      []
    );
    defaultDataStore.completeSubmission(
      sub2Id,
      {
        compileSuccess: true,
        compileOutput: '',
        status: 'ACCEPTED',
        passedTests: 1,
        totalTests: 1,
        cpuTimeMs: 10,
        memoryKb: 1024,
        stdout: '1 2 3',
        stderr: '',
      },
      [
        {
          item: {
            id: reviewItemId,
            labId,
            submissionId: sub2Id,
            studentAnonymousId: 'std-200',
            constraintId: 'C1',
            constraintDescription: 'Must not call std::sort',
            verdict: 'violation',
            suggestedDeduction: 3,
            evidence: [{ line: 1, text: 'std::sort(a,a+n);' }],
            unsureReason: null,
            status: 'pending',
            reviewedBy: null,
            reviewedAt: null,
          },
        },
      ]
    );

    // FAQ-08: before publish, student 2 sees judge results only, never deductions/verdicts.
    const prePublishRes = await request(app)
      .get(`/api/v1/submissions/${sub2Id}`)
      .set('Authorization', 'Bearer student-token-2');
    expect(prePublishRes.status).toBe(200);
    expect(prePublishRes.body.published).toBeUndefined();
    expect(prePublishRes.body.deductions).toBeUndefined();
    expect(prePublishRes.body.score).toBeUndefined();

    // SSE stream returns event: status with text/event-stream and closes when completed.
    const sseRes = await request(app)
      .get(`/api/v1/submissions/${sub2Id}/stream`)
      .set('Authorization', 'Bearer student-token-2');
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers['content-type']).toContain('text/event-stream');
    expect(sseRes.text).toContain('event: status');
    expect(sseRes.text).toContain('"status":"completed"');

    // Step 2b: Student 2 attempts to appeal BEFORE lab is published -> 409 Problem Details.
    const earlyAppealRes = await request(app)
      .post(`/api/v1/submissions/${sub2Id}/appeals`)
      .set('Authorization', 'Bearer student-token-2')
      .send({ reviewItemId, reason: 'I did not call sort.' });
    expect(earlyAppealRes.status).toBe(409);
    expect(earlyAppealRes.headers['content-type']).toContain(
      'application/problem+json'
    );
    expect(earlyAppealRes.body.type).toContain('/lab-not-published');

    // Step 3: TA reviews queue item and publishes marks (idempotent).
    const decisionRes = await request(app)
      .post(
        `/api/v1/classes/class-1/labs/${labId}/review-queue/${reviewItemId}/decision`
      )
      .set('Authorization', 'Bearer ta-class-1')
      .send({ decision: 'confirm' });
    expect(decisionRes.status).toBe(200);

    const publishRes1 = await request(app)
      .post(`/api/v1/classes/class-1/labs/${labId}/publish`)
      .set('Authorization', 'Bearer ta-class-1');
    expect(publishRes1.status).toBe(200);
    expect(publishRes1.body.status).toBe('published');
    expect(typeof publishRes1.body.publishedAt).toBe('string');

    const publishRes2 = await request(app)
      .post(`/api/v1/classes/class-1/labs/${labId}/publish`)
      .set('Authorization', 'Bearer ta-class-1');
    expect(publishRes2.status).toBe(200);
    expect(publishRes2.body.publishedAt).toBe(publishRes1.body.publishedAt);

    // Step 4: Each student sees published mark and deduction.
    const s1Published = await request(app)
      .get(`/api/v1/submissions/${sub1Id}`)
      .set('Authorization', 'Bearer student-token');
    expect(s1Published.status).toBe(200);
    expect(s1Published.body.published).toBe(true);
    expect(s1Published.body.score).toBe(10);
    expect(s1Published.body.deductions).toEqual([]);

    const s2Published = await request(app)
      .get(`/api/v1/submissions/${sub2Id}`)
      .set('Authorization', 'Bearer student-token-2');
    expect(s2Published.status).toBe(200);
    expect(s2Published.body.published).toBe(true);
    expect(s2Published.body.score).toBe(7);
    expect(s2Published.body.deductions).toHaveLength(1);
    expect(s2Published.body.deductions[0].reviewItemId).toBe(reviewItemId);

    // Step 6: Student 1 tries to appeal Student 2's submission -> 403 Problem Details.
    const crossAppealRes = await request(app)
      .post(`/api/v1/submissions/${sub2Id}/appeals`)
      .set('Authorization', 'Bearer student-token')
      .send({ reviewItemId, reason: 'Trying to appeal another submission.' });
    expect(crossAppealRes.status).toBe(403);
    expect(crossAppealRes.headers['content-type']).toContain(
      'application/problem+json'
    );
    expect(crossAppealRes.body.type).toContain('/forbidden-submission-access');

    // Step 5: Student 2 appeals -> TA rejects with reason -> student sees reason.
    const appealRes = await request(app)
      .post(`/api/v1/submissions/${sub2Id}/appeals`)
      .set('Authorization', 'Bearer student-token-2')
      .send({ reviewItemId, reason: 'std::sort was inside a comment.' });
    expect(appealRes.status).toBe(201);
    const appealId = appealRes.body.id as string;

    const rejectRes = await request(app)
      .post(
        `/api/v1/classes/class-1/labs/${labId}/appeals/${appealId}/decision`
      )
      .set('Authorization', 'Bearer ta-class-1')
      .send({ decision: 'reject', reason: 'Confirmed active call on line 1.' });
    expect(rejectRes.status).toBe(200);
    expect(rejectRes.body.appeal.status).toBe('rejected');

    // FAQ-14: Student 2 cannot reopen / appeal the same deduction a second time -> 409.
    const duplicateAppealRes = await request(app)
      .post(`/api/v1/submissions/${sub2Id}/appeals`)
      .set('Authorization', 'Bearer student-token-2')
      .send({ reviewItemId, reason: 'Please reconsider.' });
    expect(duplicateAppealRes.status).toBe(409);
    expect(duplicateAppealRes.headers['content-type']).toContain(
      'application/problem+json'
    );
    expect(duplicateAppealRes.body.type).toContain('/appeal-already-exists');

    // Verify Student 2 sees the rejection reason.
    const s2AfterReject = await request(app)
      .get(`/api/v1/submissions/${sub2Id}`)
      .set('Authorization', 'Bearer student-token-2');
    expect(s2AfterReject.body.appeals[0].status).toBe('rejected');
    expect(s2AfterReject.body.appeals[0].decisionReason).toBe(
      'Confirmed active call on line 1.'
    );

    // FAQ-12 & FAQ-14: TA adjusts mark / removes deduction after publish with audit log.
    const adjustRes = await request(app)
      .post(
        `/api/v1/classes/class-1/labs/${labId}/submissions/${sub2Id}/adjust`
      )
      .set('Authorization', 'Bearer ta-class-1')
      .send({
        reviewItemId,
        removeDeduction: true,
        reason: 'Re-checked source manually; helper macro was unused.',
      });
    expect(adjustRes.status).toBe(200);
    expect(adjustRes.body.mark.score).toBe(10);
    expect(adjustRes.body.adjustment.oldScore).toBe(7);
    expect(adjustRes.body.adjustment.newScore).toBe(10);
    expect(adjustRes.body.adjustment.decidedBy).toBe('ta-001');
    expect(typeof adjustRes.body.adjustment.decidedAt).toBe('string');

    // Student 2 sees updated score and audit history.
    const s2AfterAdjust = await request(app)
      .get(`/api/v1/submissions/${sub2Id}`)
      .set('Authorization', 'Bearer student-token-2');
    expect(s2AfterAdjust.body.score).toBe(10);
    expect(s2AfterAdjust.body.deductions[0].removed).toBe(true);
    expect(s2AfterAdjust.body.scoreAdjustments).toHaveLength(1);
    expect(s2AfterAdjust.body.scoreAdjustments[0].decidedBy).toBe('ta-001');
  });

  it('allows reading auth/me and hides test case IO from students', async () => {
    const meRes = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', 'Bearer student-token');
    expect(meRes.status).toBe(200);
    expect(meRes.body.role).toBe('student');

    const labsRes = await request(app)
      .get('/api/v1/classes/class-1/labs')
      .set('Authorization', 'Bearer student-token');
    expect(labsRes.status).toBe(200);
    for (const lab of labsRes.body.items) {
      expect(lab.testCases).toBeUndefined();
    }
  });
});
