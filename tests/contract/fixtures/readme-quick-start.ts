import { FinaticServer, successData } from '@finatic/server-node';

const finatic = new FinaticServer(process.env['FINATIC_API_KEY']!, {
  apiEnvironment: 'sandbox',
});

// Client iframe: 90-second token. Never send the API key to the browser.
const oneTimeToken = await finatic.getToken();

// Redirect flow: start a session first (getPortalUrl requires it).
const redirectSession = await finatic.startSession();
if (!redirectSession.session_id) {
  const message = redirectSession.error ? redirectSession.error : 'Session start failed';
  throw new Error(message);
}
const portalUrl = await finatic.getPortalUrl({ mode: 'dark' });

// After account.grant.created, start a session for that portal user, then read.
const portalUserId = 'user-from-connect-onSuccess';
const authenticatedSession = await finatic.startSession({ userId: portalUserId });
if (!authenticatedSession.authenticated) {
  const message = authenticatedSession.error
    ? authenticatedSession.error
    : `Session is ${authenticatedSession.status ?? 'not active'}`;
  throw new Error(message);
}

const accounts = successData(await finatic.accountsApi.listAccounts()) ?? [];
const accountId = accounts[0]?.['accountId'] as string | undefined;
if (!accountId) {
  throw new Error('No granted accounts yet');
}
const orders = successData(await finatic.accountsApi.listOrders({ accountId }));
