import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  collectEntries,
  insertEntry,
  parseConventional,
  stripInternalRefs,
  renderEntry,
} from './release-changelog.mjs';

test('parses conventional subjects', () => {
  assert.deepEqual(parseConventional('feat(v1)!: drop legacy (#12)'), {
    type: 'feat',
    scope: 'v1',
    breaking: true,
    description: 'drop legacy (#12)',
  });
  assert.equal(parseConventional('Update README'), null);
});

test('groups commits, expands squash bullets, skips release noise and duplicates', () => {
  const entries = collectEntries([
    { subject: 'chore(release): v1.0.9', body: '' },
    {
      subject: 'chore(release): promote develop → staging (risk) (#265) (#266)',
      body: '* fix(v1): derive traceId from wire trace_id\n\n* feat(v1): getAccountRiskStatus (#264)\n',
    },
    { subject: 'feat(v1): getAccountRiskStatus (#264)', body: '' },
    { subject: 'perf: faster paging', body: '' },
    { subject: 'refactor(core): split request', body: 'BREAKING CHANGE: request() moved' },
    { subject: 'Merge pull request #1 from x/y', body: '' },
    { subject: 'Tidy things up', body: '' },
    { subject: 'chore(deps): bump zod (#244)', body: '' },
  ]);
  const text = renderEntry('1.0.9', entries);
  assert.match(text, /^## 1\.0\.9\n/);
  assert.match(text, /### Breaking changes\n\n- refactor: \*\*core:\*\* split request\n/);
  assert.match(text, /### Features\n\n- \*\*v1:\*\* getAccountRiskStatus \(#264\)\n/);
  assert.match(text, /### Fixes\n\n- \*\*v1:\*\* derive traceId from wire trace_id\n/);
  assert.match(text, /### Performance\n\n- faster paging\n/);
  assert.match(text, /### Other changes\n\n- Tidy things up\n- chore: \*\*deps:\*\* bump zod \(#244\)\n/);
  assert.equal((text.match(/getAccountRiskStatus/g) || []).length, 1);
  assert.doesNotMatch(text, /Merge pull request|v1\.0\.9\n-|promote/);
});

test('inserts below the header and folds a leading Unreleased section', () => {
  const before = '# Changelog\n\n## Unreleased\n\n- Hand-written note.\n\n## 1.0.8\n\n- Old.\n';
  const after = insertEntry(before, '1.0.9', [
    { type: 'fix', scope: null, breaking: false, description: 'x' },
  ]);
  assert.equal(
    after,
    '# Changelog\n\n## 1.0.9\n\n### Fixes\n\n- x\n\n### Notes\n\n- Hand-written note.\n\n## 1.0.8\n\n- Old.\n'
  );
  assert.equal(insertEntry(after, '1.0.9', []), after);
});

test('keeps a non-leading Unreleased section and handles empty releases', () => {
  const before = '# Changelog\n\n## 1.0.8\n\n- Old.\n\n## Unreleased\n\n- ancient\n';
  const after = insertEntry(before, '1.0.9', []);
  assert.match(after, /^# Changelog\n\n## 1\.0\.9\n\n- No user-facing changes\.\n\n## 1\.0\.8/);
  assert.match(after, /## Unreleased\n\n- ancient\n$/);
  assert.match(insertEntry('', '0.1.0', []), /^# Changelog\n\n## 0\.1\.0\n/);
});

test('strips internal tracker ids', () => {
  assert.equal(stripInternalRefs('ci: run CI on pushes (FIN-13067)'), 'ci: run CI on pushes');
  assert.equal(stripInternalRefs('FIN-12: fix paging (#5)'), 'fix paging (#5)');
  assert.equal(parseConventional('ci: run CI (FIN-1, FIN-2)').description, 'run CI');
});
