import request from 'supertest';
import { describe, expect, it } from 'vitest';
import app from '../../src/app.js';
import { defaultObsStore } from '../../src/observability/obs-store.js';
import { defaultDataStore } from '../../src/store/data-store.js';
import { ADMIN } from './c-helpers.js';
import {
  ACCEPTED,
  createLab,
  decide,
  item,
  S2,
  submit,
  TA,
} from './helpers.js';

describe('C5: an administrator can open the review queue', () => {
  it('answers 200 to admin on both queue paths', async () => {
    const labId = await createLab();
    for (const url of [
      `/labs/${labId}/review-queue`,
      `/api/v1/classes/class-1/labs/${labId}/review-queue`,
    ]) {
      const res = await request(app).get(url).set('Authorization', ADMIN);
      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('pagination');
    }
  });

  it('still refuses a TA of another class', async () => {
    const labId = await createLab();
    const res = await request(app)
      .get(`/labs/${labId}/review-queue`)
      .set('Authorization', 'Bearer ta-class-2');
    expect(res.status).toBe(403);
  });
});

describe('C6: every verdict change is logged with the old verdict (FAQ-10)', () => {
  it('records who, when, the verdict before and after, for each decision', async () => {
    const labId = await createLab();
    const submissionId = (await submit(labId, S2, 'std::sort(a,a+n);')).body
      .submissionId as string;
    const unsure = item(labId, submissionId, 'std-200', 'C2', 'unsure', 0);
    defaultDataStore.completeSubmission(submissionId, ACCEPTED, [
      { item: unsure },
    ]);

    // Confirming an unsure item keeps it unsure; the TA then decides.
    expect(
      (await decide(labId, unsure.id, { decision: 'confirm' })).status
    ).toBe(200);
    expect(
      (
        await decide(labId, unsure.id, {
          decision: 'override',
          newVerdict: 'violation',
          reason: 'Calls std::sort',
          evidenceLines: [1],
        })
      ).status
    ).toBe(200);

    const history = await request(app)
      .get(
        `/api/v1/classes/class-1/labs/${labId}/review-queue/${unsure.id}/history`
      )
      .set('Authorization', TA);
    expect(history.status).toBe(200);
    expect(history.body.decisions).toEqual([
      {
        decidedBy: 'ta-001',
        decidedAt: expect.any(String),
        decision: 'confirm',
        previousVerdict: 'unsure',
        newVerdict: 'unsure',
      },
      {
        decidedBy: 'ta-001',
        decidedAt: expect.any(String),
        decision: 'override',
        previousVerdict: 'unsure',
        newVerdict: 'violation',
        reason: 'Calls std::sort',
        evidenceLines: [1],
      },
    ]);

    // The same record is in the structured log, found by the submission id.
    const logs = defaultObsStore.getLogs({ id: submissionId, limit: 50 });
    expect(
      logs.filter((l) => l.message === 'TA review decision recorded')
    ).toHaveLength(2);
    expect(logs[0].meta).toMatchObject({
      previousVerdict: 'unsure',
      newVerdict: 'violation',
      decidedBy: 'ta-001',
    });
  });

  it('refuses the history to a student', async () => {
    const labId = await createLab();
    const res = await request(app)
      .get(`/api/v1/classes/class-1/labs/${labId}/review-queue/x/history`)
      .set('Authorization', S2);
    expect(res.status).toBe(403);
  });
});
