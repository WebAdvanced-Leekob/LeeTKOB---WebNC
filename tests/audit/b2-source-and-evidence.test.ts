import request from 'supertest';
import { describe, expect, it } from 'vitest';
import app from '../../src/app.js';
import { defaultDataStore } from '../../src/store/data-store.js';
import {
  ACCEPTED,
  createLab,
  decide,
  item,
  S1,
  S2,
  submit,
  TA,
} from './helpers.js';

const SOURCE = [
  '#include <algorithm>',
  'int main() {',
  '',
  '  std::sort(a, a + n);',
  '}',
].join('\r\n');

async function submittedLab() {
  const labId = await createLab();
  const sub = await submit(labId, S2, SOURCE);
  expect(sub.status).toBe(202);
  return { labId, submissionId: sub.body.submissionId as string };
}

function sourceUrl(labId: string, submissionId: string, classId = 'class-1') {
  return `/api/v1/classes/${classId}/labs/${labId}/submissions/${submissionId}/source`;
}

function expectProblem(res: request.Response, status: number, type: string) {
  expect(res.status).toBe(status);
  expect(res.headers['content-type']).toContain('application/problem+json');
  expect(res.body).toMatchObject({
    type: expect.stringContaining(type),
    title: expect.any(String),
    status,
    detail: expect.any(String),
    instance: expect.any(String),
  });
}

describe('B2: the TA sees the whole code (FAQ-09)', () => {
  it('returns every line of the submission, numbered from 1 like the evidence lines', async () => {
    const { labId, submissionId } = await submittedLab();
    const res = await request(app)
      .get(sourceUrl(labId, submissionId))
      .set('Authorization', TA);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toContain('no-store');
    expect(res.body).toEqual({
      submissionId,
      labId,
      studentAnonymousId: expect.any(String),
      lineCount: 5,
      lines: [
        { line: 1, text: '#include <algorithm>' },
        { line: 2, text: 'int main() {' },
        { line: 3, text: '' },
        { line: 4, text: '  std::sort(a, a + n);' },
        { line: 5, text: '}' },
      ],
    });
  });

  it('keeps the code away from students, other classes and other labs', async () => {
    const { labId, submissionId } = await submittedLab();
    const otherLab = await createLab();
    expectProblem(
      await request(app)
        .get(sourceUrl(labId, submissionId))
        .set('Authorization', S2),
      403,
      'student-access-forbidden'
    );
    expectProblem(
      await request(app)
        .get(sourceUrl(labId, submissionId))
        .set('Authorization', 'Bearer ta-class-2'),
      403,
      'forbidden-lab-access'
    );
    expectProblem(
      await request(app)
        .get(sourceUrl(otherLab, submissionId))
        .set('Authorization', TA),
      404,
      'submission-not-found'
    );
  });
});

describe('B2: choosing violation needs evidence lines (FAQ-09, FAQ-10)', () => {
  async function unsureItem() {
    const { labId, submissionId } = await submittedLab();
    const unsure = item(labId, submissionId, 'anon-b2', 'C2', 'unsure', 0);
    const sampledPass = item(labId, submissionId, 'anon-b2', 'C1', 'pass', 0);
    defaultDataStore.completeSubmission(submissionId, ACCEPTED, [
      { item: unsure },
      { item: sampledPass },
    ]);
    return { labId, unsure, sampledPass };
  }

  it('refuses a violation with no lines, empty lines or non-integer lines', async () => {
    const { labId, unsure } = await unsureItem();
    for (const evidenceLines of [undefined, [], [0], [1.5], ['4'], 4]) {
      expectProblem(
        await decide(labId, unsure.id, {
          decision: 'override',
          newVerdict: 'violation',
          ...(evidenceLines === undefined ? {} : { evidenceLines }),
        }),
        400,
        'evidence-required'
      );
    }
    expect(defaultDataStore.getReviewItem(unsure.id)).toMatchObject({
      verdict: 'unsure',
      status: 'pending',
    });
  });

  it('refuses lines past the end of the code or blank lines', async () => {
    const { labId, unsure } = await unsureItem();
    const res = await decide(labId, unsure.id, {
      decision: 'override',
      newVerdict: 'violation',
      evidenceLines: [3, 4, 99],
    });
    expectProblem(res, 400, 'invalid-evidence-lines');
    expect(res.body.invalidLines).toEqual([3, 99]);
    expect(defaultDataStore.getReviewItem(unsure.id)?.status).toBe('pending');
  });

  it('quotes the chosen lines from the stored code and logs them with the decision', async () => {
    const { labId, unsure } = await unsureItem();
    const res = await decide(labId, unsure.id, {
      decision: 'override',
      newVerdict: 'violation',
      reason: 'Calls std::sort',
      evidenceLines: [4, 1, 4],
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      verdict: 'violation',
      suggestedDeduction: 4,
      evidence: [
        { line: 1, text: '#include <algorithm>' },
        { line: 4, text: '  std::sort(a, a + n);' },
      ],
    });
    expect(defaultDataStore.getReviewItem(unsure.id)?.reviewDecision).toEqual({
      decision: 'override',
      newVerdict: 'violation',
      reason: 'Calls std::sort',
      evidenceLines: [1, 4],
    });
  });

  it('applies the same rule when the TA turns a sampled pass into a violation', async () => {
    const { labId, sampledPass } = await unsureItem();
    expectProblem(
      await decide(labId, sampledPass.id, {
        decision: 'override',
        newVerdict: 'violation',
      }),
      400,
      'evidence-required'
    );
    const res = await decide(labId, sampledPass.id, {
      decision: 'override',
      newVerdict: 'violation',
      evidenceLines: [4],
    });
    expect(res.status).toBe(200);
    expect(res.body.evidence).toEqual([
      { line: 4, text: '  std::sort(a, a + n);' },
    ]);
  });

  it('still lets the TA choose pass without pointing to any line', async () => {
    const { labId, unsure } = await unsureItem();
    const res = await decide(labId, unsure.id, {
      decision: 'override',
      newVerdict: 'pass',
    });
    expect(res.status).toBe(200);
    expect(res.body.evidence).toEqual([]);
  });

  it('does not let a student from the class read another student code', async () => {
    const { labId, unsure } = await unsureItem();
    expectProblem(
      await request(app)
        .get(sourceUrl(labId, unsure.submissionId))
        .set('Authorization', S1),
      403,
      'student-access-forbidden'
    );
  });
});
