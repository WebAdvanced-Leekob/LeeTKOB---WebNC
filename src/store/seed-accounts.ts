import { DataStore, defaultDataStore } from './data-store.js';
import type { AuthUser } from '../types/review-queue.types.js';

// Demo Bearer tokens preserve the existing authentication contract.
const TEST_ACCOUNTS: ReadonlyArray<{ token: string; user: AuthUser }> = [
  {
    token: 'admin-token',
    user: {
      id: 'admin-001',
      username: 'admin_root',
      role: 'admin',
      assignedClassIds: [],
    },
  },
  {
    token: 'ta-class-1',
    user: {
      id: 'ta-001',
      username: 'ta_instructor_1',
      role: 'ta',
      assignedClassIds: ['class-1'],
    },
  },
  {
    token: 'ta-class-2',
    user: {
      id: 'ta-002',
      username: 'ta_instructor_2',
      role: 'ta',
      assignedClassIds: ['class-2'],
    },
  },
  {
    token: 'student-token',
    user: {
      id: 'std-100',
      username: 'student_user_1',
      role: 'student',
      assignedClassIds: ['class-1'],
    },
  },
  {
    token: 'student-token-2',
    user: {
      id: 'std-200',
      username: 'student_user_2',
      role: 'student',
      assignedClassIds: ['class-1'],
    },
  },
];

/** Environment variable that replaces each demo token (same order as TEST_ACCOUNTS). */
const SEED_TOKEN_ENV: Readonly<Record<string, string>> = {
  'admin-token': 'SEED_ADMIN_TOKEN',
  'ta-class-1': 'SEED_TA1_TOKEN',
  'ta-class-2': 'SEED_TA2_TOKEN',
  'student-token': 'SEED_STUDENT1_TOKEN',
  'student-token-2': 'SEED_STUDENT2_TOKEN',
};

/**
 * The seed accounts, with each public demo token replaced by its SEED_* value
 * when that variable is set. Unset variables keep the demo token, which is
 * fine for development and tests and refused in production (see below).
 */
export function resolveSeedAccounts(
  env: NodeJS.ProcessEnv = process.env
): Array<{ token: string; user: AuthUser; envName: string; isDemo: boolean }> {
  return TEST_ACCOUNTS.map(({ token, user }) => {
    const envName = SEED_TOKEN_ENV[token]!;
    const configured = env[envName]?.trim();
    return {
      token: configured || token,
      user,
      envName,
      isDemo: !configured,
    };
  });
}

/** Seed on development startup or on the first use of an empty store. */
export function seedAccounts(
  store: DataStore = defaultDataStore,
  environment = process.env.NODE_ENV
): number {
  if (environment === 'production' && store.getAccountCount() > 0) return 0;

  let created = 0;
  for (const { token, user } of resolveSeedAccounts()) {
    if (store.createAccount(token, user)) created += 1;
  }
  return created;
}

/**
 * Production startup guard. The demo tokens are in the public repository, so
 * a production API refuses to start until every SEED_* token is set (unless
 * ALLOW_DEMO_TOKENS=1 is set on purpose), adds any configured account that a
 * persisted store is missing, and revokes demo tokens left in that store.
 * Returns the demo tokens it revoked.
 */
export function secureProductionAccounts(
  store: DataStore = defaultDataStore,
  env: NodeJS.ProcessEnv = process.env
): string[] {
  if (env.NODE_ENV !== 'production') return [];
  const accounts = resolveSeedAccounts(env);
  const allowDemo = env.ALLOW_DEMO_TOKENS === '1';
  const missing = accounts.filter((a) => a.isDemo).map((a) => a.envName);
  if (missing.length > 0 && !allowDemo) {
    throw new Error(
      `Refusing to start in production with public demo tokens: set ${missing.join(', ')} (or ALLOW_DEMO_TOKENS=1 on purpose).`
    );
  }
  for (const { token, user } of accounts) {
    store.createAccount(token, user);
  }
  if (allowDemo) return [];
  const configured = new Set(accounts.map((a) => a.token));
  return TEST_ACCOUNTS.map((a) => a.token).filter(
    (demo) => !configured.has(demo) && store.removeAccount(demo)
  );
}
