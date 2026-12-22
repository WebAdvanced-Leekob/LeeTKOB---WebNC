import { execSync } from 'node:child_process';

export interface BuildVersionInfo {
  service: string;
  version: string;
  commit: string;
  shortCommit: string;
}

let cachedVersion: BuildVersionInfo | null = null;

function resolveCommitHash(): string {
  const envCommit =
    process.env.APP_COMMIT_HASH ??
    process.env.GIT_COMMIT ??
    process.env.COMMIT_SHA ??
    process.env.RENDER_GIT_COMMIT ??
    process.env.RAILWAY_GIT_COMMIT_SHA ??
    process.env.VERCEL_GIT_COMMIT_SHA;

  if (envCommit && envCommit.trim().length > 0) {
    return envCommit.trim();
  }

  try {
    const output = execSync('git rev-parse HEAD', {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (output.length > 0) {
      return output;
    }
  } catch {
    // Fallback when running outside a git checkout without env vars.
  }

  return 'dev';
}

export function getBuildVersion(): BuildVersionInfo {
  if (!cachedVersion) {
    const commit = resolveCommitHash();
    const shortCommit = commit === 'dev' ? 'dev' : commit.slice(0, 7);
    cachedVersion = {
      service: 'leetkob-api',
      version: process.env.npm_package_version ?? '1.0.0',
      commit,
      shortCommit,
    };
  }
  return cachedVersion;
}

export function resetBuildVersionCache(): void {
  cachedVersion = null;
}
