/**
 * Contract tests for stable public exports.
 */
import { FinaticServer } from '../../src/index';
import {
  FDXFutureInstrumentDetailsIdentityQualityEnum,
  FDXInstrumentDescriptorVersionEnum,
} from '../../src/index';
import type {
  AccountOrderCommandBody,
  AccountOrderCommandRequest,
  FDXOrderLeg,
  FDXBrokerOrder,
  FDXBrokerOrderEvent,
  FDXBrokerOrderFill,
  FDXBrokerPosition,
  FDXBrokerPositionLot,
  FDXBrokerPositionLotFill,
  FDXInstrumentDescriptor,
  FinaticV1ErrorCategory,
  FinaticV1ErrorCode,
} from '../../src/index';

describe('public surface @finatic/server-node', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('exports FinaticServer', () => {
    expect(FinaticServer).toBeDefined();
    expect(typeof FinaticServer).toBe('function');
    expect(FinaticServer.init).toBeDefined();
    expect(typeof FinaticServer.init).toBe('function');
  });

  it('keeps specific error codes open while categories remain closed', () => {
    const specificCode: FinaticV1ErrorCode = 'IDEMPOTENCY_KEY_REUSED';
    const category: FinaticV1ErrorCategory = 'CONFLICT';
    // @ts-expect-error categories are restricted to the stable generic taxonomy
    const invalidCategory: FinaticV1ErrorCategory = 'IDEMPOTENCY_KEY_REUSED';

    expect(specificCode).toBe('IDEMPOTENCY_KEY_REUSED');
    expect(category).toBe('CONFLICT');
    expect(invalidCategory).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('exposes the session helpers and one generated reader per API tag', () => {
    const finatic = new FinaticServer('fntc_test_key');

    expect(typeof finatic.startSession).toBe('function');
    expect(typeof finatic.getPortalUrl).toBe('function');
    expect(typeof finatic.accountsApi.listAccounts).toBe('function');
    expect(typeof finatic.accountsApi.listBalances).toBe('function');
    expect(typeof finatic.accountsApi.listPositions).toBe('function');
    expect(typeof finatic.accountGrantsApi.listAccountGrants).toBe('function');
    expect((finatic as unknown as Record<string, unknown>)['v1']).toBeUndefined();
  });

  it('does not expose legacy broker connection methods on the root client', () => {
    const finatic = new FinaticServer('fntc_test_key') as unknown as Record<string, unknown>;
    expect(finatic['getBrokerConnections']).toBeUndefined();
    expect(finatic['getAllOrders']).toBeUndefined();
    expect(finatic['brokersApi']).toBeUndefined();
  });

  it('exports the stable exact-instrument contract without beta clients', () => {
    const descriptor: FDXInstrumentDescriptor = {
      assetType: 'FUTURE',
      displaySymbol: 'MGCZ6',
      finaticInstrumentId: 'finatic:future:MGCZ6',
      version: FDXInstrumentDescriptorVersionEnum._10,
      future: {
        contractCode: 'MGCZ6',
        identityQuality: FDXFutureInstrumentDetailsIdentityQualityEnum.Exact,
        productRoot: 'MGC',
      },
    };
    const typeSurface: [
      AccountOrderCommandRequest?,
      FDXBrokerOrder?,
      FDXBrokerOrderEvent?,
      FDXBrokerOrderFill?,
      FDXBrokerPosition?,
      FDXBrokerPositionLot?,
      FDXBrokerPositionLotFill?,
    ] = [];

    expect(descriptor.future?.contractCode).toBe('MGCZ6');
    expect(typeSurface).toEqual([]);
    expect((FinaticServer as unknown as Record<string, unknown>)['BrokersApi']).toBeUndefined();
  });

  it('keeps legacy flat commands while rejecting invalid exact-instrument declarations', () => {
    const legacyBody: AccountOrderCommandBody = {
      symbol: 'AAPL',
      side: 'buy',
      quantity: 1,
    };
    const typedBody: AccountOrderCommandBody = {
      order: {
        finaticInstrumentId: 'finatic:future:MGCZ6',
        instrumentId: 418,
        positionIntent: 'BUY_TO_OPEN',
      },
    };
    const validPositionIntent: NonNullable<FDXOrderLeg['positionIntent']> = 'SELL_TO_CLOSE';

    const invalidInstrumentId: AccountOrderCommandBody = {
      order: {
        // @ts-expect-error provider-native instrument ids are strings or numbers
        instrumentId: true,
      },
    };
    // @ts-expect-error position intent is limited to the published lifecycle union
    const invalidPositionIntent: NonNullable<FDXOrderLeg['positionIntent']> = 'OPEN';

    expect(legacyBody).toMatchObject({ symbol: 'AAPL' });
    expect(typedBody).toMatchObject({ order: { instrumentId: 418 } });
    expect(validPositionIntent).toBe('SELL_TO_CLOSE');
    expect(invalidInstrumentId).toBeDefined();
    expect(invalidPositionIntent).toBe('OPEN');
  });
});
