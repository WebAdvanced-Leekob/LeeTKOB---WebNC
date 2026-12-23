import { describe, expect, it } from 'vitest';
import { DataStore } from '../../src/store/data-store.js';
import {
  resolveSeedAccounts,
  secureProductionAccounts,
} from '../../src/store/seed-accounts.js';

const SECRETS = {
  SEED_ADMIN_TOKEN: 'adm-secret',
  SEED_TA1_TOKEN: 'ta1-secret',
  SEED_TA2_TOKEN: 'ta2-secret',
  SEED_STUDENT1_TOKEN: 's1-secret',
  SEED_STUDENT2_TOKEN: 's2-secret',
};

describe('B1: production never runs with the public demo tokens', () => {
  it('refuses to start in production while a SEED_* token is unset', () => {
    const store = new DataStore();
    expect(() =>
      secureProductionAccounts(store, {
        NODE_ENV: 'production',
        SEED_ADMIN_TOKEN: 'adm-secret',
      } as NodeJS.ProcessEnv)
    ).toThrow(/SEED_TA1_TOKEN/);
  });

  it('creates the configured accounts and revokes demo tokens left in a persisted store', () => {
    const store = new DataStore();
    // A store from an earlier run that still holds the public demo tokens.
    store.createAccount('admin-token', {
      id: 'admin-001',
      username: 'admin_root',
      role: 'admin',
      assignedClassIds: [],
    });
    store.createAccount('ta-class-1', {
      id: 'ta-001',
      username: 'ta_instructor_1',
      role: 'ta',
      assignedClassIds: ['class-1'],
    });

    const revoked = secureProductionAccounts(store, {
      NODE_ENV: 'production',
      ...SECRETS,
    } as NodeJS.ProcessEnv);

    expect(revoked.sort()).toEqual(['admin-token', 'ta-class-1']);
    expect(store.getAccountByToken('admin-token')).toBeNull();
    expect(store.getAccountByToken('ta-class-1')).toBeNull();
    expect(store.getAccountByToken('adm-secret')?.role).toBe('admin');
    expect(store.getAccountByToken('ta1-secret')?.assignedClassIds).toEqual([
      'class-1',
    ]);
    expect(store.getAccountByToken('s2-secret')?.id).toBe('std-200');
  });

  it('keeps demo tokens only when ALLOW_DEMO_TOKENS=1 is set on purpose', () => {
    const store = new DataStore();
    expect(
      secureProductionAccounts(store, {
        NODE_ENV: 'production',
        ALLOW_DEMO_TOKENS: '1',
      } as NodeJS.ProcessEnv)
    ).toEqual([]);
    expect(store.getAccountByToken('admin-token')?.role).toBe('admin');
  });

  it('does nothing outside production, and maps every role to its own variable', () => {
    const store = new DataStore();
    expect(
      secureProductionAccounts(store, {
        NODE_ENV: 'development',
      } as NodeJS.ProcessEnv)
    ).toEqual([]);
    const accounts = resolveSeedAccounts(SECRETS as NodeJS.ProcessEnv);
    expect(accounts.map((a) => [a.token, a.user.role, a.user.id])).toEqual([
      ['adm-secret', 'admin', 'admin-001'],
      ['ta1-secret', 'ta', 'ta-001'],
      ['ta2-secret', 'ta', 'ta-002'],
      ['s1-secret', 'student', 'std-100'],
      ['s2-secret', 'student', 'std-200'],
    ]);
  });
});
