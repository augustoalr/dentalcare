import { isSupportedLocale, type SupportedLocale } from '@/domain/locale';

export const MAX_TAX_RATE_BPS = 10_000;
export const MAX_MONEY_AMOUNT_CENTS = 99_999_999_999;
export const EXCHANGE_RATE_SCALE = 1_000_000;
export const MIN_EXCHANGE_RATE_MICROS = 1;
export const MAX_EXCHANGE_RATE_MICROS = 999_999_999_999_999;
export const CLINIC_NAME_MAX_LENGTH = 120;
export const CURRENCY_SYMBOL_MAX_LENGTH = 10;
export const TAX_LABEL_MAX_LENGTH = 20;
export const TIMEZONE_MAX_LENGTH = 64;
export const PREVIEW_SAMPLE_SUBTOTAL_CENTS = 10_000;

const CURRENCY_CODE_PATTERN = /^[A-Z]{3}$/;
const PERCENT_INPUT_PATTERN = /^(\d+)(?:[.,](\d{1,2}))?$/;
const MONEY_INPUT_PATTERN = /^(\d+)(?:[.,](\d{1,2}))?$/;
const EXCHANGE_RATE_INPUT_PATTERN = /^(\d+)(?:[.,](\d{1,6}))?$/;
const TRAILING_ALPHANUMERIC_OR_DOT_PATTERN = /[\p{L}\p{N}.]$/u;
const EXCHANGE_RATE_SCALE_BIGINT = BigInt(EXCHANGE_RATE_SCALE);
const MIN_EXCHANGE_RATE_MICROS_BIGINT = BigInt(MIN_EXCHANGE_RATE_MICROS);
const MAX_EXCHANGE_RATE_MICROS_BIGINT = BigInt(MAX_EXCHANGE_RATE_MICROS);
const MIN_SAFE_INTEGER_BIGINT = BigInt(Number.MIN_SAFE_INTEGER);
const MAX_SAFE_INTEGER_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

export interface CurrencyDisplayConfig {
  readonly currencyCode: string;
  readonly currencySymbol: string;
}

export interface DualCurrencyConfig {
  readonly secondaryCurrencyCode: string;
  readonly secondaryCurrencySymbol: string;
  readonly exchangeRateMicros: number;
  readonly exchangeRateUpdatedAt: string | null;
}

export interface DualCurrencyClinicFields {
  readonly secondaryCurrencyCode?: string | null;
  readonly secondaryCurrencySymbol?: string | null;
  readonly exchangeRateMicros?: number | null;
  readonly exchangeRateUpdatedAt?: string | null;
}

export type DualCurrencyUpdateInput =
  | {
      readonly enabled: false;
    }
  | {
      readonly enabled: true;
      readonly secondaryCurrencyCode: string;
      readonly secondaryCurrencySymbol: string;
      readonly exchangeRateMicros: number;
    };

export interface RawDualCurrencyInput {
  readonly enabled: boolean;
  readonly secondaryCurrencyCode: string;
  readonly secondaryCurrencySymbol: string;
  readonly exchangeRateMicros: number | null;
}

export type SecondaryCurrencyCodeValidationErrorCode =
  | CurrencyCodeValidationErrorCode
  | 'secondary_currency_same_as_primary';

export type ExchangeRateValidationErrorCode = 'exchange_rate_invalid';

export interface DualCurrencyFieldErrors {
  readonly secondaryCurrencyCode: SecondaryCurrencyCodeValidationErrorCode | null;
  readonly secondaryCurrencySymbol: CurrencySymbolValidationErrorCode | null;
  readonly exchangeRateMicros: ExchangeRateValidationErrorCode | null;
}

export type DualCurrencyValidationResult =
  | {
      readonly valid: true;
      readonly value: DualCurrencyUpdateInput;
      readonly errors: DualCurrencyFieldErrors;
    }
  | {
      readonly valid: false;
      readonly value: null;
      readonly errors: DualCurrencyFieldErrors;
    };

export interface DualFormattedMoney {
  readonly primaryFormatted: string;
  readonly secondaryFormatted: string | null;
  readonly secondaryCents: number | null;
}

export interface ClinicSettingsInput {
  readonly name: string;
  readonly currencyCode: string;
  readonly currencySymbol: string;
  readonly taxRateBps: number;
  readonly taxLabel: string;
  readonly timezone: string;
  readonly defaultLocale: SupportedLocale;
}

export type ClinicSettingsPresetId =
  | 'uae'
  | 'spain'
  | 'usa'
  | 'venezuela_usd'
  | 'venezuela_ves';

export type ClinicSettingsPresetLabelKey =
  | 'settings.presets.uae'
  | 'settings.presets.spain'
  | 'settings.presets.usa'
  | 'settings.presets.venezuelaUsd'
  | 'settings.presets.venezuelaVes';

export interface ClinicSettingsPreset {
  readonly id: ClinicSettingsPresetId;
  readonly labelKey: ClinicSettingsPresetLabelKey;
  readonly currencyCode: string;
  readonly currencySymbol: string;
  readonly taxRateBps: number;
  readonly taxLabel: string;
  readonly timezone: string;
  readonly defaultLocale: SupportedLocale;
}

export const CLINIC_SETTINGS_PRESETS: readonly ClinicSettingsPreset[] =
  Object.freeze([
    Object.freeze({
      id: 'uae',
      labelKey: 'settings.presets.uae',
      currencyCode: 'AED',
      currencySymbol: 'AED',
      taxRateBps: 500,
      taxLabel: 'VAT',
      timezone: 'Asia/Dubai',
      defaultLocale: 'en',
    }),
    Object.freeze({
      id: 'spain',
      labelKey: 'settings.presets.spain',
      currencyCode: 'EUR',
      currencySymbol: '€',
      taxRateBps: 2100,
      taxLabel: 'IVA',
      timezone: 'Europe/Madrid',
      defaultLocale: 'es',
    }),
    Object.freeze({
      id: 'usa',
      labelKey: 'settings.presets.usa',
      currencyCode: 'USD',
      currencySymbol: '$',
      taxRateBps: 0,
      taxLabel: 'Tax',
      timezone: 'America/New_York',
      defaultLocale: 'en',
    }),
    Object.freeze({
      id: 'venezuela_usd',
      labelKey: 'settings.presets.venezuelaUsd',
      currencyCode: 'USD',
      currencySymbol: '$',
      taxRateBps: 0,
      taxLabel: 'IVA',
      timezone: 'America/Caracas',
      defaultLocale: 'es',
    }),
    Object.freeze({
      id: 'venezuela_ves',
      labelKey: 'settings.presets.venezuelaVes',
      currencyCode: 'VES',
      currencySymbol: 'Bs.',
      taxRateBps: 1600,
      taxLabel: 'IVA',
      timezone: 'America/Caracas',
      defaultLocale: 'es',
    }),
  ]);

export const COMMON_CLINIC_TIMEZONES: readonly string[] = Object.freeze([
  'Asia/Dubai',
  'Europe/Madrid',
  'Europe/London',
  'America/Caracas',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'America/Mexico_City',
  'America/Bogota',
  'America/Argentina/Buenos_Aires',
  'UTC',
]);

export interface TaxSummaryCents {
  readonly subtotalCents: number;
  readonly taxCents: number;
  readonly totalCents: number;
}

export interface RawClinicSettingsInput {
  readonly name: string;
  readonly currencyCode: string;
  readonly currencySymbol: string;
  readonly taxRateBps: number | null;
  readonly taxLabel: string;
  readonly timezone: string;
  readonly defaultLocale: string;
}

export type NameValidationErrorCode = 'name_required' | 'name_too_long';
export type CurrencyCodeValidationErrorCode =
  | 'currency_code_required'
  | 'currency_code_invalid';
export type CurrencySymbolValidationErrorCode =
  | 'currency_symbol_required'
  | 'currency_symbol_too_long';
export type TaxRateValidationErrorCode = 'tax_rate_invalid';
export type TaxLabelValidationErrorCode =
  | 'tax_label_required'
  | 'tax_label_too_long';
export type TimezoneValidationErrorCode =
  | 'timezone_required'
  | 'timezone_too_long';
export type DefaultLocaleValidationErrorCode = 'default_locale_invalid';

export interface ClinicSettingsFieldErrors {
  readonly name: NameValidationErrorCode | null;
  readonly currencyCode: CurrencyCodeValidationErrorCode | null;
  readonly currencySymbol: CurrencySymbolValidationErrorCode | null;
  readonly taxRateBps: TaxRateValidationErrorCode | null;
  readonly taxLabel: TaxLabelValidationErrorCode | null;
  readonly timezone: TimezoneValidationErrorCode | null;
  readonly defaultLocale: DefaultLocaleValidationErrorCode | null;
}

export type ClinicSettingsValidationResult =
  | {
      readonly valid: true;
      readonly value: ClinicSettingsInput;
      readonly errors: ClinicSettingsFieldErrors;
    }
  | {
      readonly valid: false;
      readonly value: null;
      readonly errors: ClinicSettingsFieldErrors;
    };

function groupThousands(digits: string, separator: string): string {
  if (digits.length <= 3) {
    return digits;
  }

  const groups: string[] = [];
  for (let end = digits.length; end > 0; end -= 3) {
    const start = Math.max(0, end - 3);
    groups.push(digits.slice(start, end));
  }

  return groups.reverse().join(separator);
}

function assertValidTaxRateBps(taxRateBps: number): void {
  if (
    !Number.isSafeInteger(taxRateBps) ||
    taxRateBps < 0 ||
    taxRateBps > MAX_TAX_RATE_BPS
  ) {
    throw new RangeError(
      `taxRateBps must be a safe integer between 0 and ${MAX_TAX_RATE_BPS}`,
    );
  }
}

/**
 * Formats an integer amount in cents without floating-point division drift.
 * Uses locale-specific separators (`en`: `1,250.00`, `es`: `1.250,00`), prepends `-`
 * on negative amounts, and combines `currencySymbol` cleanly (e.g. `AED 1,250.00`,
 * `€1.250,00`, `$1,250.00`).
 */
export function formatMoney(
  amountCents: number,
  config: CurrencyDisplayConfig,
  locale: SupportedLocale,
): string {
  if (!Number.isSafeInteger(amountCents)) {
    throw new RangeError('amountCents must be a safe integer');
  }

  const normalizedCents = amountCents === 0 ? 0 : amountCents;
  const isNegative = normalizedCents < 0;
  const rawBig = BigInt(normalizedCents);
  const absCents = rawBig < 0n ? -rawBig : rawBig;

  const wholeUnits = absCents / 100n;
  const remainderCents = absCents % 100n;

  const thousandsSeparator = locale === 'es' ? '.' : ',';
  const decimalSeparator = locale === 'es' ? ',' : '.';

  const formattedWhole = groupThousands(
    wholeUnits.toString(),
    thousandsSeparator,
  );
  const formattedCents = remainderCents.toString().padStart(2, '0');
  const formattedMagnitude = `${formattedWhole}${decimalSeparator}${formattedCents}`;

  const sign = isNegative ? '-' : '';
  const symbol = config.currencySymbol.trim() || config.currencyCode.trim();

  if (symbol.length === 0) {
    return `${sign}${formattedMagnitude}`;
  }

  const requiresSpace = TRAILING_ALPHANUMERIC_OR_DOT_PATTERN.test(symbol);
  return requiresSpace
    ? `${sign}${symbol} ${formattedMagnitude}`
    : `${sign}${symbol}${formattedMagnitude}`;
}

/**
 * Calculates exact integer tax cents from integer `subtotalCents` and `taxRateBps`
 * (`0..10000`, where `500` = `5.00%` and `2100` = `21.00%`) using `BigInt` symmetric
 * half-up rounding without floating-point arithmetic.
 */
export function calculateTaxCents(
  subtotalCents: number,
  taxRateBps: number,
): number {
  if (!Number.isSafeInteger(subtotalCents)) {
    throw new RangeError('subtotalCents must be a safe integer');
  }
  assertValidTaxRateBps(taxRateBps);

  if (subtotalCents === 0 || taxRateBps === 0) {
    return 0;
  }

  const isNegative = subtotalCents < 0;
  const rawBig = BigInt(subtotalCents);
  const absSubtotal = rawBig < 0n ? -rawBig : rawBig;

  const absTax = (absSubtotal * BigInt(taxRateBps) + 5000n) / 10000n;
  const signedTax = isNegative ? -absTax : absTax;
  const result = Number(signedTax);

  if (!Number.isSafeInteger(result)) {
    throw new RangeError('Calculated taxCents exceeds safe integer range');
  }

  return result === 0 ? 0 : result;
}

/**
 * Computes an immutable `{ subtotalCents, taxCents, totalCents }` breakdown in integer cents.
 */
export function calculateTaxSummaryCents(
  subtotalCents: number,
  taxRateBps: number,
): TaxSummaryCents {
  const taxCents = calculateTaxCents(subtotalCents, taxRateBps);
  const normalizedSubtotal = subtotalCents === 0 ? 0 : subtotalCents;
  const totalCents = normalizedSubtotal + taxCents;

  if (!Number.isSafeInteger(totalCents)) {
    throw new RangeError('Calculated totalCents exceeds safe integer range');
  }

  return Object.freeze({
    subtotalCents: normalizedSubtotal,
    taxCents,
    totalCents: totalCents === 0 ? 0 : totalCents,
  });
}

/**
 * Parses a human percentage string (`"5"`, `"5.00"`, `"21"`, `"0"`, `"7.5"`, `"7,5"`, `"100"`)
 * into basis points (`0..10000`) using pure integer arithmetic. Returns `null` for blank,
 * negative, `> 100`, `> 2` decimal places, or malformed strings.
 */
export function percentStringToBps(rawPercent: string): number | null {
  const trimmed = rawPercent.trim();
  if (trimmed.length === 0) {
    return null;
  }

  const match = PERCENT_INPUT_PATTERN.exec(trimmed);
  if (!match) {
    return null;
  }

  const wholePart = match[1] ?? '';
  const fracPart = match[2] ?? '';

  const significantWhole = wholePart.replace(/^0+/, '') || '0';
  if (significantWhole.length > 3) {
    return null;
  }

  const whole = Number.parseInt(significantWhole, 10);
  const frac = Number.parseInt(fracPart.padEnd(2, '0'), 10);
  const bps = whole * 100 + frac;

  if (!Number.isSafeInteger(bps) || bps < 0 || bps > MAX_TAX_RATE_BPS) {
    return null;
  }

  return bps;
}

/**
 * Formats integer basis points (`0..10000`) as a clean percentage string
 * (`500` -> `"5"`, `525` -> `"5.25"`, `750` -> `"7.5"`, `0` -> `"0"`).
 */
export function bpsToPercentString(taxRateBps: number): string {
  assertValidTaxRateBps(taxRateBps);

  const whole = Math.trunc(taxRateBps / 100);
  const remainder = taxRateBps % 100;

  if (remainder === 0) {
    return String(whole);
  }

  const trimmedFraction = String(remainder).padStart(2, '0').replace(/0$/, '');
  return `${whole}.${trimmedFraction}`;
}

function assertValidMaxMoneyCents(maxCents: number): void {
  if (!Number.isSafeInteger(maxCents) || maxCents < 0) {
    throw new RangeError('maxCents must be a non-negative safe integer');
  }
}

/**
 * Parses a human decimal money string (`"0"`, `"50"`, `"150.5"`, `"150.50"`,
 * `"150,50"`, `"0000150.50"`, `"19.99"`) into exact integer cents using `BigInt`
 * without any floating-point arithmetic. Returns `null` for blank, negative,
 * incomplete decimals (`".50"`, `"50."`), `> 2` decimals, ambiguous multi-separator
 * strings, non-numeric input, or values exceeding `maxCents`.
 */
export function moneyStringToCents(
  rawAmount: string,
  maxCents: number = MAX_MONEY_AMOUNT_CENTS,
): number | null {
  assertValidMaxMoneyCents(maxCents);

  const trimmed = rawAmount.trim();
  if (trimmed.length === 0) {
    return null;
  }

  const match = MONEY_INPUT_PATTERN.exec(trimmed);
  if (!match) {
    return null;
  }

  const rawWhole = match[1] ?? '';
  const rawFrac = match[2] ?? '';

  const significantWhole = rawWhole.replace(/^0+/, '') || '0';
  const paddedFrac = rawFrac.padEnd(2, '0');

  const totalCentsBig = BigInt(significantWhole) * 100n + BigInt(paddedFrac);
  if (totalCentsBig < 0n || totalCentsBig > BigInt(maxCents)) {
    return null;
  }

  const result = Number(totalCentsBig);
  if (!Number.isSafeInteger(result)) {
    return null;
  }

  return result === 0 ? 0 : result;
}

/**
 * Formats a non-negative safe integer amount in cents into a canonical input
 * decimal string (`0` -> `"0.00"`, `5` -> `"0.05"`, `1999` -> `"19.99"`,
 * `15000` -> `"150.00"`) using pure `BigInt` division.
 */
export function centsToInputString(amountCents: number): string {
  if (!Number.isSafeInteger(amountCents) || amountCents < 0) {
    throw new RangeError('amountCents must be a non-negative safe integer');
  }

  const normalizedCents = amountCents === 0 ? 0 : amountCents;
  const centsBig = BigInt(normalizedCents);
  const wholeUnits = centsBig / 100n;
  const remainderCents = centsBig % 100n;

  return `${wholeUnits.toString()}.${remainderCents.toString().padStart(2, '0')}`;
}

/**
 * Pure validation aligned 1:1 with PostgreSQL `public.clinics` CHECK constraints
 * plus safe upper bounds, returning typed field error codes and a normalized value.
 */
export function validateClinicSettings(
  raw: RawClinicSettingsInput,
): ClinicSettingsValidationResult {
  const normalizedName = raw.name.trim();
  const normalizedCurrencyCode = raw.currencyCode.trim().toUpperCase();
  const normalizedCurrencySymbol = raw.currencySymbol.trim();
  const normalizedTaxLabel = raw.taxLabel.trim();
  const normalizedTimezone = raw.timezone.trim();
  const normalizedLocaleCandidate = raw.defaultLocale.trim().toLowerCase();

  let nameError: NameValidationErrorCode | null = null;
  if (normalizedName.length === 0) {
    nameError = 'name_required';
  } else if (normalizedName.length > CLINIC_NAME_MAX_LENGTH) {
    nameError = 'name_too_long';
  }

  let currencyCodeError: CurrencyCodeValidationErrorCode | null = null;
  if (normalizedCurrencyCode.length === 0) {
    currencyCodeError = 'currency_code_required';
  } else if (!CURRENCY_CODE_PATTERN.test(normalizedCurrencyCode)) {
    currencyCodeError = 'currency_code_invalid';
  }

  let currencySymbolError: CurrencySymbolValidationErrorCode | null = null;
  if (normalizedCurrencySymbol.length === 0) {
    currencySymbolError = 'currency_symbol_required';
  } else if (normalizedCurrencySymbol.length > CURRENCY_SYMBOL_MAX_LENGTH) {
    currencySymbolError = 'currency_symbol_too_long';
  }

  const taxRateError: TaxRateValidationErrorCode | null =
    raw.taxRateBps === null ||
    !Number.isSafeInteger(raw.taxRateBps) ||
    raw.taxRateBps < 0 ||
    raw.taxRateBps > MAX_TAX_RATE_BPS
      ? 'tax_rate_invalid'
      : null;

  let taxLabelError: TaxLabelValidationErrorCode | null = null;
  if (normalizedTaxLabel.length === 0) {
    taxLabelError = 'tax_label_required';
  } else if (normalizedTaxLabel.length > TAX_LABEL_MAX_LENGTH) {
    taxLabelError = 'tax_label_too_long';
  }

  let timezoneError: TimezoneValidationErrorCode | null = null;
  if (normalizedTimezone.length === 0) {
    timezoneError = 'timezone_required';
  } else if (normalizedTimezone.length > TIMEZONE_MAX_LENGTH) {
    timezoneError = 'timezone_too_long';
  }

  const defaultLocaleError: DefaultLocaleValidationErrorCode | null =
    isSupportedLocale(normalizedLocaleCandidate)
      ? null
      : 'default_locale_invalid';

  const errors: ClinicSettingsFieldErrors = Object.freeze({
    name: nameError,
    currencyCode: currencyCodeError,
    currencySymbol: currencySymbolError,
    taxRateBps: taxRateError,
    taxLabel: taxLabelError,
    timezone: timezoneError,
    defaultLocale: defaultLocaleError,
  });

  if (
    nameError !== null ||
    currencyCodeError !== null ||
    currencySymbolError !== null ||
    taxRateError !== null ||
    taxLabelError !== null ||
    timezoneError !== null ||
    defaultLocaleError !== null ||
    raw.taxRateBps === null ||
    !isSupportedLocale(normalizedLocaleCandidate)
  ) {
    return Object.freeze({
      valid: false,
      value: null,
      errors,
    });
  }

  const value: ClinicSettingsInput = Object.freeze({
    name: normalizedName,
    currencyCode: normalizedCurrencyCode,
    currencySymbol: normalizedCurrencySymbol,
    taxRateBps: raw.taxRateBps,
    taxLabel: normalizedTaxLabel,
    timezone: normalizedTimezone,
    defaultLocale: normalizedLocaleCandidate,
  });

  return Object.freeze({
    valid: true,
    value,
    errors,
  });
}

/**
 * Pure structural equality check across all 7 configurable clinic fields.
 */
export function areClinicSettingsEqual(
  left: ClinicSettingsInput,
  right: ClinicSettingsInput,
): boolean {
  return (
    left.name === right.name &&
    left.currencyCode === right.currencyCode &&
    left.currencySymbol === right.currencySymbol &&
    left.taxRateBps === right.taxRateBps &&
    left.taxLabel === right.taxLabel &&
    left.timezone === right.timezone &&
    left.defaultLocale === right.defaultLocale
  );
}

function assertValidExchangeRateMicros(rateMicros: number): void {
  if (
    !Number.isSafeInteger(rateMicros) ||
    rateMicros < MIN_EXCHANGE_RATE_MICROS ||
    rateMicros > MAX_EXCHANGE_RATE_MICROS
  ) {
    throw new RangeError(
      `exchangeRateMicros must be a safe integer between ${MIN_EXCHANGE_RATE_MICROS} and ${MAX_EXCHANGE_RATE_MICROS}`,
    );
  }
}

function formatSymbolWithMagnitude(
  symbol: string,
  formattedMagnitude: string,
  sign: string = '',
): string {
  const trimmedSymbol = symbol.trim();
  if (trimmedSymbol.length === 0) {
    return `${sign}${formattedMagnitude}`;
  }

  const requiresSpace = TRAILING_ALPHANUMERIC_OR_DOT_PATTERN.test(trimmedSymbol);
  return requiresSpace
    ? `${sign}${trimmedSymbol} ${formattedMagnitude}`
    : `${sign}${trimmedSymbol}${formattedMagnitude}`;
}

/**
 * Parses a human exchange rate string (`"52"`, `"52.35"`, `"52,3456"`, `"0.92"`,
 * `"0.000001"`, `"00036.50"`) into exact integer micros (scale `10^6`) using `BigInt`
 * with zero floating-point arithmetic. Returns `null` for blank, zero, negative,
 * incomplete decimals (`".5"`, `"5."`), `> 6` decimals, multiple separators, letters,
 * or values exceeding `MAX_EXCHANGE_RATE_MICROS`.
 */
export function exchangeRateStringToMicros(rawRate: string): number | null {
  const trimmed = rawRate.trim();
  if (trimmed.length === 0) {
    return null;
  }

  const match = EXCHANGE_RATE_INPUT_PATTERN.exec(trimmed);
  if (!match) {
    return null;
  }

  const rawWhole = match[1] ?? '';
  const rawFrac = match[2] ?? '';

  const significantWhole = rawWhole.replace(/^0+/, '') || '0';
  const paddedFrac = rawFrac.padEnd(6, '0');

  const totalMicrosBig =
    BigInt(significantWhole) * EXCHANGE_RATE_SCALE_BIGINT + BigInt(paddedFrac);

  if (
    totalMicrosBig < MIN_EXCHANGE_RATE_MICROS_BIGINT ||
    totalMicrosBig > MAX_EXCHANGE_RATE_MICROS_BIGINT
  ) {
    return null;
  }

  const result = Number(totalMicrosBig);
  if (!Number.isSafeInteger(result)) {
    return null;
  }

  return result;
}

/**
 * Formats positive integer exchange rate micros (`1..MAX_EXCHANGE_RATE_MICROS`)
 * into a canonical decimal string using pure `BigInt` division, trimming trailing
 * zeros without dropping below `minDecimals` (`0..6`, default `2`).
 */
export function microsToExchangeRateString(
  rateMicros: number,
  minDecimals: number = 2,
): string {
  assertValidExchangeRateMicros(rateMicros);

  if (!Number.isSafeInteger(minDecimals) || minDecimals < 0 || minDecimals > 6) {
    throw new RangeError('minDecimals must be an integer between 0 and 6');
  }

  const rateBig = BigInt(rateMicros);
  const wholeUnits = rateBig / EXCHANGE_RATE_SCALE_BIGINT;
  const remainder = rateBig % EXCHANGE_RATE_SCALE_BIGINT;

  let frac = remainder.toString().padStart(6, '0');
  while (frac.length > minDecimals && frac.endsWith('0')) {
    frac = frac.slice(0, -1);
  }

  if (frac.length === 0) {
    return wholeUnits.toString();
  }

  return `${wholeUnits.toString()}.${frac}`;
}

/**
 * Formats an exchange rate for display in EN or ES with localized thousand and
 * decimal separators (e.g. `es`: `1 USD = Bs. 52,35`, `en`: `1 USD = Bs. 52.35`).
 */
export function formatExchangeRateDisplay(
  primaryCurrencyCode: string,
  secondaryCurrencySymbol: string,
  rateMicros: number,
  locale: SupportedLocale,
): string {
  const canonicalRate = microsToExchangeRateString(rateMicros, 2);
  const [wholePart = '0', fracPart = '00'] = canonicalRate.split('.');

  const thousandsSeparator = locale === 'es' ? '.' : ',';
  const decimalSeparator = locale === 'es' ? ',' : '.';

  const formattedWhole = groupThousands(wholePart, thousandsSeparator);
  const formattedMagnitude = `${formattedWhole}${decimalSeparator}${fracPart}`;
  const formattedSecondary = formatSymbolWithMagnitude(
    secondaryCurrencySymbol,
    formattedMagnitude,
  );
  const normalizedPrimaryCode = primaryCurrencyCode.trim().toUpperCase();

  return `1 ${normalizedPrimaryCode} = ${formattedSecondary}`;
}

/**
 * Converts integer cents in the primary currency to integer cents in the secondary
 * currency using pure `BigInt` arithmetic and exact symmetric half-up rounding
 * (`remainder * 2n >= 1_000_000n`). Throws `RangeError` on invalid inputs or if the
 * result overflows `Number.MAX_SAFE_INTEGER`.
 */
export function convertPrimaryToSecondaryCents(
  primaryCents: number,
  exchangeRateMicros: number,
): number {
  if (!Number.isSafeInteger(primaryCents)) {
    throw new RangeError('primaryCents must be a safe integer');
  }
  assertValidExchangeRateMicros(exchangeRateMicros);

  if (primaryCents === 0) {
    return 0;
  }

  const isNegative = primaryCents < 0;
  const rawBig = BigInt(primaryCents);
  const absPrimary = rawBig < 0n ? -rawBig : rawBig;

  const numerator = absPrimary * BigInt(exchangeRateMicros);
  const quotient = numerator / EXCHANGE_RATE_SCALE_BIGINT;
  const remainder = numerator % EXCHANGE_RATE_SCALE_BIGINT;
  const rounded =
    remainder * 2n >= EXCHANGE_RATE_SCALE_BIGINT ? quotient + 1n : quotient;
  const signed = isNegative ? -rounded : rounded;

  if (signed < MIN_SAFE_INTEGER_BIGINT || signed > MAX_SAFE_INTEGER_BIGINT) {
    throw new RangeError(
      'Converted secondaryCents exceeds safe integer range',
    );
  }

  const result = Number(signed);
  return result === 0 ? 0 : result;
}

/**
 * Converts integer cents in the secondary currency back to integer cents in the
 * primary currency using pure `BigInt` arithmetic and exact symmetric half-up
 * rounding (`remainder * 2n >= divisor`). Throws `RangeError` on invalid inputs or
 * if the result overflows `Number.MAX_SAFE_INTEGER`.
 */
export function convertSecondaryToPrimaryCents(
  secondaryCents: number,
  exchangeRateMicros: number,
): number {
  if (!Number.isSafeInteger(secondaryCents)) {
    throw new RangeError('secondaryCents must be a safe integer');
  }
  assertValidExchangeRateMicros(exchangeRateMicros);

  if (secondaryCents === 0) {
    return 0;
  }

  const isNegative = secondaryCents < 0;
  const rawBig = BigInt(secondaryCents);
  const absSecondary = rawBig < 0n ? -rawBig : rawBig;

  const numerator = absSecondary * EXCHANGE_RATE_SCALE_BIGINT;
  const divisor = BigInt(exchangeRateMicros);
  const quotient = numerator / divisor;
  const remainder = numerator % divisor;
  const rounded = remainder * 2n >= divisor ? quotient + 1n : quotient;
  const signed = isNegative ? -rounded : rounded;

  if (signed < MIN_SAFE_INTEGER_BIGINT || signed > MAX_SAFE_INTEGER_BIGINT) {
    throw new RangeError('Converted primaryCents exceeds safe integer range');
  }

  const result = Number(signed);
  return result === 0 ? 0 : result;
}

/**
 * Formats an amount in primary currency and, when dual currency is enabled, also
 * computes and formats its secondary currency equivalent. Safely degrades to
 * `{ primaryFormatted, secondaryFormatted: null, secondaryCents: null }` if the
 * `primaryCents * exchangeRateMicros` product overflows `Number.MAX_SAFE_INTEGER`
 * so UI views never crash on extreme valid rates (B-02).
 */
export function formatDualMoney(
  primaryCents: number,
  primaryConfig: CurrencyDisplayConfig,
  dualCurrency: DualCurrencyConfig | null,
  locale: SupportedLocale,
): DualFormattedMoney {
  const primaryFormatted = formatMoney(primaryCents, primaryConfig, locale);

  if (dualCurrency === null) {
    return Object.freeze({
      primaryFormatted,
      secondaryFormatted: null,
      secondaryCents: null,
    });
  }

  let secondaryCents: number;
  try {
    secondaryCents = convertPrimaryToSecondaryCents(
      primaryCents,
      dualCurrency.exchangeRateMicros,
    );
  } catch (error) {
    if (error instanceof RangeError) {
      return Object.freeze({
        primaryFormatted,
        secondaryFormatted: null,
        secondaryCents: null,
      });
    }
    throw error;
  }

  const secondaryFormatted = formatMoney(
    secondaryCents,
    {
      currencyCode: dualCurrency.secondaryCurrencyCode,
      currencySymbol: dualCurrency.secondaryCurrencySymbol,
    },
    locale,
  );

  return Object.freeze({
    primaryFormatted,
    secondaryFormatted,
    secondaryCents,
  });
}

/**
 * Pure validation aligned 1:1 with PostgreSQL `clinics_dual_currency_consistency_check`.
 */
export function validateDualCurrencyInput(
  raw: RawDualCurrencyInput,
  primaryCurrencyCode: string,
): DualCurrencyValidationResult {
  const emptyErrors: DualCurrencyFieldErrors = Object.freeze({
    secondaryCurrencyCode: null,
    secondaryCurrencySymbol: null,
    exchangeRateMicros: null,
  });

  if (!raw.enabled) {
    return Object.freeze({
      valid: true,
      value: Object.freeze({ enabled: false }),
      errors: emptyErrors,
    });
  }

  const normalizedPrimaryCode = primaryCurrencyCode.trim().toUpperCase();
  const normalizedSecondaryCode = raw.secondaryCurrencyCode.trim().toUpperCase();
  const normalizedSecondarySymbol = raw.secondaryCurrencySymbol.trim();

  let secondaryCurrencyCodeError: SecondaryCurrencyCodeValidationErrorCode | null =
    null;
  if (normalizedSecondaryCode.length === 0) {
    secondaryCurrencyCodeError = 'currency_code_required';
  } else if (!CURRENCY_CODE_PATTERN.test(normalizedSecondaryCode)) {
    secondaryCurrencyCodeError = 'currency_code_invalid';
  } else if (normalizedSecondaryCode === normalizedPrimaryCode) {
    secondaryCurrencyCodeError = 'secondary_currency_same_as_primary';
  }

  let secondaryCurrencySymbolError: CurrencySymbolValidationErrorCode | null =
    null;
  if (normalizedSecondarySymbol.length === 0) {
    secondaryCurrencySymbolError = 'currency_symbol_required';
  } else if (normalizedSecondarySymbol.length > CURRENCY_SYMBOL_MAX_LENGTH) {
    secondaryCurrencySymbolError = 'currency_symbol_too_long';
  }

  const exchangeRateMicrosError: ExchangeRateValidationErrorCode | null =
    raw.exchangeRateMicros === null ||
    !Number.isSafeInteger(raw.exchangeRateMicros) ||
    raw.exchangeRateMicros < MIN_EXCHANGE_RATE_MICROS ||
    raw.exchangeRateMicros > MAX_EXCHANGE_RATE_MICROS
      ? 'exchange_rate_invalid'
      : null;

  const errors: DualCurrencyFieldErrors = Object.freeze({
    secondaryCurrencyCode: secondaryCurrencyCodeError,
    secondaryCurrencySymbol: secondaryCurrencySymbolError,
    exchangeRateMicros: exchangeRateMicrosError,
  });

  if (
    secondaryCurrencyCodeError !== null ||
    secondaryCurrencySymbolError !== null ||
    exchangeRateMicrosError !== null ||
    raw.exchangeRateMicros === null
  ) {
    return Object.freeze({
      valid: false,
      value: null,
      errors,
    });
  }

  const value: DualCurrencyUpdateInput = Object.freeze({
    enabled: true,
    secondaryCurrencyCode: normalizedSecondaryCode,
    secondaryCurrencySymbol: normalizedSecondarySymbol,
    exchangeRateMicros: raw.exchangeRateMicros,
  });

  return Object.freeze({
    valid: true,
    value,
    errors,
  });
}

/**
 * Extracts an immutable `DualCurrencyConfig` from any clinic object implementing
 * `DualCurrencyClinicFields`, or returns `null` when dual currency is disabled
 * or incomplete.
 */
export function getClinicDualCurrencyConfig(
  clinic: DualCurrencyClinicFields,
): DualCurrencyConfig | null {
  if (
    clinic.secondaryCurrencyCode === null ||
    clinic.secondaryCurrencyCode === undefined ||
    clinic.secondaryCurrencySymbol === null ||
    clinic.secondaryCurrencySymbol === undefined ||
    clinic.exchangeRateMicros === null ||
    clinic.exchangeRateMicros === undefined
  ) {
    return null;
  }

  const secondaryCurrencyCode = clinic.secondaryCurrencyCode
    .trim()
    .toUpperCase();
  const secondaryCurrencySymbol = clinic.secondaryCurrencySymbol.trim();

  if (
    !CURRENCY_CODE_PATTERN.test(secondaryCurrencyCode) ||
    secondaryCurrencySymbol.length === 0 ||
    secondaryCurrencySymbol.length > CURRENCY_SYMBOL_MAX_LENGTH ||
    !Number.isSafeInteger(clinic.exchangeRateMicros) ||
    clinic.exchangeRateMicros < MIN_EXCHANGE_RATE_MICROS ||
    clinic.exchangeRateMicros > MAX_EXCHANGE_RATE_MICROS
  ) {
    return null;
  }

  return Object.freeze({
    secondaryCurrencyCode,
    secondaryCurrencySymbol,
    exchangeRateMicros: clinic.exchangeRateMicros,
    exchangeRateUpdatedAt: clinic.exchangeRateUpdatedAt ?? null,
  });
}
