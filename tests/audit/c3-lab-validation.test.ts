import request from 'supertest';
import { describe, expect, it } from 'vitest';
import app from '../../src/app.js';
import { expectProblem } from './c-helpers.js';
import { TA } from './helpers.js';

const valid = {
  title: 'Sort',
  statement: 'Sort N integers.',
  testCases: [{ id: 't1', input: '2 1', expectedOutput: '1 2' }],
  constraints: [
    { id: 'C1', type: 'ban-list', description: 'No std::sort', deduction: 3 },
  ],
};

async function createWith(body: unknown) {
  return request(app)
    .post('/api/v1/classes/class-1/labs')
    .set('Authorization', TA)
    .send(body as object);
}

async function expectInvalid(body: unknown, param: string) {
  const res = await createWith(body);
  expectProblem(res, 400, 'invalid-lab-body');
  expect(res.body.invalidParams.map((p: { name: string }) => p.name)).toContain(
    param
  );
}

describe('C3: a lab must be gradable', () => {
  it('refuses a lab with no test (every compiling submission got 10)', async () => {
    await expectInvalid({ ...valid, testCases: [] }, 'testCases');
  });

  it('refuses incomplete test cases', async () => {
    await expectInvalid({ ...valid, testCases: [{}] }, 'testCases[0].input');
    await expectInvalid(
      { ...valid, testCases: [{ input: '1' }] },
      'testCases[0].expectedOutput'
    );
    await expectInvalid(
      {
        ...valid,
        testCases: [
          { id: 'a', input: '', expectedOutput: '' },
          { id: 'a', input: '', expectedOutput: '' },
        ],
      },
      'testCases[1].id'
    );
  });

  it('refuses constraints without description, with a bad deduction, type or duplicate id', async () => {
    const c = valid.constraints[0];
    await expectInvalid(
      { ...valid, constraints: [{ ...c, description: '' }] },
      'constraints[0].description'
    );
    await expectInvalid(
      { ...valid, constraints: [{ ...c, deduction: 11 }] },
      'constraints[0].deduction'
    );
    await expectInvalid(
      { ...valid, constraints: [{ ...c, deduction: '3' }] },
      'constraints[0].deduction'
    );
    await expectInvalid(
      { ...valid, constraints: [{ ...c, type: 'regex' }] },
      'constraints[0].type'
    );
    await expectInvalid(
      { ...valid, constraints: [c, { ...c }] },
      'constraints[1].id'
    );
  });

  it('refuses a deadline that is not a date or already passed', async () => {
    await expectInvalid({ ...valid, dueAt: 'tomorrow' }, 'dueAt');
    await expectInvalid(
      { ...valid, dueAt: new Date(Date.now() - 1000).toISOString() },
      'dueAt'
    );
  });

  it('numbers test cases the web form sends without ids', async () => {
    const res = await createWith({
      ...valid,
      testCases: [
        { input: '2 1', expectedOutput: '1 2' },
        { input: '1', expectedOutput: '1' },
      ],
    });
    expect(res.status).toBe(201);
    expect(res.body.testCases.map((t: { id: string }) => t.id)).toEqual([
      't1',
      't2',
    ]);
  });

  it('keeps a valid body exactly as sent', async () => {
    const res = await createWith(valid);
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      id: expect.any(String),
      classId: 'class-1',
      ...valid,
    });
  });
});
