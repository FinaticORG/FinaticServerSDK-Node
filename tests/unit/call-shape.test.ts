/**
 * One call shape in every Finatic SDK: `finatic.<group>.<method>(...)`. The groups and methods come from
 * tests/conformance/method-map.json, the single rename map vendored from FinaticORG/.github
 * (sdk-conformance/). This test fails when this SDK lacks a group or method, names one differently,
 * or exposes one the map does not know.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as ts from 'typescript';
import * as api from '../../src/openapi/api';
import { BaseAPI } from '../../src/openapi/base';
import { FinaticServer } from '../../src/FinaticServer';
import map from '../conformance/method-map.json';

interface Entry {
  group: string;
  method: string;
  profiles: string[];
  positional: string[];
  optionsRequired: boolean;
}

const PROFILE = 'server';
const entries = (Object.values(map.operations) as Entry[]).filter((e) =>
  e.profiles.includes(PROFILE)
);
const camel = (kebab: string): string =>
  kebab.replace(/-(\w)/g, (_m, c: string) => c.toUpperCase());
const kebab = (pascal: string): string => pascal.replace(/(?<!^)([A-Z])/g, '-$1').toLowerCase();
const expected = new Map<string, Set<string>>();
for (const e of entries) {
  expected.set(e.group, (expected.get(e.group) ?? new Set()).add(e.method));
}
/** The generated `realtime` group stays private: `realtime()` is the hand-written helper. */
const PRIVATE_GROUPS = new Set(['realtime']);

const client = new FinaticServer('fntc_live_x') as unknown as Record<string, unknown>;

describe('call shape (generated from the one rename map)', () => {
  it.each(entries.map((e) => [`${camel(e.group)}.${e.method}`, e] as const))(
    '%s is a function on the client',
    (_name, e) => {
      const instance = PRIVATE_GROUPS.has(e.group)
        ? client['realtimeTickets']
        : client[camel(e.group)];
      expect(typeof (instance as Record<string, unknown>)[e.method]).toBe('function');
    }
  );

  it('every generated group class has exactly the mapped methods (no extras, no other names)', () => {
    const classes = Object.entries(api).filter(
      ([name, value]) =>
        name.endsWith('Api') &&
        typeof value === 'function' &&
        (value as { prototype: unknown }).prototype instanceof BaseAPI
    ) as Array<[string, { prototype: object }]>;
    const seen = new Set<string>();
    for (const [name, ctor] of classes) {
      const group = kebab(name.replace(/Api$/, ''));
      seen.add(group);
      const methods = Object.getOwnPropertyNames(ctor.prototype).filter((m) => m !== 'constructor');
      expect({ group, methods: methods.sort() }).toEqual({
        group,
        methods: [...(expected.get(group) ?? [])].sort(),
      });
    }
    expect([...seen].sort()).toEqual([...expected.keys()].sort());
  });

  it('exposes one property per public group and nothing else generated', () => {
    const generated = Object.entries(client)
      .filter(([, value]) => value instanceof BaseAPI)
      .map(([name]) => name)
      .sort();
    const publicGroups = [...expected.keys()].filter((g) => !PRIVATE_GROUPS.has(g)).map(camel);
    expect(generated).toEqual([...publicGroups, 'realtimeTickets'].sort());
  });

  it('the curated spec carries exactly the mapped tags and operationIds', () => {
    const spec = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, '../../spec/curated/server.json'), 'utf8')
    ) as { paths: Record<string, Record<string, { operationId?: string; tags?: string[] }>> };
    const actual = new Set<string>();
    for (const item of Object.values(spec.paths)) {
      for (const op of Object.values(item)) {
        if (op && typeof op === 'object' && op.operationId) {
          actual.add(`${op.tags?.[0]}.${op.operationId}`);
        }
      }
    }
    expect([...actual].sort()).toEqual(entries.map((e) => `${e.group}.${e.method}`).sort());
  });

  it.each(entries.map((e) => [`${camel(e.group)}.${e.method}`, e] as const))(
    '%s takes the mapped positional arguments, then one options object',
    (_name, e) => {
      const file = path.resolve(__dirname, `../../src/openapi/api/${e.group}-api.ts`);
      const source = ts.createSourceFile(
        file,
        fs.readFileSync(file, 'utf8'),
        ts.ScriptTarget.ES2020,
        true
      );
      let params: ts.NodeArray<ts.ParameterDeclaration> | undefined;
      source.forEachChild((node) => {
        if (
          ts.isClassDeclaration(node) &&
          node.name?.text.endsWith('Api') &&
          !node.name.text.includes('Fp')
        ) {
          for (const member of node.members) {
            if (ts.isMethodDeclaration(member) && member.name.getText() === e.method) {
              params = member.parameters;
            }
          }
        }
      });
      expect(params).toBeDefined();
      const actual = params!.map((p) => ({ name: p.name.getText(), optional: !!p.questionToken }));
      expect(actual.map((p) => p.name)).toEqual([...e.positional, 'options']);
      expect(actual.slice(0, -1).every((p) => !p.optional)).toBe(true);
      expect(actual[actual.length - 1]!.optional).toBe(!e.optionsRequired);
    }
  );
});
