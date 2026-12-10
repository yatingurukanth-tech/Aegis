#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';

function runCmd(cmd, args) {
  const result = spawnSync(cmd, args, { stdio: 'inherit', shell: process.platform === 'win32' });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

function checkBranches() {
  const localBranches = execFileSync('git', ['branch', '--format=%(refname:short)'], {
    encoding: 'utf8',
  })
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (localBranches.length > 0 && (localBranches.length !== 1 || localBranches[0] !== 'main')) {
    process.stderr.write(
      `ERROR: Single-branch rule violated. Local branches: ${localBranches.join(', ')}\n`,
    );
    process.exit(1);
  }

  const remoteBranches = execFileSync('git', ['branch', '-r', '--format=%(refname)'], {
    encoding: 'utf8',
  })
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !s.endsWith('/HEAD'))
    .map((s) => s.replace(/^refs\/remotes\//, ''));

  if (
    remoteBranches.length > 0 &&
    (remoteBranches.length !== 1 || remoteBranches[0] !== 'origin/main')
  ) {
    process.stderr.write(
      `ERROR: Remote must contain only origin/main. Found: ${remoteBranches.join(', ')}\n`,
    );
    process.exit(1);
  }
}

function checkRemoteUrl() {
  try {
    const remoteUrl = execFileSync('git', ['remote', 'get-url', 'origin'], {
      encoding: 'utf8',
    }).trim();
    if (!remoteUrl.endsWith('.git')) {
      process.stderr.write(
        `WARN: origin remote URL (${remoteUrl}) does not end in .git (submission form requires .git suffix).\n`,
      );
    } else {
      process.stdout.write(`Remote OK: ${remoteUrl}\n`);
    }
  } catch {
    process.stderr.write('WARN: origin remote not configured yet.\n');
  }
}

async function checkCloudRun(url) {
  const cleanUrl = url.replace(/\/+$/, '');
  const res = await fetch(`${cleanUrl}/healthz`);
  if (!res.ok) {
    process.stderr.write(`ERROR: ${cleanUrl}/healthz returned HTTP ${res.status}\n`);
    process.exit(1);
  }
  process.stdout.write(`Cloud Run /healthz OK (${res.status})\n`);
}

async function main() {
  checkBranches();
  checkRemoteUrl();
  runCmd('node', ['scripts/check-size.mjs']);
  runCmd('node', ['scripts/check-secrets.mjs', '--history']);
  runCmd('npm', ['run', 'format:check']);
  runCmd('npm', ['run', 'typecheck']);
  runCmd('npm', ['run', 'lint']);
  runCmd('npm', ['test']);
  runCmd('npm', ['run', 'build']);

  const cloudRunUrl = process.argv[2] ?? process.env.CLOUD_RUN_URL;
  if (cloudRunUrl) {
    await checkCloudRun(cloudRunUrl);
  }

  process.stdout.write('verify:submission OK\n');
}

main().catch((err) => {
  process.stderr.write(`ERROR: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
