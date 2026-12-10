#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const IGNORE_FILES = new Set([
  'scripts/check-secrets.mjs',
  'scripts/check-secrets.sh',
  'scripts/verify-submission.mjs',
  'scripts/verify-submission.sh',
]);

const SECRET_RULES = [
  { name: 'Google API key (AIza...)', regex: /AIza[0-9A-Za-z_-]{35}/g },
  { name: 'Private key PEM header', regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  { name: 'GitHub PAT', regex: /\b(ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g },
  {
    name: 'Hardcoded Bearer token',
    regex: /Bearer\s+(?!\$|<|your[_-]|example|token|dummy|test)[A-Za-z0-9._+/=-]{24,}/g,
  },
  {
    name: 'Hardcoded 40-char API token assignment',
    regex:
      /(CLOUDFLARE_API_TOKEN|CLOUDFLARE_ACCOUNT_ID|GEMINI_API_KEY|MAPS_API_KEY|FIREBASE_TOKEN|PRIVATE_KEY|API_TOKEN|AUTH_TOKEN)\s*[:=]\s*['"]?[A-Za-z0-9_+/=-]{32,}['"]?/g,
  },
];

function parseArgs(argv) {
  const paths = [];
  let includeHistory = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--history') {
      includeHistory = true;
    } else if (arg === '--paths') {
      const next = argv[i + 1];
      if (next) {
        paths.push(...next.split(',').filter(Boolean));
        i += 1;
      }
    }
  }
  return { paths, includeHistory };
}

function listFiles(scopePaths) {
  const args = ['ls-files', '-z'];
  if (scopePaths.length > 0) {
    args.push('--', ...scopePaths);
  }
  const trackedRaw = execFileSync('git', args, { encoding: 'utf8' });

  const untrackedArgs = ['ls-files', '--others', '--exclude-standard', '-z'];
  if (scopePaths.length > 0) {
    untrackedArgs.push('--', ...scopePaths);
  }
  const untrackedRaw = execFileSync('git', untrackedArgs, { encoding: 'utf8' });

  return [
    ...new Set(
      `${trackedRaw}${untrackedRaw}`
        .split('\0')
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ];
}

function scanText(label, content, findings) {
  const lines = content.split(/\r?\n/);
  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx] ?? '';
    for (const rule of SECRET_RULES) {
      rule.regex.lastIndex = 0;
      if (rule.regex.test(line)) {
        findings.push(`${label}:${idx + 1} matched ${rule.name}`);
      }
    }
  }
}

function main() {
  const { paths, includeHistory } = parseArgs(process.argv.slice(2));
  const files = listFiles(paths);
  const findings = [];

  for (const relPath of files) {
    if (IGNORE_FILES.has(relPath)) continue;
    if (/(^|\/)\.env(?!\.example$)/.test(relPath)) {
      findings.push(`Forbidden env file present in git scope: ${relPath}`);
      continue;
    }
    if (!fs.existsSync(relPath)) continue;
    const stat = fs.statSync(relPath);
    if (!stat.isFile() || stat.size > 2 * 1024 * 1024) continue;

    const text = fs.readFileSync(relPath, 'utf8');
    scanText(relPath, text, findings);
  }

  if (includeHistory) {
    let hasHead = false;
    try {
      execFileSync('git', ['rev-parse', '--verify', 'HEAD'], { stdio: 'ignore' });
      hasHead = true;
    } catch {
      hasHead = false;
    }
    if (hasHead) {
      const diffLog = execFileSync('git', ['log', '-p', '--all', '--no-color'], {
        encoding: 'utf8',
        maxBuffer: 32 * 1024 * 1024,
      });
      for (const rule of SECRET_RULES) {
        rule.regex.lastIndex = 0;
        if (rule.regex.test(diffLog)) {
          findings.push(`Git history matched ${rule.name}`);
        }
      }
    }
  }

  if (findings.length > 0) {
    for (const finding of findings) {
      process.stderr.write(`SECRET_ALERT: ${finding}\n`);
    }
    process.exit(1);
  }

  process.stdout.write(`check:secrets OK — scanned ${files.length} files\n`);
}

main();
