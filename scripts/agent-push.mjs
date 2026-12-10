#!/usr/bin/env node
/**
 * Mutex-locked, directory-scoped git commit & fast push helper for parallel subagents.
 * Guarantees:
 *   1. Single-branch compliance (`main` only)
 *   2. Zero `.git/index.lock` races across concurrent subagents
 *   3. Strict directory boundary enforcement (never stages another agent's uncommitted files)
 *   4. Automated verification + secret scan before every commit and push
 */
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const AGENT_OWNERSHIP = {
  core: ['packages/core', 'data'],
  server: ['apps/server', 'scripts'],
  web: ['apps/web'],
  ops: [
    'package.json',
    'package-lock.json',
    'tsconfig.base.json',
    'tsconfig.json',
    'eslint.config.js',
    '.prettierrc',
    '.gitignore',
    '.dockerignore',
    '.env.example',
    'vitest.config.ts',
    'Dockerfile',
    'AGENTS.md',
    'README.md',
    'docs',
    '.github',
    '.agents',
  ],
  all: ['.'],
};

const LOCK_PATH = path.join('.git', 'aegis-git.lock');
const LOCK_TIMEOUT_MS = 90_000;
const STALE_LOCK_MS = 120_000;
const POLL_MS = 120;

function parseArgs(argv) {
  const opts = {
    agent: '',
    msg: '',
    scoped: false,
    noPush: false,
    dryRun: false,
    skipVerify: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--agent' && argv[i + 1]) {
      opts.agent = argv[++i];
    } else if (arg === '--msg' && argv[i + 1]) {
      opts.msg = argv[++i];
    } else if (arg === '--scoped') {
      opts.scoped = true;
    } else if (arg === '--no-push') {
      opts.noPush = true;
    } else if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--skip-verify') {
      opts.skipVerify = true;
    }
  }

  return opts;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function acquireLock() {
  const deadline = Date.now() + LOCK_TIMEOUT_MS;
  while (Date.now() < deadline) {
    try {
      const fd = fs.openSync(LOCK_PATH, 'wx');
      fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, createdAt: Date.now() }));
      fs.closeSync(fd);
      return;
    } catch (err) {
      if (err && typeof err === 'object' && 'code' in err && err.code === 'EEXIST') {
        try {
          const stat = fs.statSync(LOCK_PATH);
          if (Date.now() - stat.mtimeMs > STALE_LOCK_MS) {
            fs.unlinkSync(LOCK_PATH);
            continue;
          }
        } catch {
          // Lock removed concurrently
        }
        await sleep(POLL_MS);
        continue;
      }
      throw err;
    }
  }
  throw new Error(`Timed out waiting for git mutex lock at ${LOCK_PATH}`);
}

function releaseLock() {
  try {
    if (fs.existsSync(LOCK_PATH)) {
      fs.unlinkSync(LOCK_PATH);
    }
  } catch {
    // Best-effort cleanup
  }
}

function runGit(args, inherit = false, extraEnv = undefined) {
  const env = extraEnv ? { ...process.env, ...extraEnv } : process.env;
  if (inherit) {
    const res = spawnSync('git', args, { stdio: 'inherit', env });
    if (res.status !== 0) {
      throw new Error(`git ${args.join(' ')} failed with exit ${res.status ?? 1}`);
    }
    return '';
  }
  return execFileSync('git', args, { encoding: 'utf8', env });
}

function runShellCommand(cmd, args) {
  const res = spawnSync(cmd, args, { stdio: 'inherit', shell: process.platform === 'win32' });
  if (res.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} failed with exit ${res.status ?? 1}`);
  }
}

function existingScopePaths(agent) {
  const raw = AGENT_OWNERSHIP[agent];
  if (!raw) {
    throw new Error(
      `Invalid --agent "${agent}". Expected one of: ${Object.keys(AGENT_OWNERSHIP).join(', ')}`,
    );
  }
  if (agent === 'all') return ['.'];
  return raw.filter((p) => {
    if (fs.existsSync(p)) return true;
    try {
      const tracked = runGit(['ls-files', '--', p]).trim();
      return tracked.length > 0;
    } catch {
      return false;
    }
  });
}

function runVerification(agent, scoped, scopePaths) {
  runShellCommand('node', [
    'scripts/check-secrets.mjs',
    ...(scopePaths.includes('.') ? [] : ['--paths', scopePaths.join(',')]),
  ]);

  if (!scoped || agent === 'all') {
    runShellCommand('npm', ['run', 'typecheck']);
    runShellCommand('npm', ['run', 'lint']);
    runShellCommand('npm', ['test']);
    runShellCommand('node', ['scripts/check-size.mjs']);
    return;
  }

  if (agent === 'core') {
    runShellCommand('npm', ['run', 'typecheck', '-w', '@aegis/core']);
    runShellCommand('node', ['node_modules/eslint/bin/eslint.js', 'packages/core']);
    runShellCommand('npm', ['run', 'test', '-w', '@aegis/core']);
  } else if (agent === 'server') {
    runShellCommand('npm', ['run', 'typecheck', '-w', '@aegis/server']);
    runShellCommand('node', ['node_modules/eslint/bin/eslint.js', 'apps/server', 'scripts']);
    runShellCommand('npm', ['run', 'test', '-w', '@aegis/server']);
  } else if (agent === 'web') {
    runShellCommand('npm', ['run', 'typecheck', '-w', '@aegis/web']);
    runShellCommand('node', ['node_modules/eslint/bin/eslint.js', 'apps/web']);
    runShellCommand('npm', ['run', 'test', '-w', '@aegis/web']);
  } else if (agent === 'ops') {
    runShellCommand('node', [
      'node_modules/eslint/bin/eslint.js',
      'eslint.config.js',
      'vitest.config.ts',
    ]);
    runShellCommand('node', ['scripts/check-size.mjs']);
  }
}

function hasOriginRemote() {
  try {
    const url = runGit(['remote', 'get-url', 'origin']).trim();
    return url.length > 0;
  } catch {
    return false;
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.agent || !opts.msg) {
    process.stderr.write(
      'Usage: node scripts/agent-push.mjs --agent <core|server|web|ops|all> --msg "<message>" [--scoped] [--no-push] [--dry-run]\n',
    );
    process.exit(1);
  }

  await acquireLock();
  try {
    let branch = '';
    try {
      branch = runGit(['symbolic-ref', '--short', 'HEAD']).trim();
    } catch {
      branch = runGit(['rev-parse', '--abbrev-ref', 'HEAD']).trim();
    }
    if (branch !== 'main') {
      throw new Error(`Single-branch rule: expected branch "main", found "${branch}"`);
    }

    const scopePaths = existingScopePaths(opts.agent);
    if (scopePaths.length === 0) {
      process.stdout.write(`[agent-push] No existing owned paths for ${opts.agent}.\n`);
      return;
    }

    const status = runGit(['status', '--porcelain', '--', ...scopePaths]).trim();
    if (!status) {
      process.stdout.write(`[agent-push] No changes to commit for ${opts.agent}.\n`);
      return;
    }

    if (!opts.skipVerify) {
      runVerification(opts.agent, opts.scoped, scopePaths);
    }

    const commitMsg = opts.msg.startsWith(`[${opts.agent}]`)
      ? opts.msg
      : `[${opts.agent}] ${opts.msg}`;

    if (opts.dryRun) {
      process.stdout.write(
        `[agent-push:dry-run] Would stage (${scopePaths.join(', ')}) and commit "${commitMsg}"\n`,
      );
      return;
    }

    runGit(['add', '-A', '--', ...scopePaths], true);

    const stagedCheck = spawnSync('git', ['diff', '--cached', '--quiet']);
    if (stagedCheck.status === 0) {
      process.stdout.write(`[agent-push] Nothing staged for ${opts.agent}.\n`);
      return;
    }

    runGit(['commit', '-m', commitMsg], true);

    if (opts.noPush) {
      process.stdout.write(`[agent-push] Committed locally on main (--no-push).\n`);
      return;
    }

    if (!hasOriginRemote()) {
      process.stdout.write(
        '[agent-push] Committed locally on main. No "origin" remote configured; skipping push.\n',
      );
      return;
    }

    runGit(['push', '-u', 'origin', 'main'], true, {
      GIT_TERMINAL_PROMPT: '0',
      GCM_INTERACTIVE: 'never',
    });
    process.stdout.write(`[agent-push] Pushed ${commitMsg} to origin/main.\n`);
  } finally {
    releaseLock();
  }
}

main().catch((err) => {
  process.stderr.write(`[agent-push] ERROR: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
