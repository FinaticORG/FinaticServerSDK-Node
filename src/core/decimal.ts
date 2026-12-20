/**
 * Lossless decimals for the TypeScript SDKs (COV15-04; rule: sdk-conformance/decimal-rule.md).
 *
 * Money, price, quantity, balance, fee and rate values never pass through a binary float
 * (`number`). A decimal field is a `string` holding the exact digits. Reading: {@link parseJsonLossless}
 * keeps the raw text of every number under a decimal field name (and of any number a double cannot
 * hold exactly). Writing: {@link stringifyJsonLossless} emits a decimal string under a decimal field
 * name as a JSON number with the same digits. Both work on every runtime (no `JSON.parse` source
 * text access needed).
 */

/** A decimal amount: the exact digits as text (`"0.1000000000000000055511"`), never a `number`. */
export type DecimalString = string;

// DECIMAL_FIELDS:begin (one name per entry; scripts/decimal_spec.py in each SDK reads this block)
const DECIMAL_FIELD_LIST = [
  'accountValue',
  'amount',
  'annual',
  'availableBalance',
  'availableToWithdraw',
  'averageBuyPrice',
  'averageFillPrice',
  'averageLoss',
  'averagePnl',
  'averageSellPrice',
  'averageWin',
  'balance',
  'brokerCostBasis',
  'brokerRealizedPnl',
  'buyingPower',
  'cash',
  'cashBalance',
  'closePriceAvg',
  'closedQuantity',
  'commission',
  'computedRealizedPnl',
  'contractMultiplier',
  'convertedAmount',
  'costBasis',
  'costBasisWithCommission',
  'currentBalance',
  'currentPrice',
  'difference',
  'expectancy',
  'fees',
  'fillPrice',
  'fillQuantity',
  'fillsCostBasis',
  'fillsQuantity',
  'filledQuantity',
  'grossPnl',
  'grossPositionValue',
  'grossRealizedPnl',
  'heldQuantity',
  'initialMargin',
  'largestLoss',
  'largestWin',
  'latestValue',
  'limitPrice',
  'maintenanceMargin',
  'marketValue',
  'netExternalFlows',
  'netLiquidationValue',
  'netPnl',
  'notional',
  'observedTotalValue',
  'openPrice',
  'openQuantity',
  'partialRealizedPnl',
  'pendingBalance',
  'perTrade',
  'positionsValue',
  'price',
  'quantity',
  'rate',
  'realizedPnl',
  'realizedProfitLoss',
  'realizedProfitLossWithCommission',
  'remainingQuantity',
  'removedValue',
  'stopPrice',
  'strikePrice',
  'tickSize',
  'tickValue',
  'total',
  'totalCashValue',
  'totalRealizedPnl',
  'totalValue',
  'transactionAmount',
  'turnover',
  'unattributedValue',
  'units',
  'orderQty',
  'qty',
  'trailAmount',
  'unrealizedPl',
  'unrealizedProfitLoss',
  'value',
];
// DECIMAL_FIELDS:end

function normalizeKey(key: string): string {
  return key.replace(/_/g, '').toLowerCase();
}

const DECIMAL_FIELDS: ReadonlySet<string> = new Set(DECIMAL_FIELD_LIST.map(normalizeKey));

/** True when a JSON key (camelCase or snake_case) names a decimal money/price/quantity field. */
export function isDecimalField(key: string): boolean {
  return DECIMAL_FIELDS.has(normalizeKey(key));
}

const NUMBER_TOKEN = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/;
const MAX_EXPONENT = 1000;

/** Canonical plain decimal text of a JSON number token (`1.50e-1` -> `0.15`, `-0` -> `0`). */
export function canonicalDecimal(token: string): DecimalString {
  const m = NUMBER_TOKEN.exec(token);
  if (!m) {
    throw new SyntaxError(`not a decimal number: ${token}`);
  }
  const sign = m[1] ?? '';
  const intPart = m[2] ?? '0';
  const fracPart = m[3] ?? '';
  const exp = m[4] === undefined ? 0 : Number(m[4]);
  if (!Number.isFinite(exp) || Math.abs(exp) > MAX_EXPONENT) {
    throw new RangeError(`decimal exponent out of range: ${token}`);
  }
  const digits = intPart + fracPart;
  const point = intPart.length + exp;
  let whole: string;
  let frac: string;
  if (point <= 0) {
    whole = '0';
    frac = '0'.repeat(-point) + digits;
  } else if (point >= digits.length) {
    whole = digits + '0'.repeat(point - digits.length);
    frac = '';
  } else {
    whole = digits.slice(0, point);
    frac = digits.slice(point);
  }
  whole = whole.replace(/^0+(?=\d)/, '');
  frac = frac.replace(/0+$/, '');
  const body = frac ? `${whole}.${frac}` : whole;
  return /^0(\.0*)?$/.test(body) ? '0' : sign + body;
}

/** A JSON number as a `number` when a double holds it exactly; otherwise its canonical decimal text. */
function plainNumber(token: string): number | string {
  if (token.length <= 15 && !/[.eE]/.test(token)) {
    return Number(token);
  }
  const n = Number(token);
  if (Number.isFinite(n) && canonicalDecimal(String(n)) === canonicalDecimal(token)) {
    return n;
  }
  return canonicalDecimal(token);
}

const NUMBER_AT = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const WS_AT = /[ \t\n\r]*/y;

class Reader {
  private i = 0;
  constructor(private readonly s: string) {}

  private fail(what = 'Unexpected token'): never {
    throw new SyntaxError(`${what} in JSON at position ${this.i}`);
  }

  private ws(): void {
    WS_AT.lastIndex = this.i;
    WS_AT.exec(this.s);
    this.i = WS_AT.lastIndex;
  }

  parseDocument(): unknown {
    this.ws();
    const value = this.value(undefined);
    this.ws();
    if (this.i !== this.s.length) this.fail();
    return value;
  }

  private value(key: string | undefined): unknown {
    const c = this.s[this.i];
    if (c === '{') return this.object();
    if (c === '[') return this.array(key);
    if (c === '"') return this.string();
    if (c === '-' || (c !== undefined && c >= '0' && c <= '9')) return this.number(key);
    for (const [word, v] of [
      ['true', true],
      ['false', false],
      ['null', null],
    ] as const) {
      if (this.s.startsWith(word, this.i)) {
        this.i += word.length;
        return v;
      }
    }
    return this.fail(this.i >= this.s.length ? 'Unexpected end' : 'Unexpected token');
  }

  private number(key: string | undefined): number | string {
    NUMBER_AT.lastIndex = this.i;
    const m = NUMBER_AT.exec(this.s);
    if (!m) this.fail();
    const token = m[0];
    this.i += token.length;
    return key !== undefined && isDecimalField(key) ? canonicalDecimal(token) : plainNumber(token);
  }

  private string(): string {
    const start = this.i;
    this.i++;
    for (;;) {
      const c = this.s[this.i];
      if (c === undefined) this.fail('Unterminated string');
      if (c === '\\') this.i += 2;
      else if (c === '"') break;
      else this.i++;
    }
    this.i++;
    return JSON.parse(this.s.slice(start, this.i)) as string;
  }

  private array(key: string | undefined): unknown[] {
    this.i++;
    const out: unknown[] = [];
    this.ws();
    if (this.s[this.i] === ']') {
      this.i++;
      return out;
    }
    for (;;) {
      this.ws();
      out.push(this.value(key));
      this.ws();
      const c = this.s[this.i++];
      if (c === ']') return out;
      if (c !== ',') {
        this.i--;
        this.fail();
      }
    }
  }

  private object(): Record<string, unknown> {
    this.i++;
    const out: Record<string, unknown> = {};
    this.ws();
    if (this.s[this.i] === '}') {
      this.i++;
      return out;
    }
    for (;;) {
      this.ws();
      if (this.s[this.i] !== '"') this.fail();
      const k = this.string();
      this.ws();
      if (this.s[this.i++] !== ':') {
        this.i--;
        this.fail();
      }
      this.ws();
      // defineProperty: a "__proto__" key is data, as in JSON.parse
      Object.defineProperty(out, k, {
        value: this.value(k),
        enumerable: true,
        writable: true,
        configurable: true,
      });
      this.ws();
      const c = this.s[this.i++];
      if (c === '}') return out;
      if (c !== ',') {
        this.i--;
        this.fail();
      }
    }
  }
}

/**
 * `JSON.parse` that keeps decimals exact. A number under a decimal field name (see
 * {@link isDecimalField}) becomes its canonical decimal string; any other number that a double
 * cannot hold exactly also becomes a string; every other number stays a `number`. A JSON string
 * is returned as is, so a field may arrive as a number or as a string. Throws `SyntaxError` on
 * invalid JSON.
 */
export function parseJsonLossless<T = unknown>(text: string): T {
  return new Reader(text).parseDocument() as T;
}

const DECIMAL_TEXT = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

/** Validate a decimal string for the wire and return its exact digits (no `Number` conversion). */
export function decimalWireText(value: string): string {
  if (!DECIMAL_TEXT.test(value.trim())) {
    throw new TypeError(`not a decimal amount: ${JSON.stringify(value)}`);
  }
  return value.trim();
}

function write(value: unknown, key: string | undefined): string | undefined {
  if (
    value !== null &&
    typeof value === 'object' &&
    typeof (value as { toJSON?: unknown }).toJSON === 'function'
  ) {
    value = (value as { toJSON(k: string): unknown }).toJSON(key ?? '');
  }
  switch (typeof value) {
    case 'string':
      return key !== undefined && isDecimalField(key) && DECIMAL_TEXT.test(value.trim())
        ? value.trim()
        : JSON.stringify(value);
    case 'number':
      return JSON.stringify(value);
    case 'boolean':
      return value ? 'true' : 'false';
    case 'bigint':
      if (key !== undefined && isDecimalField(key)) return value.toString();
      throw new TypeError('BigInt can only be written under a decimal field name');
    case 'object': {
      if (value === null) return 'null';
      if (Array.isArray(value)) {
        return `[${value.map((v) => write(v, key) ?? 'null').join(',')}]`;
      }
      const parts: string[] = [];
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        const text = write(v, k);
        if (text !== undefined) parts.push(`${JSON.stringify(k)}:${text}`);
      }
      return `{${parts.join(',')}}`;
    }
    default:
      return undefined;
  }
}

/**
 * `JSON.stringify` that writes a decimal string under a decimal field name as a JSON number with
 * the same digits (`{"price":"12345678901234567.89"}` -> `{"price":12345678901234567.89}`); a
 * non-decimal string there stays a string. Everything else is as `JSON.stringify`.
 */
export function stringifyJsonLossless(value: unknown): string | undefined {
  return write(value, undefined);
}
