import { describe, expect, it } from 'vitest';
import { defaultDataStore } from '../../src/store/data-store.js';
import { ACCEPTED, createLab, publish, S1, S2, submit } from './helpers.js';

describe('A3: no submissions after Publish (FAQ-12)', () => {
  it('refuses a submission once the lab is published, with RFC 9457 problem details', async () => {
    const labId = await createLab();
    const sub = await submit(labId, S1);
    defaultDataStore.completeSubmission(
      sub.body.submissionId as string,
      ACCEPTED,
      []
    );
    expect((await publish(labId)).status).toBe(200);

    const late = await submit(labId, S2, 'std::sort(a,a+n);');
    expect(late.status).toBe(409);
    expect(late.headers['content-type']).toContain('application/problem+json');
    expect(late.body.type).toContain('/lab-already-published');
  });
});
