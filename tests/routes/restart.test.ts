import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

describe('API restart with a persisted data store', () => {
  const original = process.env.DATA_STORE_PATH;
  let tmpDir: string | undefined;

  afterEach(() => {
    if (original === undefined) delete process.env.DATA_STORE_PATH;
    else process.env.DATA_STORE_PATH = original;
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
    tmpDir = undefined;
    vi.resetModules();
  });

  it('should load the API a second time without throwing and without duplicating the fixture', async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'leetkob-restart-'));
    process.env.DATA_STORE_PATH = path.join(tmpDir, 'data-store.json');

    vi.resetModules();
    const first = await import('../../src/app.js');
    expect(first.default).toBeDefined();
    const storeA = await import('../../src/store/data-store.js');
    const lab = '11111111-1111-4111-8111-111111111111';
    const before = storeA.defaultDataStore.getReviewQueue(lab, {
      status: 'all',
      verdict: 'all',
    }).pagination.totalItems;
    expect(before).toBeGreaterThan(0);

    // Simulate a process restart: new module graph, same persisted file.
    vi.resetModules();
    await expect(import('../../src/app.js')).resolves.toBeDefined();
    const storeB = await import('../../src/store/data-store.js');
    expect(
      storeB.defaultDataStore.getReviewQueue(lab, {
        status: 'all',
        verdict: 'all',
      }).pagination.totalItems
    ).toBe(before);
  });
});
