#!/usr/bin/env node
// Write src/version.ts from package.json so the X-Finatic-SDK header never drifts.
// Usage: node scripts/sync-sdk-version.mjs [--check]
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const target = join(root, 'src/version.ts');
const current = readFileSync(target, 'utf8');
const next = current
  .replace(/SDK_PACKAGE_NAME = '[^']*'/, `SDK_PACKAGE_NAME = '${pkg.name}'`)
  .replace(/SDK_VERSION = '[^']*'/, `SDK_VERSION = '${pkg.version}'`);

if (process.argv.includes('--check')) {
  if (next !== current) {
    console.error(`src/version.ts is out of date; run node scripts/sync-sdk-version.mjs`);
    process.exit(1);
  }
} else if (next !== current) {
  writeFileSync(target, next);
  console.log(`src/version.ts -> ${pkg.name}/${pkg.version}`);
}
