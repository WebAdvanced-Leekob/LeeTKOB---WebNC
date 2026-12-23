import request from 'supertest';
import { describe, expect, it } from 'vitest';
import app from '../../src/app.js';
import { defaultDataStore } from '../../src/store/data-store.js';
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

describe('A2: deductions always come from the lab constraint (FAQ-11)', () => {
  it('deducts the full constraint amount when the TA turns an unsure item into a violation', async () => {
    const labId = await createLab();
    const sub = await submit(labId, S2, 'std::sort(a,a+n);');
    const submissionId = sub.body.submissionId as string;
    const hard = item(labId, submissionId, 'std-200', 'C1', 'violation', 3);
    const unsure = item(labId, submissionId, 'std-200', 'C2', 'unsure', 0);
    defaultDataStore.completeSubmission(submissionId, ACCEPTED, [
      { item: hard },
      { item: unsure },
    ]);

    expect((await decide(labId, hard.id, { decision: 'confirm' })).status).toBe(
      200
    );
    const override = await decide(labId, unsure.id, {
      decision: 'override',
      newVerdict: 'violation',
      reason: 'No merge sort in the code',
      evidenceLines: [1],
    });
    expect(override.status).toBe(200);
    expect(override.body.suggestedDeduction).toBe(4);
    expect((await publish(labId)).status).toBe(200);

    const mark = await request(app)
      .get(`/api/v1/submissions/${submissionId}`)
      .set('Authorization', S2);
    // FAQ-11 example: 10 - 3 - 4 = 3.
    expect(mark.body.score).toBe(3);
    expect(
      mark.body.deductions.map((d: { deduction: number }) => d.deduction)
    ).toEqual([3, 4]);
  });

  it('removes the suggested deduction when the TA overrides a violation to pass', async () => {
    const labId = await createLab();
    const sub = await submit(labId, S1);
    const submissionId = sub.body.submissionId as string;
    const hard = item(labId, submissionId, 'std-100', 'C1', 'violation', 3);
    defaultDataStore.completeSubmission(submissionId, ACCEPTED, [
      { item: hard },
    ]);
    const res = await decide(labId, hard.id, {
      decision: 'override',
      newVerdict: 'pass',
      reason: 'False positive',
    });
    expect(res.body.suggestedDeduction).toBe(0);
    expect((await publish(labId)).status).toBe(200);
    const mark = await request(app)
      .get(`/api/v1/submissions/${submissionId}`)
      .set('Authorization', S1);
    expect(mark.body.score).toBe(10);
  });
});
