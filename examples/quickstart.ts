/**
 * Start a session, print the Connect URL, then read accounts, positions and orders.
 *
 *   FINATIC_API_KEY=fntc_sandbox_... PORTAL_USER_ID=<id from Connect onSuccess> npx tsx examples/quickstart.ts
 */
import { FinaticApiError, FinaticServer, successData } from '@finatic/server-node';

async function main(): Promise<void> {
  const finatic = new FinaticServer(process.env['FINATIC_API_KEY'] ?? '');
  console.log(`environment: ${finatic.environment()}`);

  // Redirect flow: a portal-only session, then the Connect URL (treat it as secret).
  const portalSession = await finatic.startSession();
  if (!portalSession.success) throw new Error(portalSession.error ?? 'Session start failed');
  console.log(await finatic.getPortalUrl({ mode: 'dark' }));

  // After account.grant.created: authenticate as the portal user and read.
  const userId = process.env['PORTAL_USER_ID'];
  if (!userId) return;
  const session = await finatic.startSession({ userId });
  if (!session.authenticated) throw new Error(`Session is ${session.status ?? 'not active'}`);

  try {
    const accounts = successData(await finatic.accountsApi.listAccounts()) ?? [];
    for (const account of accounts) {
      const accountId = String(account['accountId']);
      for await (const position of finatic.iteratePositions({ accountId, limit: 100 })) {
        console.log(accountId, position);
      }
      const holdings = successData(await finatic.accountsApi.listAccountHoldings({ accountId }));
      console.log(accountId, 'holdings', holdings);
    }
  } catch (error) {
    if (error instanceof FinaticApiError) {
      console.error(error.status, error.code, error.field, error.traceId);
    }
    throw error;
  }
}

void main();
