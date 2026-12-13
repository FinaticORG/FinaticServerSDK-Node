#!/usr/bin/env node
/**
 * Write a real CHANGELOG entry for a release from conventional commits.
 *
 *   node scripts/release-changelog.mjs --version 1.2.3 [--to HEAD] [--from v1.2.2] [--file CHANGELOG.md] [--print]
 *
 * Commits come from `git log --no-merges <from>..<to>`; <from> defaults to the
 * latest `v[0-9]*` tag reachable from <to>'s parent. Squash/promotion commits whose body
 * lists conventional bullets (`* feat(v1): ...`) contribute those bullets.
 * Release/sync commits and duplicates are skipped. A top `## Unreleased`
 * section is folded into the new entry under "Notes". No dependencies.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const CONVENTIONAL = /^(\w+)(?:\(([^)]*)\))?(!)?:\s+(.+)$/;
const BULLET = /^\s*[*-]\s+(.+)$/;
const SECTIONS = [
  ['breaking', 'Breaking changes'],
  ['feat', 'Features'],
  ['fix', 'Fixes'],
  ['perf', 'Performance'],
  ['other', 'Other changes'],
];

/** Internal tracker ids (FIN-123) never go into the published changelog. */
export function stripInternalRefs(text) {
  return text
    .replace(/\s*\((?:FIN-\d+[,\s]*)+\)/g, '')
    .replace(/\s*\bFIN-\d+\b:?/g, '')
    .trim();
}

/** Parse one conventional line; null when it is not conventional. */
export function parseConventional(line) {
  const match = CONVENTIONAL.exec(line.trim());
  if (!match) {
    return null;
  }
  const [, type, scope, bang, description] = match;
  return {
    type: type.toLowerCase(),
    scope: scope || null,
    breaking: Boolean(bang),
    description: stripInternalRefs(description),
  };
}

function isReleaseNoise(parsed, subject) {
  if (/^Merge (pull request|branch|remote-tracking)/i.test(subject)) {
    return true;
  }
  return Boolean(parsed && parsed.type === 'chore' && parsed.scope === 'release');
}

function normalizeKey(entry) {
  return `${entry.type}|${entry.scope ?? ''}|${entry.description
    .replace(/\s*\(#\d+\)/g, '')
    .trim()
    .toLowerCase()}`;
}

/**
 * Turn raw commits ({subject, body}) into changelog entries.
 * @param {{subject: string, body: string}[]} commits newest first
 */
export function collectEntries(commits) {
  const entries = [];
  const seen = new Set();
  const push = (parsed, fallbackSubject) => {
    const entry = parsed ?? {
      type: 'other',
      scope: null,
      breaking: false,
      description: stripInternalRefs(fallbackSubject),
    };
    const key = normalizeKey(entry);
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    entries.push(entry);
  };

  for (const { subject, body } of commits) {
    const parsed = parseConventional(subject);
    const bullets = (body || '')
      .split('\n')
      .map((line) => BULLET.exec(line)?.[1])
      .filter(Boolean)
      .map((line) => parseConventional(line))
      .filter((item) => item && !isReleaseNoise(item, ''));
    if (bullets.length > 0 && (isReleaseNoise(parsed, subject) || /promote|sync/i.test(subject))) {
      bullets.forEach((item) => push(item));
      continue;
    }
    if (isReleaseNoise(parsed, subject)) {
      continue;
    }
    const entry = parsed ? { ...parsed } : null;
    if (entry && /^BREAKING[ -]CHANGE:/m.test(body || '')) {
      entry.breaking = true;
    }
    push(entry, subject.trim());
  }
  return entries;
}

function sectionOf(entry) {
  if (entry.breaking) {
    return 'breaking';
  }
  return ['feat', 'fix', 'perf'].includes(entry.type) ? entry.type : 'other';
}

function formatEntry(entry) {
  const scope = entry.scope ? `**${entry.scope}:** ` : '';
  const prefix = ['feat', 'fix', 'perf', 'other'].includes(entry.type) ? '' : `${entry.type}: `;
  return `- ${prefix}${scope}${entry.description}`;
}

/** Render a `## <version>` entry. `notes` is the folded Unreleased body. */
export function renderEntry(version, entries, notes = '') {
  const lines = [`## ${version}`, ''];
  for (const [key, title] of SECTIONS) {
    const items = entries.filter((entry) => sectionOf(entry) === key);
    if (items.length === 0) {
      continue;
    }
    lines.push(`### ${title}`, '', ...items.map(formatEntry), '');
  }
  if (notes.trim()) {
    lines.push('### Notes', '', notes.trim(), '');
  }
  if (lines.length === 2) {
    lines.push('- No user-facing changes.', '');
  }
  return lines.join('\n');
}

/** Insert the entry below `# Changelog`, folding a leading `## Unreleased` section. */
export function insertEntry(changelog, version, entries) {
  let text = changelog.trim() ? changelog : '# Changelog\n';
  if (new RegExp(`^## ${version.replace(/\./g, '\\.')}\\s*$`, 'm').test(text)) {
    return text;
  }
  const header = /^# Changelog[^\n]*\n+/.exec(text);
  const head = header ? header[0] : '# Changelog\n\n';
  let rest = header ? text.slice(head.length) : text;
  let notes = '';
  const unreleased = /^## Unreleased[^\n]*\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(rest);
  if (unreleased && unreleased.index === 0) {
    notes = unreleased[1];
    rest = rest.slice(unreleased[0].length);
  }
  const entry = renderEntry(version, entries, notes);
  return `${head.replace(/\n+$/, '\n\n')}${entry}\n${rest.replace(/^\n+/, '')}`;
}

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8' });
}

/** Read commits between the previous release tag and `to`. */
export function readCommits(to = 'HEAD', from) {
  let base = from;
  if (!base) {
    try {
      // Describe the parent so a tagged <to> resolves to the previous release.
      base = git(['describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*', `${to}^`]).trim();
    } catch {
      base = '';
    }
  }
  const range = base ? `${base}..${to}` : to;
  const raw = git(['log', '--no-merges', '--format=%s%x1f%b%x1e', range]);
  return raw
    .split('\x1e')
    .map((chunk) => chunk.replace(/^\n+/, ''))
    .filter((chunk) => chunk.trim())
    .map((chunk) => {
      const [subject, body = ''] = chunk.split('\x1f');
      return { subject: subject.trim(), body };
    });
}

function parseArgs(argv) {
  const args = { to: 'HEAD', file: 'CHANGELOG.md', print: false };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === '--print') {
      args.print = true;
    } else if (['--version', '--to', '--from', '--file'].includes(flag)) {
      args[flag.slice(2)] = argv[(i += 1)];
    } else {
      throw new Error(`Unknown argument: ${flag}`);
    }
  }
  if (!args.version) {
    throw new Error('--version is required');
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const entries = collectEntries(readCommits(args.to, args.from));
  if (args.print) {
    process.stdout.write(`${renderEntry(args.version, entries)}\n`);
    return;
  }
  const current = existsSync(args.file) ? readFileSync(args.file, 'utf8') : '';
  const next = insertEntry(current, args.version, entries);
  if (next !== current) {
    writeFileSync(args.file, next);
    console.log(`${args.file}: added ${args.version} (${entries.length} entries)`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main();
}
