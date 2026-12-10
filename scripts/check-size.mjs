#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const MAX_TRACKED_BYTES = 5 * 1024 * 1024; // 5 MB (P2 limit)
const MAX_GIT_BYTES = 8 * 1024 * 1024; // 8 MB (P2 limit)
const MAX_TOTAL_BYTES = 10 * 1024 * 1024; // 10 MB (PromptWars hard cap)
const MAX_DATA_FILE_BYTES = 300 * 1024; // 300 KB (AGENTS.md limit)

const FORBIDDEN_PATH_RE = /(^|\/)(node_modules|dist|coverage)(\/|$)|(^|\/)\.env(?!\.example$)/;

function getDirSize(dirPath) {
  if (!fs.existsSync(dirPath)) return 0;
  let total = 0;
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      total += getDirSize(full);
    } else if (entry.isFile()) {
      total += fs.statSync(full).size;
    }
  }
  return total;
}

function getCandidateFiles() {
  const trackedRaw = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' });
  const untrackedRaw = execFileSync('git', ['ls-files', '--others', '--exclude-standard', '-z'], {
    encoding: 'utf8',
  });
  const set = new Set(
    `${trackedRaw}${untrackedRaw}`
      .split('\0')
      .map((s) => s.trim())
      .filter(Boolean),
  );
  return [...set];
}

function getGitCommonDir() {
  return execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
    encoding: 'utf8',
  }).trim();
}

function formatMb(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function main() {
  const files = getCandidateFiles();
  let trackedBytes = 0;
  const errors = [];

  for (const relPath of files) {
    if (FORBIDDEN_PATH_RE.test(relPath)) {
      errors.push(`Forbidden tracked/unignored path: ${relPath}`);
      continue;
    }
    if (!fs.existsSync(relPath)) continue;
    const stat = fs.statSync(relPath);
    if (!stat.isFile()) continue;

    trackedBytes += stat.size;

    if (relPath.startsWith('data/') && stat.size > MAX_DATA_FILE_BYTES) {
      errors.push(
        `Data file exceeds 300 KB limit (${(stat.size / 1024).toFixed(1)} KB): ${relPath}`,
      );
    }
  }

  const gitBytes = getDirSize(getGitCommonDir());

  if (trackedBytes > MAX_TRACKED_BYTES) {
    errors.push(`Tracked/candidate files exceed 5 MB limit: ${formatMb(trackedBytes)}`);
  }
  if (gitBytes > MAX_GIT_BYTES) {
    errors.push(`.git directory exceeds 8 MB limit: ${formatMb(gitBytes)}`);
  }
  if (trackedBytes + gitBytes >= MAX_TOTAL_BYTES) {
    errors.push(`Combined repo size must stay < 10 MB: ${formatMb(trackedBytes + gitBytes)}`);
  }

  if (errors.length > 0) {
    for (const err of errors) {
      process.stderr.write(`ERROR: ${err}\n`);
    }
    process.exit(1);
  }

  process.stdout.write(
    `check:size OK — files=${formatMb(trackedBytes)} (<5 MB), .git=${formatMb(gitBytes)} (<8 MB), total=${formatMb(trackedBytes + gitBytes)}\n`,
  );
}

main();
