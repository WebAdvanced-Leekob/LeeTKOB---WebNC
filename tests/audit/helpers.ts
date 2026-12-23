/** Shared helpers for the PA#5 audit-fix regression tests. */
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { expect } from 'vitest';
import app from '../../src/app.js';
import type { StoredReviewQueueItem } from '../../src/store/data-store.js';
import type { Verdict } from '../../src/types/review-queue.types.js';

export const TA = 'Bearer ta-class-1';
export const S1 = 'Bearer student-token';
export const S2 = 'Bearer student-token-2';

export const ACCEPTED = {
  compileSuccess: true,
  compileOutput: '',
  status: 'ACCEPTED' as const,
  passedTests: 1,
  totalTests: 1,
  cpuTimeMs: 5,
  memoryKb: 1024,
  stdout: '1 2 3',
  stderr: '',
};

export async function createLab(extra: Record<string, unknown> = {}) {
  const res = await request(app)
    .post('/api/v1/classes/class-1/labs')
    .set('Authorization', TA)
    .send({
      title: 'Audit fix lab',
      statement: 'Sort N integers.',
      testCases: [{ id: 't1', input: '3\n3 1 2\n', expectedOutput: '1 2 3' }],
      constraints: [
        {
          id: 'C1',
          type: 'ban-list',
          description: 'Do not call `std::sort`',
          deduction: 3,
        },
        {
          id: 'C2',
          type: 'semantic',
          description: 'Implement merge sort yourself.',
          deduction: 4,
        },
      ],
      ...extra,
    });
  expect(res.status).toBe(201);
  return res.body.id as string;
}

export async function submit(
  labId: string,
  token: string,
  sourceCode = 'int main(){}'
) {
  return request(app)
    .post(`/api/v1/classes/class-1/labs/${labId}/submissions`)
    .set('Authorization', token)
    .send({ sourceCode });
}

export function item(
  labId: string,
  submissionId: string,
  studentAnonymousId: string,
  constraintId: string,
  verdict: Verdict,
  suggestedDeduction: number
): StoredReviewQueueItem {
  return {
    id: randomUUID(),
    labId,
    submissionId,
    studentAnonymousId,
    constraintId,
    constraintDescription: constraintId,
    verdict,
    suggestedDeduction,
    evidence:
      verdict === 'violation' ? [{ line: 1, text: 'std::sort(a,a+n);' }] : [],
    unsureReason: verdict === 'unsure' ? 'model_unsure' : null,
    status: 'pending',
    reviewedBy: null,
    reviewedAt: null,
  };
}

export async function decide(labId: string, itemId: string, body: object) {
  return request(app)
    .post(
      `/api/v1/classes/class-1/labs/${labId}/review-queue/${itemId}/decision`
    )
    .set('Authorization', TA)
    .send(body);
}

export async function publish(labId: string) {
  return request(app)
    .post(`/api/v1/classes/class-1/labs/${labId}/publish`)
    .set('Authorization', TA);
}
