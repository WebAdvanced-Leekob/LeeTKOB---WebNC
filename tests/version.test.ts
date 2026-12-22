import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import app from '../src/app.js';
import { resetBuildVersionCache } from '../src/utils/version.js';

describe('GET /version', () => {
  const originalCommit = process.env.APP_COMMIT_HASH;

  afterEach(() => {
    if (originalCommit === undefined) {
      delete process.env.APP_COMMIT_HASH;
    } else {
      process.env.APP_COMMIT_HASH = originalCommit;
    }
    resetBuildVersionCache();
  });

  it('returns service metadata with commit hash and shortCommit', async () => {
    process.env.APP_COMMIT_HASH = 'abcdef1234567890abcdef1234567890abcdef12';
    resetBuildVersionCache();

    const res = await request(app).get('/version');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      service: 'leetkob-api',
      version: expect.any(String),
      commit: 'abcdef1234567890abcdef1234567890abcdef12',
      shortCommit: 'abcdef1',
    });
  });

  it('falls back to git commit or dev when env var is unset', async () => {
    delete process.env.APP_COMMIT_HASH;
    resetBuildVersionCache();

    const res = await request(app).get('/version');

    expect(res.status).toBe(200);
    expect(res.body.service).toBe('leetkob-api');
    expect(typeof res.body.commit).toBe('string');
    expect(res.body.commit.length).toBeGreaterThan(0);
    expect(typeof res.body.shortCommit).toBe('string');
    expect(res.body.shortCommit.length).toBeGreaterThan(0);
  });
});
