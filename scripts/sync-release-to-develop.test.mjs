import assert from 'node:assert/strict';
import { test } from 'node:test';

import { extractEntry, mergeReleaseIntoDevelop } from './sync-release-to-develop.mjs';

const released = `# Changelog

## 1.1.0

### Features

- **v1:** iterators

### Notes

- Folded bullet that spans
  two lines.

## 1.0.9

- old
`;

test('extracts one version section', () => {
  const entry = extractEntry(released, '1.1.0');
  assert.ok(entry.startsWith('## 1.1.0'));
  assert.ok(entry.includes('two lines.'));
  assert.ok(!entry.includes('1.0.9'));
  assert.equal(extractEntry(released, '9.9.9'), null);
});

test('drops folded Unreleased bullets, keeps newer ones, inserts the entry', () => {
  const develop = `# Changelog

## Unreleased

- Folded bullet that spans
  two lines.
- Added on develop after the release.

## 1.0.9

- old
`;
  const merged = mergeReleaseIntoDevelop(develop, extractEntry(released, '1.1.0'), '1.1.0');
  assert.equal(
    merged,
    `# Changelog

## Unreleased

- Added on develop after the release.

## 1.1.0

### Features

- **v1:** iterators

### Notes

- Folded bullet that spans
  two lines.

## 1.0.9

- old
`
  );
  assert.equal(mergeReleaseIntoDevelop(merged, extractEntry(released, '1.1.0'), '1.1.0'), merged);
});

test('removes an Unreleased section that was fully released', () => {
  const develop = `# Changelog

## Unreleased

- Folded bullet that spans two lines.

## 1.0.9

- old
`;
  const merged = mergeReleaseIntoDevelop(develop, extractEntry(released, '1.1.0'), '1.1.0');
  assert.ok(!merged.includes('## Unreleased'));
  assert.ok(merged.indexOf('## 1.1.0') < merged.indexOf('## 1.0.9'));
});
