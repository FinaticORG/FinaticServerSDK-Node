import type { AxiosInstance, AxiosRequestConfig } from 'axios';

import {
  AccountOrderSchemaResponseActionEnum,
  EVENT_CONTRACT_ORDER_ASSET_TYPE,
  EventContractOrderValidationError,
  FDXAssetType,
  prepareEventContractOrderBody,
} from '../../src';
import type { AccountOrderSchemaResponse, EventContractCapabilityResponse } from '../../src';
import { V1Wrapper } from '../../src/wrappers/v1';
import type { SdkConfig } from '../../src/config';

function createConfig(): SdkConfig {
  return {
    apiEnvironment: 'sandbox',
    baseUrl: 'https://api.test',
    timeout: 30000,
    headers: {},
    logLevel: 'error',
    structuredLogging: false,
    logRequestBody: false,
    logResponseBody: false,
    logRequestId: true,
  } as SdkConfig;
}

function createClient(responseData: unknown = { success: { data: {} } }) {
  const requests: AxiosRequestConfig[] = [];
  const client = {
    request: jest.fn(async (config: AxiosRequestConfig) => {
      requests.push(config);
      return { status: 200, data: responseData, headers: {} };
    }),
  } as unknown as AxiosInstance;
  return { client, requests };
}

describe('Event Contract public contract (Node#225)', () => {
  it('exports the public asset enum with distinct EVENT_CONTRACT', () => {
    expect(FDXAssetType.EventContract).toBe('EVENT_CONTRACT');
    expect(FDXAssetType.Equity).toBe('EQUITY');
    expect(FDXAssetType.EventContract).not.toBe(FDXAssetType.Equity);
    expect(AccountOrderSchemaResponseActionEnum.Place).toBe('PLACE');
  });

  it('types the order schema capability axes independently', () => {
    const capability: EventContractCapabilityResponse = {
      providerOffered: true,
      implementationEvidenced: true,
      publicEnabled: false,
      accountEntitled: null,
      closingOnly: null,
      observedAt: null,
      implementationRef: 'a'.repeat(40),
    };
    const schema: AccountOrderSchemaResponse = {
      action: AccountOrderSchemaResponseActionEnum.Place,
      brokerId: 'tasty_trade',
      brokerWireSchema: null,
      eventContract: capability,
      orderSchema: {},
      supportedOrderTypesByAssetClass: { event_contract: ['limit'] },
    };
    expect(schema.eventContract.publicEnabled).toBe(false);
    expect(schema.eventContract.accountEntitled).toBeNull();
  });

  it.each([FDXAssetType.EventContract, 'event_contract', ' Event_Contract '])(
    'serializes %p as the canonical write value with explicit intent',
    async (assetType) => {
      const { client, requests } = createClient();
      const wrapper = new V1Wrapper('fntc_test_key', createConfig(), client);

      await wrapper.createAccountOrder({
        accountId: 'acct_123',
        idempotencyKey: 'idem_ec',
        body: {
          order: {
            assetType,
            orderType: 'limit',
            action: 'buy',
            positionEffect: 'OPEN',
            symbol: 'EVT-YES-42',
            orderQty: 2,
            price: 0.42,
          },
        },
      });

      expect(requests).toHaveLength(1);
      expect(requests[0]?.data).toEqual({
        order: {
          assetType: EVENT_CONTRACT_ORDER_ASSET_TYPE,
          orderType: 'limit',
          action: 'buy',
          positionEffect: 'open',
          symbol: 'EVT-YES-42',
          orderQty: 2,
          price: 0.42,
        },
      });
    }
  );

  it.each([undefined, 'hold', ''])(
    'rejects Event Contract orders with positionEffect %p before any request',
    async (positionEffect) => {
      const { client, requests } = createClient();
      const wrapper = new V1Wrapper('fntc_test_key', createConfig(), client);
      const order: Record<string, unknown> = {
        assetType: FDXAssetType.EventContract,
        orderType: 'limit',
        action: 'sell',
        symbol: 'EVT-YES-42',
      };
      if (positionEffect !== undefined) order['positionEffect'] = positionEffect;

      expect(() =>
        wrapper.createAccountOrder({
          accountId: 'acct_123',
          idempotencyKey: 'idem',
          body: { order },
        })
      ).toThrow(EventContractOrderValidationError);
      expect(requests).toHaveLength(0);
    }
  );

  it('handles legacy flat bodies and leaves other assets untouched', () => {
    expect(
      prepareEventContractOrderBody({ asset_type: 'EVENT_CONTRACT', position_effect: 'close' })
    ).toEqual({ asset_type: 'event_contract', position_effect: 'close' });

    const equity = { order: { assetType: 'equity', symbol: 'AAPL' } };
    expect(prepareEventContractOrderBody(equity)).toBe(equity);
    const unknownAsset = { order: { assetType: 'EQUITY', symbol: 'AAPL' } };
    expect(prepareEventContractOrderBody(unknownAsset)).toBe(unknownAsset);
  });
});
