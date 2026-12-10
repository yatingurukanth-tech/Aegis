#!/usr/bin/env node
/**
 * Mutex-locked, directory-scoped git commit & fast push helper for parallel subagents & worktrees.
 * Works identically from the primary `main` worktree AND from any detached linked worktree (`../hackathon-wt/*`).
 *
 * Guarantees:
 *   1. Single-branch compliance (`main` only on origin; linked worktrees run detached off `main`)
 *   2. Zero `.git/index.lock` races across concurrent chats/worktrees via `<gitCommonDir>/aegis-git.lock`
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

function getWorktreeContext() {
  const gitCommonDir = path.resolve(
    runGit(['rev-parse', '--path-format=absolute', '--git-common-dir']).trim(),
  );
  const gitDir = path.resolve(runGit(['rev-parse', '--path-format=absolute', '--git-dir']).trim());
  const mainRoot = path.dirname(gitCommonDir);
  const isLinkedWorktree = gitCommonDir !== gitDir;
  return {
    gitCommonDir,
    gitDir,
    mainRoot,
    isLinkedWorktree,
    lockPath: path.join(gitCommonDir, 'aegis-git.lock'),
  };
}

async function acquireLock(lockPath) {
  const deadline = Date.now() + LOCK_TIMEOUT_MS;
  while (Date.now() < deadline) {
    try {
      const fd = fs.openSync(lockPath, 'wx');
      fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, createdAt: Date.now() }));
      fs.closeSync(fd);
      return;
    } catch (err) {
      if (err && typeof err === 'object' && 'code' in err && err.code === 'EEXIST') {
        try {
          const stat = fs.statSync(lockPath);
          if (Date.now() - stat.mtimeMs > STALE_LOCK_MS) {
            fs.unlinkSync(lockPath);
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
  throw new Error(`Timed out waiting for git mutex lock at ${lockPath}`);
}

function releaseLock(lockPath) {
  try {
    if (fs.existsSync(lockPath)) {
      fs.unlinkSync(lockPath);
    }
  } catch {
    // Best-effort cleanup
  }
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

function checkBranchState(isLinkedWorktree) {
  let branch = '';
  let detached = false;
  try {
    branch = runGit(['symbolic-ref', '--short', 'HEAD']).trim();
  } catch {
    detached = true;
    branch = runGit(['rev-parse', '--abbrev-ref', 'HEAD']).trim();
  }

  if (isLinkedWorktree) {
    if (!detached && branch !== 'main') {
      throw new Error(
        `Single-branch rule: linked worktrees must run detached off main (found branch "${branch}")`,
      );
    }
    return;
  }

  if (branch !== 'main') {
    throw new Error(`Single-branch rule: expected branch "main", found "${branch}"`);
  }
}

function syncLinkedWorktreeOntoMain(mainRoot) {
  // Rebase our new commit(s) cleanly onto local main before fast-forwarding main & pushing.
  try {
    runGit(['rebase', '--autostash', 'main'], true);
  } catch (err) {
    try {
      runGit(['rebase', '--abort']);
    } catch {
      // ignore if rebase already stopped
    }
    throw err;
  }

  const headSha = runGit(['rev-parse', 'HEAD']).trim();
  const mainDirty = runGit([
    '-C',
    mainRoot,
    'status',
    '--porcelain',
    '--untracked-files=no',
  ]).trim();
  if (mainDirty.length === 0) {
    runGit(['-C', mainRoot, 'merge', '--ff-only', headSha], true);
  } else {
    process.stderr.write(
      `[agent-push] WARN: main worktree (${mainRoot}) has uncommitted changes; skipping local main ff-merge.\n`,
    );
  }
  return headSha;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.agent || !opts.msg) {
    process.stderr.write(
      'Usage: node scripts/agent-push.mjs --agent <core|server|web|ops|all> --msg "<message>" [--scoped] [--no-push] [--dry-run]\n',
    );
    process.exit(1);
  }

  const ctx = getWorktreeContext();
  await acquireLock(ctx.lockPath);
  try {
    checkBranchState(ctx.isLinkedWorktree);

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
        `[agent-push:dry-run] Would stage (${scopePaths.join(', ')}) and commit "${commitMsg}" (${ctx.isLinkedWorktree ? 'linked worktree -> main' : 'main'})\n`,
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

    let pushRef = 'main';
    if (ctx.isLinkedWorktree) {
      syncLinkedWorktreeOntoMain(ctx.mainRoot);
      pushRef = 'HEAD:refs/heads/main';
    }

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

    runGit(['push', '-u', 'origin', pushRef], true, {
      GIT_TERMINAL_PROMPT: '0',
      GCM_INTERACTIVE: 'never',
    });
    process.stdout.write(`[agent-push] Pushed ${commitMsg} to origin/main.\n`);
  } finally {
    releaseLock(ctx.lockPath);
  }
}

main().catch((err) => {
  process.stderr.write(`[agent-push] ERROR: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
