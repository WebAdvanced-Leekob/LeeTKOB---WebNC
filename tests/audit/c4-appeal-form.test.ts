import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import app from '../../src/app.js';
import { expectProblem } from './c-helpers.js';
import { createLab, S1, S2, submit } from './helpers.js';

const publicDir = path.resolve(__dirname, '../../public');

describe('C4: walkthrough steps 2 and 6 can be done from the student page', () => {
  it('has an appeal form that is always on the student page', () => {
    const html = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');
    for (const id of [
      'studentAppealForm',
      'appealSubmissionId',
      'appealReviewItemId',
      'appealReason',
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    const js = fs.readFileSync(path.join(publicDir, 'app.js'), 'utf8');
    expect(js).toContain("$('studentAppealForm').addEventListener('submit'");
  });

  it('refuses what the form sends before Publish with 409 lab-not-published (step 2)', async () => {
    const labId = await createLab();
    const own = (await submit(labId, S2)).body.submissionId as string;
    // Before Publish the student has no deduction id; the form sends ''.
    const res = await request(app)
      .post(`/api/v1/submissions/${own}/appeals`)
      .set('Authorization', S2)
      .send({ reviewItemId: '', reason: 'I implemented merge sort myself.' });
    expectProblem(res, 409, 'lab-not-published');
  });

  it("refuses an appeal on another student's submission with 403 (step 6)", async () => {
    const labId = await createLab();
    const other = (await submit(labId, S2)).body.submissionId as string;
    const res = await request(app)
      .post(`/api/v1/submissions/${other}/appeals`)
      .set('Authorization', S1)
      .send({ reviewItemId: '', reason: 'Not mine, but trying.' });
    expectProblem(res, 403, 'forbidden-submission-access');
  });

  it('shows the problem type with the error, so the refusal matches the contract', () => {
    const js = fs.readFileSync(path.join(publicDir, 'app.js'), 'utf8');
    expect(js).toContain("problem.type.split('/').pop()");
  });
});
