import { describe, expect, it } from 'vitest';
import {
  areClinicSettingsEqual,
  bpsToPercentString,
  calculateTaxCents,
  calculateTaxSummaryCents,
  centsToInputString,
  CLINIC_SETTINGS_PRESETS,
  COMMON_CLINIC_TIMEZONES,
  convertPrimaryToSecondaryCents,
  convertSecondaryToPrimaryCents,
  EXCHANGE_RATE_SCALE,
  exchangeRateStringToMicros,
  formatDualMoney,
  formatExchangeRateDisplay,
  formatMoney,
  getClinicDualCurrencyConfig,
  MAX_EXCHANGE_RATE_MICROS,
  MAX_MONEY_AMOUNT_CENTS,
  microsToExchangeRateString,
  MIN_EXCHANGE_RATE_MICROS,
  moneyStringToCents,
  percentStringToBps,
  validateClinicSettings,
  validateDualCurrencyInput,
  type CurrencyDisplayConfig,
  type DualCurrencyConfig,
} from './money';

const AED_CONFIG: CurrencyDisplayConfig = Object.freeze({
  currencyCode: 'AED',
  currencySymbol: 'AED',
});

const EUR_CONFIG: CurrencyDisplayConfig = Object.freeze({
  currencyCode: 'EUR',
  currencySymbol: '€',
});

const USD_CONFIG: CurrencyDisplayConfig = Object.freeze({
  currencyCode: 'USD',
  currencySymbol: '$',
});

const VES_CONFIG: CurrencyDisplayConfig = Object.freeze({
  currencyCode: 'VES',
  currencySymbol: 'Bs.',
});

describe('T-04 Pure money, tax (_bps) and multi-country clinic settings domain', () => {
  describe('formatMoney', () => {
    it('formats AED, EUR, USD, and VES (Bs.) amounts accurately in both en and es locales', () => {
      expect(formatMoney(125_000, AED_CONFIG, 'en')).toBe('AED 1,250.00');
      expect(formatMoney(125_000, AED_CONFIG, 'es')).toBe('AED 1.250,00');

      expect(formatMoney(125_000, EUR_CONFIG, 'en')).toBe('€1,250.00');
      expect(formatMoney(125_000, EUR_CONFIG, 'es')).toBe('€1.250,00');

      expect(formatMoney(125_000, USD_CONFIG, 'en')).toBe('$1,250.00');
      expect(formatMoney(125_000, USD_CONFIG, 'es')).toBe('$1.250,00');

      expect(formatMoney(125_000, VES_CONFIG, 'en')).toBe('Bs. 1,250.00');
      expect(formatMoney(125_000, VES_CONFIG, 'es')).toBe('Bs. 1.250,00');
      expect(formatMoney(-125_050, VES_CONFIG, 'es')).toBe('-Bs. 1.250,50');
    });

    it('handles zero, -0, single-digit cents, negative amounts, and massive safe integers without float drift', () => {
      expect(formatMoney(0, AED_CONFIG, 'en')).toBe('AED 0.00');
      expect(formatMoney(-0, EUR_CONFIG, 'es')).toBe('€0,00');
      expect(formatMoney(5, USD_CONFIG, 'en')).toBe('$0.05');
      expect(formatMoney(99, EUR_CONFIG, 'es')).toBe('€0,99');

      expect(formatMoney(-125_050, AED_CONFIG, 'en')).toBe('-AED 1,250.50');
      expect(formatMoney(-125_050, EUR_CONFIG, 'es')).toBe('-€1.250,50');
      expect(formatMoney(-125_050, USD_CONFIG, 'en')).toBe('-$1,250.50');

      // Exact BigInt division at Number.MAX_SAFE_INTEGER (9,007,199,254,740,991 cents)
      expect(formatMoney(Number.MAX_SAFE_INTEGER, USD_CONFIG, 'en')).toBe(
        '$90,071,992,547,409.91',
      );
    });

    it('falls back to currencyCode when currencySymbol is blank and handles empty config safely', () => {
      expect(
        formatMoney(10_000, { currencyCode: 'AED', currencySymbol: '   ' }, 'en'),
      ).toBe('AED 100.00');
      expect(
        formatMoney(10_000, { currencyCode: '', currencySymbol: '' }, 'es'),
      ).toBe('100,00');
    });

    it('throws RangeError when amountCents is not a safe integer', () => {
      expect(() => formatMoney(12.5, AED_CONFIG, 'en')).toThrow(RangeError);
      expect(() => formatMoney(Number.NaN, EUR_CONFIG, 'es')).toThrow(RangeError);
      expect(() =>
        formatMoney(Number.POSITIVE_INFINITY, USD_CONFIG, 'en'),
      ).toThrow(RangeError);
      expect(() =>
        formatMoney(Number.MAX_SAFE_INTEGER + 1, USD_CONFIG, 'en'),
      ).toThrow(RangeError);
    });
  });

  describe('calculateTaxCents and calculateTaxSummaryCents', () => {
    it('calculates exact tax and immutable totals for AED (5% = 500 bps), EUR (21% = 2100 bps), and USD (0% = 0 bps)', () => {
      // AED 5% VAT on 1,250.00 (125,000 cents) -> 62.50 (6,250 cents) -> 1,312.50 (131,250 cents)
      const aedSummary = calculateTaxSummaryCents(125_000, 500);
      expect(Object.isFrozen(aedSummary)).toBe(true);
      expect(aedSummary).toEqual({
        subtotalCents: 125_000,
        taxCents: 6_250,
        totalCents: 131_250,
      });
      expect(formatMoney(aedSummary.totalCents, AED_CONFIG, 'en')).toBe(
        'AED 1,312.50',
      );
      expect(formatMoney(aedSummary.totalCents, AED_CONFIG, 'es')).toBe(
        'AED 1.312,50',
      );

      // EUR 21% IVA on 1,250.00 (125,000 cents) -> 262.50 (26,250 cents) -> 1,512.50 (151,250 cents)
      const eurSummary = calculateTaxSummaryCents(125_000, 2100);
      expect(Object.isFrozen(eurSummary)).toBe(true);
      expect(eurSummary).toEqual({
        subtotalCents: 125_000,
        taxCents: 26_250,
        totalCents: 151_250,
      });
      expect(formatMoney(eurSummary.totalCents, EUR_CONFIG, 'en')).toBe(
        '€1,512.50',
      );
      expect(formatMoney(eurSummary.totalCents, EUR_CONFIG, 'es')).toBe(
        '€1.512,50',
      );

      // USD 0% Tax on 1,250.00 (125,000 cents) -> 0.00 (0 cents) -> 1,250.00 (125,000 cents)
      const usdSummary = calculateTaxSummaryCents(125_000, 0);
      expect(Object.isFrozen(usdSummary)).toBe(true);
      expect(usdSummary).toEqual({
        subtotalCents: 125_000,
        taxCents: 0,
        totalCents: 125_000,
      });
      expect(formatMoney(usdSummary.totalCents, USD_CONFIG, 'en')).toBe(
        '$1,250.00',
      );
      expect(formatMoney(usdSummary.totalCents, USD_CONFIG, 'es')).toBe(
        '$1.250,00',
      );

      // VES 16% IVA on 1,250.00 (125,000 cents) -> 200.00 (20,000 cents) -> 1,450.00 (145,000 cents)
      const vesSummary = calculateTaxSummaryCents(125_000, 1600);
      expect(Object.isFrozen(vesSummary)).toBe(true);
      expect(vesSummary).toEqual({
        subtotalCents: 125_000,
        taxCents: 20_000,
        totalCents: 145_000,
      });
      expect(formatMoney(vesSummary.totalCents, VES_CONFIG, 'en')).toBe(
        'Bs. 1,450.00',
      );
      expect(formatMoney(vesSummary.totalCents, VES_CONFIG, 'es')).toBe(
        'Bs. 1.450,00',
      );
    });

    it('applies exact symmetric half-up rounding and handles 0 and negative subtotals', () => {
      // 10 cents * 5% = 0.5 cents -> rounds half-up to 1 cent
      expect(calculateTaxCents(10, 500)).toBe(1);
      expect(calculateTaxCents(-10, 500)).toBe(-1);

      // 9 cents * 5% = 0.45 cents -> rounds down to 0 cents
      expect(calculateTaxCents(9, 500)).toBe(0);
      expect(calculateTaxCents(-9, 500)).toBe(0);

      // 333 cents * 21% = 69.93 cents -> rounds to 70 cents
      expect(calculateTaxCents(333, 2100)).toBe(70);
      expect(calculateTaxCents(-333, 2100)).toBe(-70);

      expect(calculateTaxSummaryCents(0, 2100)).toEqual({
        subtotalCents: 0,
        taxCents: 0,
        totalCents: 0,
      });
    });

    it('rejects non-integer subtotals and out-of-range or non-integer taxRateBps', () => {
      expect(() => calculateTaxCents(100.5, 500)).toThrow(RangeError);
      expect(() => calculateTaxCents(10_000, -1)).toThrow(RangeError);
      expect(() => calculateTaxCents(10_000, 10_001)).toThrow(RangeError);
      expect(() => calculateTaxCents(10_000, 5.5)).toThrow(RangeError);
      expect(() =>
        calculateTaxSummaryCents(Number.MAX_SAFE_INTEGER, 500),
      ).toThrow(RangeError);
    });
  });

  describe('percentStringToBps and bpsToPercentString', () => {
    it('parses decimal percentages with dot or comma into exact integer bps without float drift', () => {
      expect(percentStringToBps('0')).toBe(0);
      expect(percentStringToBps('0.00')).toBe(0);
      expect(percentStringToBps('5')).toBe(500);
      expect(percentStringToBps('5.00')).toBe(500);
      expect(percentStringToBps('21')).toBe(2100);
      expect(percentStringToBps('7.5')).toBe(750);
      expect(percentStringToBps('7,5')).toBe(750);
      expect(percentStringToBps('5.25')).toBe(525);
      expect(percentStringToBps('19,99')).toBe(1999);
      expect(percentStringToBps('  8.87 ')).toBe(887);
      expect(percentStringToBps('100')).toBe(10_000);
      expect(percentStringToBps('100.00')).toBe(10_000);
    });

    it('returns null for empty, negative, >100, >2 decimals, or invalid strings', () => {
      expect(percentStringToBps('')).toBeNull();
      expect(percentStringToBps('   ')).toBeNull();
      expect(percentStringToBps('-5')).toBeNull();
      expect(percentStringToBps('+5')).toBeNull();
      expect(percentStringToBps('100.01')).toBeNull();
      expect(percentStringToBps('150')).toBeNull();
      expect(percentStringToBps('99999')).toBeNull();
      expect(percentStringToBps('5.125')).toBeNull();
      expect(percentStringToBps('5.')).toBeNull();
      expect(percentStringToBps('.5')).toBeNull();
      expect(percentStringToBps('5%')).toBeNull();
      expect(percentStringToBps('abc')).toBeNull();
    });

    it('formats bps back to clean percentage strings and validates bounds', () => {
      expect(bpsToPercentString(0)).toBe('0');
      expect(bpsToPercentString(500)).toBe('5');
      expect(bpsToPercentString(505)).toBe('5.05');
      expect(bpsToPercentString(525)).toBe('5.25');
      expect(bpsToPercentString(750)).toBe('7.5');
      expect(bpsToPercentString(2100)).toBe('21');
      expect(bpsToPercentString(10_000)).toBe('100');

      expect(() => bpsToPercentString(-1)).toThrow(RangeError);
      expect(() => bpsToPercentString(10_001)).toThrow(RangeError);
      expect(() => bpsToPercentString(12.3)).toThrow(RangeError);
    });
  });

  describe('T-07 moneyStringToCents and centsToInputString (BigInt exact conversion)', () => {
    it('converts EUR/AED/USD/VES decimal strings to exact integer cents without floating-point drift', () => {
      // Classic IEEE-754 floating-point trap values (e.g. 0.29 * 100 === 28.999999999999996)
      expect(moneyStringToCents('0')).toBe(0);
      expect(moneyStringToCents('0.00')).toBe(0);
      expect(moneyStringToCents('0.01')).toBe(1);
      expect(moneyStringToCents('0.10')).toBe(10);
      expect(moneyStringToCents('0.29')).toBe(29);
      expect(moneyStringToCents('1.15')).toBe(115);
      expect(moneyStringToCents('19.99')).toBe(1_999);
      expect(moneyStringToCents('19,99')).toBe(1_999);
      expect(moneyStringToCents('50')).toBe(5_000);
      expect(moneyStringToCents('100.55')).toBe(10_055);
      expect(moneyStringToCents('150.5')).toBe(15_050);
      expect(moneyStringToCents('150.50')).toBe(15_050);
      expect(moneyStringToCents('150,50')).toBe(15_050);
      expect(moneyStringToCents('  0000150.50  ')).toBe(15_050);
      expect(moneyStringToCents('999999999.99')).toBe(MAX_MONEY_AMOUNT_CENTS);
      expect(moneyStringToCents('999999999,99')).toBe(MAX_MONEY_AMOUNT_CENTS);
      expect(moneyStringToCents('12.50', 1_250)).toBe(1_250);
    });

    it('rejects malformed, negative, incomplete, multi-separator, >2 decimal, or out-of-range strings', () => {
      expect(moneyStringToCents('')).toBeNull();
      expect(moneyStringToCents('   ')).toBeNull();
      expect(moneyStringToCents('.50')).toBeNull();
      expect(moneyStringToCents(',50')).toBeNull();
      expect(moneyStringToCents('50.')).toBeNull();
      expect(moneyStringToCents('50,')).toBeNull();
      expect(moneyStringToCents('-10.00')).toBeNull();
      expect(moneyStringToCents('+10.00')).toBeNull();
      expect(moneyStringToCents('1.005')).toBeNull();
      expect(moneyStringToCents('1,005')).toBeNull();
      expect(moneyStringToCents('1.234.56')).toBeNull();
      expect(moneyStringToCents('1,234.56')).toBeNull();
      expect(moneyStringToCents('1.234,56')).toBeNull();
      expect(moneyStringToCents('AED 100')).toBeNull();
      expect(moneyStringToCents('abc')).toBeNull();
      expect(moneyStringToCents('1000000000.00')).toBeNull();
      expect(moneyStringToCents('12.51', 1_250)).toBeNull();
    });

    it('throws RangeError when maxCents is invalid', () => {
      expect(() => moneyStringToCents('10.00', -1)).toThrow(RangeError);
      expect(() => moneyStringToCents('10.00', 10.5)).toThrow(RangeError);
      expect(() => moneyStringToCents('10.00', Number.NaN)).toThrow(RangeError);
      expect(() =>
        moneyStringToCents('10.00', Number.MAX_SAFE_INTEGER + 1),
      ).toThrow(RangeError);
    });

    it('formats non-negative integer cents back to exact input strings and rejects invalid numbers', () => {
      expect(centsToInputString(0)).toBe('0.00');
      expect(centsToInputString(-0)).toBe('0.00');
      expect(centsToInputString(1)).toBe('0.01');
      expect(centsToInputString(5)).toBe('0.05');
      expect(centsToInputString(29)).toBe('0.29');
      expect(centsToInputString(1_999)).toBe('19.99');
      expect(centsToInputString(15_000)).toBe('150.00');
      expect(centsToInputString(MAX_MONEY_AMOUNT_CENTS)).toBe('999999999.99');

      // Round-trip stability with formatMoney across currencies
      const parsed = moneyStringToCents('150.50');
      expect(parsed).toBe(15_050);
      expect(centsToInputString(parsed!)).toBe('150.50');
      expect(formatMoney(parsed!, AED_CONFIG, 'en')).toBe('AED 150.50');
      expect(formatMoney(parsed!, EUR_CONFIG, 'es')).toBe('€150,50');
      expect(formatMoney(parsed!, VES_CONFIG, 'es')).toBe('Bs. 150,50');

      expect(() => centsToInputString(-1)).toThrow(RangeError);
      expect(() => centsToInputString(12.5)).toThrow(RangeError);
      expect(() => centsToInputString(Number.NaN)).toThrow(RangeError);
      expect(() =>
        centsToInputString(Number.MAX_SAFE_INTEGER + 1),
      ).toThrow(RangeError);
    });
  });

  describe('CLINIC_SETTINGS_PRESETS and validateClinicSettings', () => {
    it('exposes immutable multi-country presets (UAE, Spain, USA, Venezuela USD, Venezuela VES) and Caracas timezone', () => {
      expect(Object.isFrozen(CLINIC_SETTINGS_PRESETS)).toBe(true);
      expect(CLINIC_SETTINGS_PRESETS.map((preset) => preset.id)).toEqual([
        'uae',
        'spain',
        'usa',
        'venezuela_usd',
        'venezuela_ves',
      ]);
      expect(COMMON_CLINIC_TIMEZONES).toContain('America/Caracas');

      const venezuelaUsd = CLINIC_SETTINGS_PRESETS.find(
        (preset) => preset.id === 'venezuela_usd',
      );
      expect(venezuelaUsd).toMatchObject({
        currencyCode: 'USD',
        currencySymbol: '$',
        taxRateBps: 0,
        taxLabel: 'IVA',
        timezone: 'America/Caracas',
        defaultLocale: 'es',
      });

      const venezuelaVes = CLINIC_SETTINGS_PRESETS.find(
        (preset) => preset.id === 'venezuela_ves',
      );
      expect(venezuelaVes).toMatchObject({
        currencyCode: 'VES',
        currencySymbol: 'Bs.',
        taxRateBps: 1600,
        taxLabel: 'IVA',
        timezone: 'America/Caracas',
        defaultLocale: 'es',
      });

      for (const preset of CLINIC_SETTINGS_PRESETS) {
        expect(Object.isFrozen(preset)).toBe(true);
        const validation = validateClinicSettings({
          name: 'Synthetic Dental Clinic',
          currencyCode: preset.currencyCode,
          currencySymbol: preset.currencySymbol,
          taxRateBps: preset.taxRateBps,
          taxLabel: preset.taxLabel,
          timezone: preset.timezone,
          defaultLocale: preset.defaultLocale,
        });
        expect(validation.valid).toBe(true);
      }
    });

    it('normalizes valid input (trimming strings and uppercasing currencyCode) and freezes result', () => {
      const result = validateClinicSettings({
        name: '  Al Noor Synthetic Clinic  ',
        currencyCode: ' aed ',
        currencySymbol: ' AED ',
        taxRateBps: 500,
        taxLabel: ' VAT ',
        timezone: ' Asia/Dubai ',
        defaultLocale: ' EN ',
      });

      expect(result.valid).toBe(true);
      expect(Object.isFrozen(result)).toBe(true);
      if (result.valid) {
        expect(Object.isFrozen(result.value)).toBe(true);
        expect(result.value).toEqual({
          name: 'Al Noor Synthetic Clinic',
          currencyCode: 'AED',
          currencySymbol: 'AED',
          taxRateBps: 500,
          taxLabel: 'VAT',
          timezone: 'Asia/Dubai',
          defaultLocale: 'en',
        });
      }
    });

    it('returns typed error codes for every invalid or out-of-bounds field', () => {
      const emptyResult = validateClinicSettings({
        name: '   ',
        currencyCode: '',
        currencySymbol: '  ',
        taxRateBps: null,
        taxLabel: '',
        timezone: '',
        defaultLocale: 'fr',
      });

      expect(emptyResult.valid).toBe(false);
      expect(emptyResult.value).toBeNull();
      expect(emptyResult.errors).toEqual({
        name: 'name_required',
        currencyCode: 'currency_code_required',
        currencySymbol: 'currency_symbol_required',
        taxRateBps: 'tax_rate_invalid',
        taxLabel: 'tax_label_required',
        timezone: 'timezone_required',
        defaultLocale: 'default_locale_invalid',
      });

      const boundsResult = validateClinicSettings({
        name: 'A'.repeat(121),
        currencyCode: 'EURO',
        currencySymbol: 'S'.repeat(11),
        taxRateBps: 15_000,
        taxLabel: 'L'.repeat(21),
        timezone: 'T'.repeat(65),
        defaultLocale: 'de',
      });

      expect(boundsResult.valid).toBe(false);
      expect(boundsResult.errors).toEqual({
        name: 'name_too_long',
        currencyCode: 'currency_code_invalid',
        currencySymbol: 'currency_symbol_too_long',
        taxRateBps: 'tax_rate_invalid',
        taxLabel: 'tax_label_too_long',
        timezone: 'timezone_too_long',
        defaultLocale: 'default_locale_invalid',
      });
    });

    it('compares ClinicSettingsInput values accurately via areClinicSettingsEqual', () => {
      const base = {
        name: 'Clinic A',
        currencyCode: 'AED',
        currencySymbol: 'AED',
        taxRateBps: 500,
        taxLabel: 'VAT',
        timezone: 'Asia/Dubai',
        defaultLocale: 'en' as const,
      };

      expect(areClinicSettingsEqual(base, { ...base })).toBe(true);
      expect(
        areClinicSettingsEqual(base, { ...base, taxRateBps: 2100 }),
      ).toBe(false);
    });
  });

  describe('T-09b Dual currency BigInt engine (USD <-> VES and EUR <-> USD)', () => {
    const USD_TO_VES_CONFIG: DualCurrencyConfig = Object.freeze({
      secondaryCurrencyCode: 'VES',
      secondaryCurrencySymbol: 'Bs.',
      exchangeRateMicros: 52_350_000,
      exchangeRateUpdatedAt: '2026-11-28T10:00:00Z',
    });

    it('parses valid exchange rate strings with dot or comma up to 6 decimals into exact micros', () => {
      expect(EXCHANGE_RATE_SCALE).toBe(1_000_000);
      expect(MIN_EXCHANGE_RATE_MICROS).toBe(1);
      expect(MAX_EXCHANGE_RATE_MICROS).toBe(999_999_999_999_999);

      expect(exchangeRateStringToMicros('52')).toBe(52_000_000);
      expect(exchangeRateStringToMicros('52.35')).toBe(52_350_000);
      expect(exchangeRateStringToMicros('52,3456')).toBe(52_345_600);
      expect(exchangeRateStringToMicros('0.92')).toBe(920_000);
      expect(exchangeRateStringToMicros('0.000001')).toBe(1);
      expect(exchangeRateStringToMicros('00036.50')).toBe(36_500_000);
      expect(exchangeRateStringToMicros('  1,085432  ')).toBe(1_085_432);
      expect(exchangeRateStringToMicros('999999999.999999')).toBe(
        MAX_EXCHANGE_RATE_MICROS,
      );
    });

    it('rejects blank, zero, negative, >6 decimals, incomplete, multi-separator, non-numeric, or out-of-range exchange rates', () => {
      expect(exchangeRateStringToMicros('')).toBeNull();
      expect(exchangeRateStringToMicros('   ')).toBeNull();
      expect(exchangeRateStringToMicros('0')).toBeNull();
      expect(exchangeRateStringToMicros('0.000000')).toBeNull();
      expect(exchangeRateStringToMicros('-52.35')).toBeNull();
      expect(exchangeRateStringToMicros('+52.35')).toBeNull();
      expect(exchangeRateStringToMicros('52.1234567')).toBeNull();
      expect(exchangeRateStringToMicros('.5')).toBeNull();
      expect(exchangeRateStringToMicros('5.')).toBeNull();
      expect(exchangeRateStringToMicros('1,234.56')).toBeNull();
      expect(exchangeRateStringToMicros('1.234,56')).toBeNull();
      expect(exchangeRateStringToMicros('abc')).toBeNull();
      expect(exchangeRateStringToMicros('1000000000')).toBeNull();
      expect(exchangeRateStringToMicros('1000000000.000000')).toBeNull();
    });

    it('formats micros back to canonical decimal strings with configurable minDecimals and validates bounds', () => {
      expect(microsToExchangeRateString(52_000_000)).toBe('52.00');
      expect(microsToExchangeRateString(52_000_000, 0)).toBe('52');
      expect(microsToExchangeRateString(52_345_600)).toBe('52.3456');
      expect(microsToExchangeRateString(1)).toBe('0.000001');
      expect(microsToExchangeRateString(920_000)).toBe('0.92');
      expect(microsToExchangeRateString(920_000, 4)).toBe('0.9200');
      expect(microsToExchangeRateString(MAX_EXCHANGE_RATE_MICROS)).toBe(
        '999999999.999999',
      );

      expect(() => microsToExchangeRateString(0)).toThrow(RangeError);
      expect(() => microsToExchangeRateString(-1)).toThrow(RangeError);
      expect(() =>
        microsToExchangeRateString(MAX_EXCHANGE_RATE_MICROS + 1),
      ).toThrow(RangeError);
      expect(() => microsToExchangeRateString(52_000_000, -1)).toThrow(
        RangeError,
      );
      expect(() => microsToExchangeRateString(52_000_000, 7)).toThrow(
        RangeError,
      );
    });

    it('formats exchange rate display cleanly in EN and ES locales', () => {
      expect(
        formatExchangeRateDisplay('USD', 'Bs.', 52_350_000, 'es'),
      ).toBe('1 USD = Bs. 52,35');
      expect(
        formatExchangeRateDisplay('USD', 'Bs.', 52_350_000, 'en'),
      ).toBe('1 USD = Bs. 52.35');
      expect(
        formatExchangeRateDisplay('usd', 'Bs.', 52_345_600, 'es'),
      ).toBe('1 USD = Bs. 52,3456');
      expect(
        formatExchangeRateDisplay('USD', 'Bs.', 1_250_500_000, 'es'),
      ).toBe('1 USD = Bs. 1.250,50');
      expect(
        formatExchangeRateDisplay('USD', 'Bs.', 1_250_500_000, 'en'),
      ).toBe('1 USD = Bs. 1,250.50');
      expect(
        formatExchangeRateDisplay('EUR', '$', 1_085_000, 'en'),
      ).toBe('1 EUR = $1.085');
    });

    it('converts primary <-> secondary cents using pure BigInt with exact symmetric half-up rounding (even & odd divisors)', () => {
      // $150.00 (15,000 cents) at 52.35 Bs./USD -> Bs. 7,852.50 (785,250 cents)
      expect(convertPrimaryToSecondaryCents(15_000, 52_350_000)).toBe(785_250);
      expect(convertSecondaryToPrimaryCents(785_250, 52_350_000)).toBe(15_000);

      // EUR -> USD at 1.085000: €100.00 -> $108.50
      expect(convertPrimaryToSecondaryCents(10_000, 1_085_000)).toBe(10_850);
      expect(convertSecondaryToPrimaryCents(10_850, 1_085_000)).toBe(10_000);

      // Exact half-up boundary in primary -> secondary (divisor 1_000_000 is even)
      // 1 cent * 1_500_000 / 1_000_000 = 1.5 -> rounds half-up to 2 (and -1 -> -2)
      expect(convertPrimaryToSecondaryCents(1, 1_500_000)).toBe(2);
      expect(convertPrimaryToSecondaryCents(-1, 1_500_000)).toBe(-2);
      // 1 cent * 1_499_999 / 1_000_000 = 1.499999 -> rounds down to 1
      expect(convertPrimaryToSecondaryCents(1, 1_499_999)).toBe(1);
      expect(convertPrimaryToSecondaryCents(-1, 1_499_999)).toBe(-1);

      // Exact half-up boundary in secondary -> primary with EVEN divisor (2_000_000)
      // 1 * 1_000_000 / 2_000_000 = 0.5 -> rounds half-up to 1 (and -1 -> -1)
      expect(convertSecondaryToPrimaryCents(1, 2_000_000)).toBe(1);
      expect(convertSecondaryToPrimaryCents(-1, 2_000_000)).toBe(-1);

      // Exact half-up boundary in secondary -> primary with ODD divisor (3)
      // 1 * 1_000_000 / 3 = 333,333.333... (rem 1; 1*2 < 3 -> 333,333)
      expect(convertSecondaryToPrimaryCents(1, 3)).toBe(333_333);
      // 2 * 1_000_000 / 3 = 666,666.666... (rem 2; 2*2 >= 3 -> 666,667)
      expect(convertSecondaryToPrimaryCents(2, 3)).toBe(666_667);
      expect(convertSecondaryToPrimaryCents(-2, 3)).toBe(-666_667);

      // Zero and large safe amounts (999,999,999.99 * 50.00 = 49,999,999,999.50 -> safe integer)
      expect(convertPrimaryToSecondaryCents(0, 52_350_000)).toBe(0);
      expect(convertPrimaryToSecondaryCents(-0, 52_350_000)).toBe(0);
      expect(convertSecondaryToPrimaryCents(0, 52_350_000)).toBe(0);
      expect(
        convertPrimaryToSecondaryCents(MAX_MONEY_AMOUNT_CENTS, 50_000_000),
      ).toBe(4_999_999_999_950);

      // Invalid inputs and overflow > Number.MAX_SAFE_INTEGER throw RangeError
      expect(() => convertPrimaryToSecondaryCents(12.5, 52_350_000)).toThrow(
        RangeError,
      );
      expect(() => convertPrimaryToSecondaryCents(100, 0)).toThrow(RangeError);
      expect(() => convertSecondaryToPrimaryCents(12.5, 52_350_000)).toThrow(
        RangeError,
      );
      expect(() => convertSecondaryToPrimaryCents(100, 0)).toThrow(RangeError);
      expect(() =>
        convertPrimaryToSecondaryCents(
          MAX_MONEY_AMOUNT_CENTS,
          MAX_EXCHANGE_RATE_MICROS,
        ),
      ).toThrow(RangeError);
      expect(() =>
        convertSecondaryToPrimaryCents(Number.MAX_SAFE_INTEGER, 1),
      ).toThrow(RangeError);
    });

    it('formats dual money cleanly, omits secondary for single-currency clinics, and degrades safely on overflow (B-02)', () => {
      const single = formatDualMoney(15_000, USD_CONFIG, null, 'es');
      expect(Object.isFrozen(single)).toBe(true);
      expect(single).toEqual({
        primaryFormatted: '$150,00',
        secondaryFormatted: null,
        secondaryCents: null,
      });

      const dualEs = formatDualMoney(
        15_000,
        USD_CONFIG,
        USD_TO_VES_CONFIG,
        'es',
      );
      expect(Object.isFrozen(dualEs)).toBe(true);
      expect(dualEs).toEqual({
        primaryFormatted: '$150,00',
        secondaryFormatted: 'Bs. 7.852,50',
        secondaryCents: 785_250,
      });

      const dualEn = formatDualMoney(
        15_000,
        USD_CONFIG,
        USD_TO_VES_CONFIG,
        'en',
      );
      expect(dualEn).toEqual({
        primaryFormatted: '$150.00',
        secondaryFormatted: 'Bs. 7,852.50',
        secondaryCents: 785_250,
      });

      // B-02 overflow resilience: valid primaryCents * valid extreme rate > MAX_SAFE_INTEGER
      // degrades safely instead of throwing and breaking UI rendering
      const extremeConfig: DualCurrencyConfig = Object.freeze({
        secondaryCurrencyCode: 'VES',
        secondaryCurrencySymbol: 'Bs.',
        exchangeRateMicros: MAX_EXCHANGE_RATE_MICROS,
        exchangeRateUpdatedAt: null,
      });
      const overflowDegraded = formatDualMoney(
        MAX_MONEY_AMOUNT_CENTS,
        USD_CONFIG,
        extremeConfig,
        'en',
      );
      expect(Object.isFrozen(overflowDegraded)).toBe(true);
      expect(overflowDegraded).toEqual({
        primaryFormatted: '$999,999,999.99',
        secondaryFormatted: null,
        secondaryCents: null,
      });
    });

    it('extracts DualCurrencyConfig via getClinicDualCurrencyConfig and validates dual currency inputs including primary conflict', () => {
      expect(getClinicDualCurrencyConfig({})).toBeNull();
      expect(
        getClinicDualCurrencyConfig({
          secondaryCurrencyCode: null,
          secondaryCurrencySymbol: null,
          exchangeRateMicros: null,
          exchangeRateUpdatedAt: null,
        }),
      ).toBeNull();
      expect(
        getClinicDualCurrencyConfig({
          secondaryCurrencyCode: 'VES',
          secondaryCurrencySymbol: 'Bs.',
          exchangeRateMicros: null,
        }),
      ).toBeNull();

      const extracted = getClinicDualCurrencyConfig({
        secondaryCurrencyCode: ' ves ',
        secondaryCurrencySymbol: ' Bs. ',
        exchangeRateMicros: 52_350_000,
        exchangeRateUpdatedAt: '2026-11-28T10:00:00Z',
      });
      expect(Object.isFrozen(extracted)).toBe(true);
      expect(extracted).toEqual(USD_TO_VES_CONFIG);

      // Validation: disabled mode always passes
      const disabledResult = validateDualCurrencyInput(
        {
          enabled: false,
          secondaryCurrencyCode: '',
          secondaryCurrencySymbol: '',
          exchangeRateMicros: null,
        },
        'USD',
      );
      expect(disabledResult.valid).toBe(true);
      expect(disabledResult.value).toEqual({ enabled: false });

      // Validation: enabled valid mode normalizes code & symbol
      const validResult = validateDualCurrencyInput(
        {
          enabled: true,
          secondaryCurrencyCode: ' ves ',
          secondaryCurrencySymbol: ' Bs. ',
          exchangeRateMicros: 52_350_000,
        },
        'USD',
      );
      expect(validResult.valid).toBe(true);
      expect(validResult.value).toEqual({
        enabled: true,
        secondaryCurrencyCode: 'VES',
        secondaryCurrencySymbol: 'Bs.',
        exchangeRateMicros: 52_350_000,
      });

      // Validation: rejects secondary currency matching primary currency
      const sameCurrencyResult = validateDualCurrencyInput(
        {
          enabled: true,
          secondaryCurrencyCode: 'usd',
          secondaryCurrencySymbol: '$',
          exchangeRateMicros: 1_000_000,
        },
        'USD',
      );
      expect(sameCurrencyResult.valid).toBe(false);
      expect(sameCurrencyResult.errors.secondaryCurrencyCode).toBe(
        'secondary_currency_same_as_primary',
      );

      // Validation: rejects empty/invalid fields
      const invalidResult = validateDualCurrencyInput(
        {
          enabled: true,
          secondaryCurrencyCode: 'BOLIVAR',
          secondaryCurrencySymbol: '   ',
          exchangeRateMicros: 0,
        },
        'USD',
      );
      expect(invalidResult.valid).toBe(false);
      expect(invalidResult.errors).toEqual({
        secondaryCurrencyCode: 'currency_code_invalid',
        secondaryCurrencySymbol: 'currency_symbol_required',
        exchangeRateMicros: 'exchange_rate_invalid',
      });
    });
  });
});
