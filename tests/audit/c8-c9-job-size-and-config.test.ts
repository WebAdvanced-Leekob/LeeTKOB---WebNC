import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { JudgeWorker } from '../../src/queue/judge-worker.js';
import {
  defaultSubmissionQueue,
  SubmissionQueue,
} from '../../src/queue/submission-queue.js';
import * as sandboxRunner from '../../src/sandbox/runner.js';
import { DataStore, defaultDataStore } from '../../src/store/data-store.js';
import { ACCEPTED, createLab, S1, submit } from './helpers.js';

const root = path.resolve(__dirname, '../..');

afterEach(() => {
  vi.restoreAllMocks();
});

describe('C8: a submission does not carry a copy of the test data', () => {
  it('stores and queues the job without testCases', async () => {
    const labId = await createLab();
    const id = (await submit(labId, S1)).body.submissionId as string;
    expect(defaultDataStore.getSubmission(id)).not.toHaveProperty('testCases');
    expect(await defaultSubmissionQueue.getJob(id)).not.toHaveProperty(
      'testCases'
    );
  });

  it("judges with the lab's tests, read when the job runs", async () => {
    const store = new DataStore();
    const queue = new SubmissionQueue();
    const testCases = [
      { id: 't1', input: '1', expectedOutput: '1' },
      { id: 't2', input: '2', expectedOutput: '2' },
    ];
    store.createLab({
      id: 'lab-c8',
      classId: 'class-1',
      title: 'Lab',
      statement: '',
      testCases,
      constraints: [],
    });
    const job = {
      submissionId: 'sub-c8',
      labId: 'lab-c8',
      studentAnonymousId: 'std-1',
      sourceCode: 'int main(){}',
    };
    store.createSubmission(job);
    await queue.enqueue(job);
    const run = vi
      .spyOn(sandboxRunner, 'runSandboxCode')
      .mockResolvedValue({ ...ACCEPTED, totalTests: 2, passedTests: 2 });

    await new JudgeWorker(queue, store).startAndDrain();
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ testCases }));
    expect(store.getSubmission('sub-c8')?.status).toBe('completed');
  });

  it('still honours tests carried by an older queued job', async () => {
    const store = new DataStore();
    const queue = new SubmissionQueue();
    const carried = [{ id: 'old', input: '', expectedOutput: '' }];
    store.createLab({
      id: 'lab-old',
      classId: 'class-1',
      title: 'Lab',
      statement: '',
      testCases: [{ id: 'new', input: '', expectedOutput: '' }],
      constraints: [],
    });
    const job = {
      submissionId: 'sub-old',
      labId: 'lab-old',
      studentAnonymousId: 'std-1',
      sourceCode: 'int main(){}',
      testCases: carried,
    };
    store.createSubmission(job);
    await queue.enqueue(job);
    const run = vi
      .spyOn(sandboxRunner, 'runSandboxCode')
      .mockResolvedValue(ACCEPTED);
    await new JudgeWorker(queue, store).startAndDrain();
    expect(run).toHaveBeenCalledWith(
      expect.objectContaining({ testCases: carried })
    );
  });
});

describe('C9: configuration stays in step', () => {
  it('does not load .env from a library module (tests never read a local .env)', () => {
    const src = fs.readFileSync(
      path.join(root, 'src/checker/llm-client.ts'),
      'utf8'
    );
    expect(src).not.toContain("import 'dotenv/config'");
  });

  it('documents every setting the deployment needs in .env.example', () => {
    const example = fs.readFileSync(path.join(root, '.env.example'), 'utf8');
    const keys = new Set(
      [...example.matchAll(/^\s*#?\s*([A-Z][A-Z0-9_]+)=/gm)].map((m) => m[1])
    );
    for (const key of [
      'MODEL_PROVIDER',
      'MODEL_NAME',
      'GEMINI_API_KEY',
      'MODEL_PROMPT_PRICE_PER_M',
      'MODEL_COMPLETION_PRICE_PER_M',
      'MODEL_SPENDING_CAP_USD',
      'LAB_COST_CAP_USD',
      'MODEL_TOTAL_CAP_USD',
      'OBS_READONLY_TOKEN',
      'SEED_ADMIN_TOKEN',
      'SEED_TA1_TOKEN',
      'SEED_TA2_TOKEN',
      'SEED_STUDENT1_TOKEN',
      'SEED_STUDENT2_TOKEN',
      'SLO_JUDGE_LATENCY_MS',
      'WORKER_CONCURRENCY',
      'LLM_TIMEOUT_MS',
    ]) {
      expect(keys, key).toContain(key);
    }
    // Read nowhere in the code: it only misled (the stores are JSON files).
    expect(keys).not.toContain('DATABASE_URL');
  });
});
