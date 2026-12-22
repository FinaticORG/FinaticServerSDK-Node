/** Runs the example against a scripted transport (no network): it must use the documented calls. */
import { printOrders } from '../../examples/orders';
import { clientFor, ok } from '../helpers/fake-http';

describe('examples/orders.ts', () => {
  it('lists, walks pages, reads fills and positions through the documented calls', async () => {
    const { finatic, requests } = clientFor([
      { data: ok([{ orderId: 'o1' }], { has_more: true, next_page_token: 'p2' }) },
      { data: ok([{ orderId: 'o1' }], { has_more: true, next_page_token: 'p2' }) },
      { data: ok([{ orderId: 'o2' }], { has_more: false }) },
      { data: ok([{ fillId: 'f1' }]) },
      { data: ok([{ positionId: 'p1' }]) },
    ]);
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      await printOrders(finatic, 'acct_1');
    } finally {
      log.mockRestore();
    }
    expect(
      requests.map(
        (r) => r.path + (r.query.get('pageToken') ? '?p=' + r.query.get('pageToken') : '')
      )
    ).toEqual([
      '/api/v1/accounts/acct_1/orders',
      '/api/v1/accounts/acct_1/orders',
      '/api/v1/accounts/acct_1/orders?p=p2',
      '/api/v1/accounts/acct_1/orders/o1/fills',
      '/api/v1/accounts/acct_1/positions',
    ]);
  });
});
