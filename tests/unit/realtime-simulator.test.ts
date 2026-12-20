/**
 * The realtime client against the shared protocol simulator (a real WebSocket server).
 *
 * Scenarios live in tests/conformance/realtime-sim.json and the simulator in
 * tests/conformance/realtime_sim.py; both are byte-identical copies from FinaticORG/.github
 * `sdk-conformance/` (spec: realtime-protocol.md). A failure here is a behaviour difference from the
 * other SDKs' realtime clients: fix the client, never loosen the scenario.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

import WebSocket from 'ws';

import { RealtimeClient } from '../../src/realtime';
import type { RealtimeError, RealtimeResumeGap, RealtimeStatus } from '../../src/realtime';
import sim from '../conformance/realtime-sim.json';

const DIR = join(__dirname, '../conformance');
const WAIT_MS = 8000;

type Step = Record<string, any>;
interface Scenario {
  id: string;
  name: string;
  client: { steps: Step[] };
  expect: Record<string, any>;
}
const scenarios = sim.scenarios as unknown as Scenario[];

let proc: ChildProcessWithoutNullStreams;
let port: number;

jest.setTimeout(20000);

beforeAll(async () => {
  proc = spawn('python3', [join(DIR, 'realtime_sim.py'), '--exit-on-stdin-close'], {
    stdio: 'pipe',
  });
  const line: string = await new Promise((resolve, reject) => {
    const rl = createInterface({ input: proc.stdout });
    rl.once('line', resolve);
    proc.once('error', reject);
    proc.once('exit', (code) => reject(new Error(`simulator exited early (${code})`)));
  });
  port = JSON.parse(line).port;
});

afterAll(() => {
  proc.stdin.end();
  proc.kill();
});

async function report(id: string): Promise<Record<string, any>> {
  const res = await fetch(`http://127.0.0.1:${port}/scenarios/${id}/report`);
  return (await res.json()) as Record<string, any>;
}

async function until(check: () => boolean | Promise<boolean>, what: () => string): Promise<void> {
  const deadline = Date.now() + WAIT_MS;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what()}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

const subsequence = (wanted: string[], seen: string[]) => {
  let i = 0;
  for (const s of seen) if (i < wanted.length && s === wanted[i]) i++;
  return i === wanted.length;
};

describe('realtime protocol simulator', () => {
  it.each(scenarios.map((s) => [s.id, s] as const))('%s', async (_id, scenario) => {
    const base = `http://127.0.0.1:${port}/scenarios/${scenario.id}`;
    const getTicket = async () => {
      const res = await fetch(`${base}/ticket`, { method: 'POST' });
      if (!res.ok)
        throw Object.assign(new Error(`ticket request failed (${res.status})`), {
          status: res.status,
        });
      return (await res.json()) as { ticket: string; url: string; expiresAt: string };
    };
    const client = new RealtimeClient({ getTicket, WebSocket: WebSocket as never });
    const delivered: string[] = [];
    const statuses: RealtimeStatus[] = [];
    const errors: RealtimeError[] = [];
    const gaps: RealtimeResumeGap[] = [];
    const subs = new Map<string, { unsubscribe(): void }>();
    client.onStatusChange((s) => statuses.push(s));
    client.onError((e) => errors.push(e));
    client.onResumeGap((g) => gaps.push(g));

    try {
      for (const step of scenario.client.steps) {
        const [kind, arg] = Object.entries(step)[0] as [string, any];
        if (kind === 'subscribe') {
          for (let i = 0; i < (arg.count ?? 1); i++) {
            const sub = client.subscribe(
              {
                ...(arg.events && { events: arg.events }),
                ...(arg.accounts && { accounts: arg.accounts }),
              },
              (m) => delivered.push(`${m.subscriptionId}:${m.event.eventId}`)
            );
            subs.set(sub.id, sub);
          }
        } else if (kind === 'unsubscribe') {
          subs.get(arg)!.unsubscribe();
        } else if (kind === 'sleep_ms') {
          await new Promise((r) => setTimeout(r, arg));
        } else if (kind === 'await') {
          const [what, value] = Object.entries(arg)[0] as [string, any];
          const checks: Record<string, () => boolean | Promise<boolean>> = {
            status: () => client.status === value,
            delivered: () => delivered.length >= value,
            gaps: () => gaps.length >= value,
            errors: () => errors.length >= value,
            sockets_opened: async () => (await report(scenario.id))['sockets_opened'] >= value,
            sim_done: async () => (await report(scenario.id))['done'] === true,
          };
          await until(
            checks[what]!,
            () => `${what}=${value} (statuses ${statuses}, delivered ${delivered.length})`
          );
        } else {
          throw new Error(`unknown client step ${JSON.stringify(step)}`);
        }
      }
      await new Promise((r) => setTimeout(r, 50));
      const simReport = await report(scenario.id);
      const expected = scenario.expect;
      expect(simReport['violations']).toEqual([]);
      expect(simReport['done']).toBe(true);
      if (expected['delivered']) expect(delivered).toEqual(expected['delivered']);
      if (expected['delivered_count'] !== undefined)
        expect(delivered).toHaveLength(expected['delivered_count']);
      if (expected['delivered_last'])
        expect(delivered.slice(-expected['delivered_last'].length)).toEqual(
          expected['delivered_last']
        );
      if (expected['final_status']) expect(client.status).toBe(expected['final_status']);
      if (expected['error']) expect(client.getError()?.code).toBe(expected['error'].code);
      if (expected['errors']) {
        expect(
          errors.map((e) => ({
            code: e.code,
            ...(e.subscriptionId && { subscriptionId: e.subscriptionId }),
          }))
        ).toEqual(expected['errors']);
      }
      if (expected['gaps']) expect(gaps).toEqual(expected['gaps']);
      if (expected['statuses_in_order']) {
        expect(subsequence(expected['statuses_in_order'], statuses)).toBe(true);
      }
      const ceilings: Array<number | null> = expected['max_reconnect_delay_ms'] ?? [];
      ceilings.forEach((ceiling, i) => {
        const delay = simReport['reconnect_delays_ms'][i];
        if (ceiling !== null && delay !== undefined) expect(delay).toBeLessThanOrEqual(ceiling);
      });
      for (const [key, value] of Object.entries(expected['sim'] ?? {})) {
        expect(simReport[key]).toEqual(value);
      }
    } finally {
      (client as unknown as { close(): void }).close();
    }
  });
});
