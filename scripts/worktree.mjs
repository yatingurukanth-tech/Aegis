#!/usr/bin/env node
/**
 * Manage detached multi-worktree workspaces for parallel chats without violating
 * the single-branch (`main` only) repository rule.
 *
 * Commands:
 *   node scripts/worktree.mjs setup [--roles core,server,web,ops] [--no-install]
 *   node scripts/worktree.mjs add <name> [--no-install]
 *   node scripts/worktree.mjs sync
 *   node scripts/worktree.mjs status
 *   node scripts/worktree.mjs clean [--force]
 */
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_ROLES = ['core', 'server', 'web', 'ops'];

function runGit(args, cwd = process.cwd(), inherit = false) {
  if (inherit) {
    const res = spawnSync('git', args, { cwd, stdio: 'inherit' });
    if (res.status !== 0) {
      throw new Error(`git ${args.join(' ')} failed (exit ${res.status ?? 1})`);
    }
    return '';
  }
  return execFileSync('git', args, { cwd, encoding: 'utf8' });
}

function getPaths() {
  const gitCommonDir = path.resolve(
    runGit(['rev-parse', '--path-format=absolute', '--git-common-dir']).trim(),
  );
  const gitDir = path.resolve(runGit(['rev-parse', '--path-format=absolute', '--git-dir']).trim());
  const mainRoot = path.dirname(gitCommonDir);
  const wtBaseDir = path.resolve(mainRoot, '..', `${path.basename(mainRoot)}-wt`);
  return {
    gitCommonDir,
    gitDir,
    mainRoot,
    wtBaseDir,
    isLinkedWorktree: gitCommonDir !== gitDir,
  };
}

function parseWorktreeList(mainRoot) {
  const raw = runGit(['worktree', 'list', '--porcelain'], mainRoot);
  const items = [];
  let current = null;
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) {
      if (current) items.push(current);
      current = null;
      continue;
    }
    if (line.startsWith('worktree ')) {
      current = {
        path: path.resolve(line.slice('worktree '.length).trim()),
        detached: false,
        branch: '',
      };
    } else if (current && line.startsWith('HEAD ')) {
      current.head = line.slice('HEAD '.length).trim();
    } else if (current && line.startsWith('branch ')) {
      current.branch = line.slice('branch '.length).trim();
    } else if (current && line === 'detached') {
      current.detached = true;
    }
  }
  if (current) items.push(current);
  return items;
}

function syncEnvFile(mainRoot, wtDir) {
  const srcEnv = path.join(mainRoot, '.env');
  const dstEnv = path.join(wtDir, '.env');
  if (fs.existsSync(srcEnv) && !fs.existsSync(dstEnv)) {
    fs.copyFileSync(srcEnv, dstEnv);
    process.stdout.write(`  copied .env -> ${dstEnv}\n`);
  }
}

function installDeps(wtDir) {
  const nm = path.join(wtDir, 'node_modules');
  if (fs.existsSync(nm)) {
    process.stdout.write(`  node_modules already present in ${wtDir}\n`);
    return;
  }
  process.stdout.write(`  installing workspace deps in ${wtDir}...\n`);
  const res = spawnSync('npm', ['ci', '--prefer-offline', '--no-audit', '--no-fund'], {
    cwd: wtDir,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (res.status !== 0) {
    throw new Error(`npm ci failed in ${wtDir}`);
  }
}

function createWorktree(paths, name, noInstall) {
  fs.mkdirSync(paths.wtBaseDir, { recursive: true });
  const wtDir = path.join(paths.wtBaseDir, name);
  const existing = parseWorktreeList(paths.mainRoot).find(
    (w) => path.resolve(w.path).toLowerCase() === path.resolve(wtDir).toLowerCase(),
  );

  if (existing) {
    process.stdout.write(`[worktree] ${name} already exists at ${wtDir}\n`);
  } else {
    process.stdout.write(`[worktree] Creating detached worktree "${name}" at ${wtDir}...\n`);
    runGit(['worktree', 'add', '--detach', wtDir, 'main'], paths.mainRoot, true);
  }

  syncEnvFile(paths.mainRoot, wtDir);
  if (!noInstall) {
    installDeps(wtDir);
  }
  return wtDir;
}

function cmdSetup(argv) {
  const noInstall = argv.includes('--no-install');
  let roles = DEFAULT_ROLES;
  const rolesIdx = argv.indexOf('--roles');
  if (rolesIdx !== -1 && argv[rolesIdx + 1]) {
    roles = argv[rolesIdx + 1]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }

  const paths = getPaths();
  runGit(['worktree', 'prune'], paths.mainRoot, true);

  const created = [];
  for (const role of roles) {
    created.push({ role, dir: createWorktree(paths, role, noInstall) });
  }

  process.stdout.write('\nWorktrees ready (all detached off main — 0 extra branches):\n');
  for (const item of created) {
    process.stdout.write(`  ${item.role.padEnd(8)} -> ${item.dir}\n`);
  }
}

function cmdAdd(argv) {
  const noInstall = argv.includes('--no-install');
  const name = argv.find((a) => !a.startsWith('--'));
  if (!name) {
    throw new Error('Usage: node scripts/worktree.mjs add <name> [--no-install]');
  }
  const paths = getPaths();
  runGit(['worktree', 'prune'], paths.mainRoot, true);
  createWorktree(paths, name, noInstall);
}

function cmdSync() {
  const paths = getPaths();
  if (paths.isLinkedWorktree) {
    process.stdout.write(`[worktree] Rebasing ${process.cwd()} onto main...\n`);
    runGit(['rebase', '--autostash', 'main'], process.cwd(), true);
    return;
  }

  const worktrees = parseWorktreeList(paths.mainRoot).filter(
    (w) => path.resolve(w.path).toLowerCase() !== path.resolve(paths.mainRoot).toLowerCase(),
  );
  if (worktrees.length === 0) {
    process.stdout.write('[worktree] No linked worktrees to sync.\n');
    return;
  }
  for (const wt of worktrees) {
    process.stdout.write(`[worktree] Syncing ${wt.path} onto main...\n`);
    runGit(['rebase', '--autostash', 'main'], wt.path, true);
  }
}

function cmdStatus() {
  const paths = getPaths();
  const worktrees = parseWorktreeList(paths.mainRoot);
  for (const wt of worktrees) {
    const dirtyCount = runGit(['status', '--porcelain'], wt.path)
      .split(/\r?\n/)
      .filter(Boolean).length;
    const label = wt.detached ? 'detached' : wt.branch.replace('refs/heads/', '');
    const shortSha = (wt.head ?? '').slice(0, 7);
    process.stdout.write(`${wt.path}  [${label} @ ${shortSha}]  dirty=${dirtyCount}\n`);
  }
}

function cmdClean(argv) {
  const force = argv.includes('--force');
  const paths = getPaths();
  const worktrees = parseWorktreeList(paths.mainRoot).filter(
    (w) => path.resolve(w.path).toLowerCase() !== path.resolve(paths.mainRoot).toLowerCase(),
  );

  for (const wt of worktrees) {
    const args = ['worktree', 'remove', ...(force ? ['--force'] : []), wt.path];
    process.stdout.write(`[worktree] Removing ${wt.path}...\n`);
    runGit(args, paths.mainRoot, true);
  }
  runGit(['worktree', 'prune'], paths.mainRoot, true);
  if (fs.existsSync(paths.wtBaseDir) && fs.readdirSync(paths.wtBaseDir).length === 0) {
    fs.rmdirSync(paths.wtBaseDir);
  }
  process.stdout.write('[worktree] Cleaned all linked worktrees.\n');
}

function main() {
  const [sub, ...rest] = process.argv.slice(2);
  if (sub === 'setup') return cmdSetup(rest);
  if (sub === 'add') return cmdAdd(rest);
  if (sub === 'sync') return cmdSync();
  if (sub === 'status') return cmdStatus();
  if (sub === 'clean') return cmdClean(rest);

  process.stderr.write(
    'Usage: node scripts/worktree.mjs <setup|add|sync|status|clean> [options]\n',
  );
  process.exit(1);
}

main();
