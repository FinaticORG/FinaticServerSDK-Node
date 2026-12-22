/**
 * Read and place orders with the one call shape every Finatic SDK shares.
 *
 *   FINATIC_API_KEY=fntc_sandbox_... PORTAL_USER_ID=<id> ACCOUNT_ID=<id> npx tsx examples/orders.ts
 */
import { FinaticServer, newIdempotencyKey, pageMeta } from '@finatic/server-node';

export async function printOrders(finatic: FinaticServer, accountId: string): Promise<void> {
  // A call resolves to the data itself (errors reject with FinaticApiError).
  const orders = await finatic.orders.list({ accountId, limit: 50 });
  console.log(`${orders.length} orders, more: ${pageMeta(orders).has_more ?? false}`);

  // Walk every page lazily.
  for await (const order of finatic.iterateOrders({ accountId })) {
    console.log(order);
  }

  // Fills of one order, and account positions.
  const first = orders[0];
  if (first?.orderId) {
    console.log(await finatic.orders.fills({ accountId, orderId: first.orderId }));
  }
  console.log(await finatic.positions.list({ accountId }));
}

export async function placeOrder(finatic: FinaticServer, accountId: string): Promise<void> {
  const result = await finatic.createAccountOrder({
    accountId,
    idempotencyKey: newIdempotencyKey(),
    body: { symbol: 'AAPL', side: 'buy', type: 'market', quantity: 1 } as never,
  });
  console.log(result);
}

async function main(): Promise<void> {
  const finatic = new FinaticServer(process.env['FINATIC_API_KEY'] ?? '');
  const session = await finatic.startSession({ userId: process.env['PORTAL_USER_ID'] ?? '' });
  if (!session.authenticated) throw new Error(`Session is ${session.status ?? 'not active'}`);
  await printOrders(finatic, process.env['ACCOUNT_ID'] ?? '');
}

if (process.argv[1]?.endsWith('orders.ts')) void main();
