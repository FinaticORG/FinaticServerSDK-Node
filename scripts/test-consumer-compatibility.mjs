import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const npmCli = process.env.npm_execpath;

if (!npmCli) {
  throw new Error('npm_execpath is required; run this check through npm');
}

const runNpm = (args, options = {}) =>
  execFileSync(process.execPath, [npmCli, ...args], {
    encoding: 'utf8',
    stdio: options.capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
    ...options,
  });

const temporaryRoot = mkdtempSync(join(tmpdir(), 'finatic-sdk-consumer-'));
const packageDirectory = join(temporaryRoot, 'package');
const consumerDirectory = join(temporaryRoot, 'consumer');

try {
  mkdirSync(packageDirectory);
  mkdirSync(consumerDirectory);
  writeFileSync(
    join(consumerDirectory, 'package.json'),
    JSON.stringify({ name: 'finatic-sdk-compatibility-consumer', private: true }, null, 2)
  );

  const packResult = JSON.parse(
    runNpm(['pack', '--json', '--pack-destination', packageDirectory], { capture: true })
  );
  const tarball = join(packageDirectory, packResult[0].filename);

  runNpm(
    [
      'install',
      '--engine-strict',
      '--ignore-scripts',
      '--omit=dev',
      '--package-lock=false',
      tarball,
    ],
    { cwd: consumerDirectory }
  );

  execFileSync(process.execPath, ['-e', "require('@finatic/server-node')"], {
    cwd: consumerDirectory,
    stdio: 'inherit',
  });
  execFileSync(
    process.execPath,
    ['--input-type=module', '-e', "await import('@finatic/server-node')"],
    { cwd: consumerDirectory, stdio: 'inherit' }
  );

  // Types must resolve (not fall back to `any`) for every TypeScript module mode a consumer can
  // use. NodeNext reads extensionless relative imports in an ESM .d.ts as unresolved -> `any`.
  const tsc = join(
    createRequire(import.meta.url).resolve('typescript/package.json'),
    '..',
    'bin',
    'tsc'
  );
  const probe = `import { FinaticServer, pageMeta } from '@finatic/server-node';
type IsAny<T> = 0 extends 1 & T ? true : false;
type Rows = Awaited<ReturnType<FinaticServer['orders']['list']>>;
export const rowsAreTyped: IsAny<Rows> extends false ? true : never = true;
export const metaIsTyped: IsAny<ReturnType<typeof pageMeta>> extends false ? true : never = true;
const finatic = new FinaticServer('fntc_test');
export const call = () => finatic.orders.list({ accountId: 'a' });
`;
  // Node typings are a consumer-side dependency of any Node TypeScript project.
  runNpm(['install', '--ignore-scripts', '--package-lock=false', '--no-save', '@types/node'], {
    cwd: consumerDirectory,
  });
  const modes = [
    {
      name: 'NodeNext (ESM consumer)',
      module: 'NodeNext',
      resolution: 'NodeNext',
      file: 'probe-esm.mts',
    },
    {
      name: 'NodeNext (CJS consumer)',
      module: 'NodeNext',
      resolution: 'NodeNext',
      file: 'probe-cjs.cts',
    },
    { name: 'Bundler', module: 'ESNext', resolution: 'Bundler', file: 'probe-bundler.ts' },
    { name: 'Node10', module: 'CommonJS', resolution: 'Node10', file: 'probe-node10.ts' },
  ];
  for (const mode of modes) {
    writeFileSync(join(consumerDirectory, mode.file), probe);
    writeFileSync(
      join(consumerDirectory, `tsconfig.${mode.resolution}.json`),
      JSON.stringify({
        compilerOptions: {
          module: mode.module,
          moduleResolution: mode.resolution,
          target: 'ES2022',
          strict: true,
          noEmit: true,
          skipLibCheck: true, // the probe below fails if our types fall back to any
          esModuleInterop: true,
        },
        files: [mode.file],
      })
    );
    try {
      execFileSync(process.execPath, [tsc, '-p', `tsconfig.${mode.resolution}.json`], {
        cwd: consumerDirectory,
        stdio: 'inherit',
      });
    } catch (error) {
      throw new Error(`TypeScript consumer typecheck failed under ${mode.name}`, { cause: error });
    }
  }

  console.log(`Packed consumer compatibility passed on ${process.version}`);
} finally {
  rmSync(temporaryRoot, { recursive: true, force: true });
}
