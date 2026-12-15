#!/usr/bin/env node
// Carry a published release's changelog entry onto develop (FinaticServerSDK-Node).
//
// The release workflow publishes from main and opens a version-bump PR to main. Without a
// matching change on develop, develop keeps the old version (so the X-Finatic-SDK header
// and the next patch bump start from the wrong number). The workflow therefore also builds
// a branch off develop: `npm version <v>` + sync-sdk-version, then this script moves the
// released entry into develop's CHANGELOG.md:
//   - bullets of a top "## Unreleased" section that the release folded in are removed
//     (anything added on develop after the release stays under Unreleased);
//   - the released "## <version>" section is inserted below what remains of Unreleased.
// Usage: node scripts/sync-release-to-develop.mjs --version 1.2.3 --released <released CHANGELOG.md>
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const VERSION_HEADING = /^## \d/;

/** Return the "## <version>" section (heading included, trailing blank lines trimmed). */
export function extractEntry(changelog, version) {
  const lines = changelog.split('\n');
  const start = lines.findIndex((line) => line.trim() === `## ${version}`);
  if (start === -1) {
    return null;
  }
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (lines[i].startsWith('## ')) {
      end = i;
      break;
    }
  }
  return lines.slice(start, end).join('\n').trimEnd();
}

function bulletBlocks(sectionLines) {
  // A bullet plus its indented continuation lines.
  const blocks = [];
  for (const line of sectionLines) {
    if (line.startsWith('- ')) {
      blocks.push([line]);
    } else if (blocks.length > 0 && /^\s+\S/.test(line)) {
      blocks[blocks.length - 1].push(line);
    }
  }
  return blocks;
}

const squash = (text) => text.replace(/\s+/g, ' ').trim();

/** Merge the released entry into develop's changelog; idempotent. */
export function mergeReleaseIntoDevelop(developChangelog, releasedEntry, version) {
  if (extractEntry(developChangelog, version) !== null) {
    return developChangelog;
  }
  const lines = developChangelog.split('\n');
  let firstVersion = lines.findIndex((line) => VERSION_HEADING.test(line));
  if (firstVersion === -1) {
    firstVersion = lines.length;
  }
  const head = lines.slice(0, firstVersion);
  const rest = lines.slice(firstVersion);

  const unreleasedAt = head.findIndex((line) => /^## Unreleased/i.test(line));
  let kept = head;
  if (unreleasedAt !== -1) {
    const released = squash(releasedEntry);
    const preamble = head.slice(0, unreleasedAt);
    const section = head.slice(unreleasedAt + 1);
    const remaining = bulletBlocks(section).filter(
      (block) => !released.includes(squash(block.join(' ').replace(/^- /, '')))
    );
    kept = [...preamble];
    if (remaining.length > 0) {
      kept.push(head[unreleasedAt], '', ...remaining.flat(), '');
    }
  }
  while (kept.length > 0 && kept[kept.length - 1].trim() === '') {
    kept.pop();
  }
  return [...kept, '', releasedEntry, '', ...rest].join('\n').replace(/\n{3,}/g, '\n\n');
}

function main() {
  const argv = process.argv.slice(2);
  const arg = (name) => {
    const index = argv.indexOf(name);
    return index === -1 ? undefined : argv[index + 1];
  };
  const version = arg('--version');
  const releasedPath = arg('--released');
  const target = arg('--changelog') ?? 'CHANGELOG.md';
  if (!version || !releasedPath) {
    console.error('usage: sync-release-to-develop.mjs --version X.Y.Z --released <CHANGELOG.md>');
    process.exit(2);
  }
  const entry = extractEntry(readFileSync(releasedPath, 'utf8'), version);
  if (entry === null) {
    console.error(`No "## ${version}" entry in ${releasedPath}`);
    process.exit(1);
  }
  const current = readFileSync(target, 'utf8');
  const next = mergeReleaseIntoDevelop(current, entry, version);
  if (next !== current) {
    writeFileSync(target, next.endsWith('\n') ? next : `${next}\n`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main();
}
