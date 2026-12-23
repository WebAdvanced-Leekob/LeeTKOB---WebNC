/** Extra helpers for the C-group audit-fix tests. */
import type request from 'supertest';
import { expect } from 'vitest';

export const ADMIN = 'Bearer admin-token';

export function expectProblem(
  res: request.Response,
  status: number,
  type: string
) {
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

/** A deadline `ms` from now, as the API stores it. */
export function dueIn(ms: number): string {
  return new Date(Date.now() + ms).toISOString();
}
