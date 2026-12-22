import typescript from '@rollup/plugin-typescript';
import resolve from '@rollup/plugin-node-resolve';
import commonjs from '@rollup/plugin-commonjs';
import dts from 'rollup-plugin-dts';

const external = [
  'axios',
  'uuid',
  'pino',
  'zod',
  'node-cache',
  'node:crypto',
];

export default [
  // ES Module build
  {
    input: 'src/index.ts',
    output: {
      file: 'dist/index.mjs',
      format: 'es',
      sourcemap: true,
    },
    external,
    plugins: [
      resolve({
        preferBuiltins: true,
      }),
      commonjs(),
      typescript({
        tsconfig: './tsconfig.json',
        declaration: false,
        declarationMap: false,
        module: 'esnext',
        filterRoot: process.cwd(),
      }),
    ],
  },
  // CommonJS build
  {
    input: 'src/index.ts',
    output: {
      file: 'dist/index.cjs',
      format: 'cjs',
      sourcemap: true,
      exports: 'named',
    },
    external,
    plugins: [
      resolve({
        preferBuiltins: true,
      }),
      commonjs(),
      typescript({
        tsconfig: './tsconfig.json',
        declaration: false,
        declarationMap: false,
        module: 'esnext',
        filterRoot: process.cwd(),
      }),
    ],
  },
  // Type bundles. One self-contained file per module format, so the declarations have no relative
  // imports: a TypeScript consumer on `moduleResolution: NodeNext` resolves every type (the tsc
  // declaration tree uses extensionless imports, which NodeNext reads as `any`).
  ...['dist/index.d.mts', 'dist/index.d.cts'].map((file) => ({
    input: 'src/index.ts',
    output: { file, format: 'es' },
    external,
    plugins: [dts({ tsconfig: './tsconfig.build.json' })],
  })),
];
