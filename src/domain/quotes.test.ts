import { describe, expect, it } from 'vitest';
import {
  calculateQuoteLineTotalCents,
  calculateQuoteTotalsCents,
  canTransitionQuoteStatus,
  filterQuotes,
  getAllowedNextQuoteStatuses,
  getDefaultQuoteValidUntil,
  getQuoteDualCurrencyConfig,
  isQuoteStatus,
  MAX_QUOTE_SUBTOTAL_CENTS,
  parseQuoteQuantityString,
  QUOTE_MAX_ITEMS,
  validateQuoteFormInput,
  validateQuoteItemDraft,
  type QuoteRecord,
} from '@/domain/quotes';

function makeQuote(overrides: Partial<QuoteRecord> = {}): QuoteRecord {
  return Object.freeze({
    id: 'quote-1',
    clinicId: 'clinic-1',
    patientId: 'patient-1',
    dentistId: 'dentist-1',
    quoteNumber: 'Q-00001',
    status: 'draft',
    currencyCode: 'AED',
    currencySymbol: 'AED',
    taxRateBps: 500,
    taxLabel: 'VAT',
    secondaryCurrencyCode: null,
    secondaryCurrencySymbol: null,
    exchangeRateMicros: null,
    subtotalCents: 35000,
    taxCents: 1750,
    totalCents: 36750,
    validUntil: '2026-12-31',
    notes: null,
    createdAt: '2026-12-13T10:00:00Z',
    updatedAt: '2026-12-13T10:00:00Z',
    ...overrides,
  });
}

describe('quotes domain — exact BigInt multi-line math, lifecycle, frozen dual currency, and validation', () => {
  it('validates canonical quote statuses via isQuoteStatus', () => {
    expect(isQuoteStatus('draft')).toBe(true);
    expect(isQuoteStatus('sent')).toBe(true);
    expect(isQuoteStatus('accepted')).toBe(true);
    expect(isQuoteStatus('rejected')).toBe(true);
    expect(isQuoteStatus('expired')).toBe(true);
    expect(isQuoteStatus('cancelled')).toBe(false);
    expect(isQuoteStatus('')).toBe(false);
  });

  it('parses integer quantity strings strictly without floating point', () => {
    expect(parseQuoteQuantityString('1')).toBe(1);
    expect(parseQuoteQuantityString('0012')).toBe(12);
    expect(parseQuoteQuantityString('1000')).toBe(1000);
    expect(parseQuoteQuantityString('')).toBeNull();
    expect(parseQuoteQuantityString('1.5')).toBeNull();
    expect(parseQuoteQuantityString('-2')).toBeNull();
    expect(parseQuoteQuantityString('abc')).toBeNull();
  });

  it('computes exact multi-line totals with BigInt for 0%, 5%, 16%, and 21% including half-up rounding', () => {
    const items = [
      { quantity: 2, unitPriceCents: 1999 }, // 3998
      { quantity: 3, unitPriceCents: 3333 }, // 9999
      { quantity: 1, unitPriceCents: 15000 }, // 15000
    ] as const;
    // Subtotal = 28997 cents

    // 0% (US / VE USD)
    const tax0 = calculateQuoteTotalsCents(items, 0);
    expect(tax0).toEqual({
      lineTotalsCents: [3998, 9999, 15000],
      subtotalCents: 28997,
      taxCents: 0,
      totalCents: 28997,
    });
    expect(Object.isFrozen(tax0)).toBe(true);
    expect(Object.isFrozen(tax0.lineTotalsCents)).toBe(true);

    // 5% (UAE VAT): 28997 * 500 = 14_498_500 -> +5000 = 14_503_500 / 10000 = 1450 (half-up boundary!)
    const tax5 = calculateQuoteTotalsCents(items, 500);
    expect(tax5).toEqual({
      lineTotalsCents: [3998, 9999, 15000],
      subtotalCents: 28997,
      taxCents: 1450,
      totalCents: 30447,
    });

    // 16% (Venezuela IVA): 28997 * 1600 = 46_395_200 -> +5000 = 46_400_200 / 10000 = 4640
    const tax16 = calculateQuoteTotalsCents(items, 1600);
    expect(tax16).toEqual({
      lineTotalsCents: [3998, 9999, 15000],
      subtotalCents: 28997,
      taxCents: 4640,
      totalCents: 33637,
    });

    // 21% (Spain IVA): 28997 * 2100 = 60_893_700 -> +5000 = 60_898_700 / 10000 = 6089
    const tax21 = calculateQuoteTotalsCents(items, 2100);
    expect(tax21).toEqual({
      lineTotalsCents: [3998, 9999, 15000],
      subtotalCents: 28997,
      taxCents: 6089,
      totalCents: 35086,
    });

    // Exact half-up boundary: 10 cents * 500 bps = 5000 -> rounds up to 1 cent
    expect(
      calculateQuoteTotalsCents([{ quantity: 1, unitPriceCents: 10 }], 500),
    ).toEqual({
      lineTotalsCents: [10],
      subtotalCents: 10,
      taxCents: 1,
      totalCents: 11,
    });

    // Empty items list returns 0 totals cleanly
    expect(calculateQuoteTotalsCents([], 2100)).toEqual({
      lineTotalsCents: [],
      subtotalCents: 0,
      taxCents: 0,
      totalCents: 0,
    });

    // High-value line item without float drift
    expect(calculateQuoteLineTotalCents(1000, 99_999_999_999)).toBe(
      99_999_999_999_000,
    );
    expect(
      calculateQuoteTotalsCents(
        [{ quantity: 1000, unitPriceCents: 99_999_999_999 }],
        500,
      ).subtotalCents,
    ).toBeLessThanOrEqual(MAX_QUOTE_SUBTOTAL_CENTS);
  });

  it('throws RangeError on invalid line quantities, negative prices, or subtotal overflow', () => {
    expect(() => calculateQuoteLineTotalCents(0, 1000)).toThrow(RangeError);
    expect(() => calculateQuoteLineTotalCents(1001, 1000)).toThrow(RangeError);
    expect(() => calculateQuoteLineTotalCents(1, -1)).toThrow(RangeError);
    expect(() =>
      calculateQuoteTotalsCents(
        [
          { quantity: 1000, unitPriceCents: 99_999_999_999 },
          { quantity: 1, unitPriceCents: 1000 },
        ],
        0,
      ),
    ).toThrow(RangeError);
  });

  it('enforces controlled status lifecycle transitions and terminal freezing', () => {
    expect(getAllowedNextQuoteStatuses('draft', 0)).toEqual([
      'rejected',
      'expired',
    ]);
    expect(getAllowedNextQuoteStatuses('draft', 2)).toEqual([
      'sent',
      'accepted',
      'rejected',
      'expired',
    ]);
    expect(getAllowedNextQuoteStatuses('sent', 2)).toEqual([
      'accepted',
      'rejected',
      'expired',
    ]);
    expect(getAllowedNextQuoteStatuses('accepted', 2)).toEqual([]);
    expect(getAllowedNextQuoteStatuses('rejected', 2)).toEqual([]);
    expect(getAllowedNextQuoteStatuses('expired', 2)).toEqual([]);

    expect(canTransitionQuoteStatus('draft', 'sent', 0)).toBe(false);
    expect(canTransitionQuoteStatus('draft', 'accepted', 0)).toBe(false);
    expect(canTransitionQuoteStatus('draft', 'sent', 1)).toBe(true);
    expect(canTransitionQuoteStatus('sent', 'draft', 1)).toBe(false);
    expect(canTransitionQuoteStatus('sent', 'accepted', 1)).toBe(true);
    expect(canTransitionQuoteStatus('accepted', 'rejected', 1)).toBe(false);
  });

  it('extracts frozen dual-currency configuration exclusively from the quote snapshot', () => {
    const singleCurrencyQuote = makeQuote();
    expect(getQuoteDualCurrencyConfig(singleCurrencyQuote)).toBeNull();

    const dualQuote = makeQuote({
      currencyCode: 'USD',
      currencySymbol: '$',
      taxRateBps: 0,
      secondaryCurrencyCode: 'VES',
      secondaryCurrencySymbol: 'Bs.',
      exchangeRateMicros: 52_345_600,
    });
    const dualConfig = getQuoteDualCurrencyConfig(dualQuote);
    expect(dualConfig).toEqual({
      secondaryCurrencyCode: 'VES',
      secondaryCurrencySymbol: 'Bs.',
      exchangeRateMicros: 52_345_600,
      exchangeRateUpdatedAt: null,
    });
    expect(Object.isFrozen(dualConfig)).toBe(true);

    // Rejects inconsistent or same-currency snapshot defensively
    expect(
      getQuoteDualCurrencyConfig(
        makeQuote({
          currencyCode: 'USD',
          secondaryCurrencyCode: 'USD',
          secondaryCurrencySymbol: '$',
          exchangeRateMicros: 1_000_000,
        }),
      ),
    ).toBeNull();
  });

  it('validates line items and complete quote forms aligned with SQL CHECK constraints', () => {
    const badItem = validateQuoteItemDraft({
      treatmentId: null,
      treatmentCode: 'X'.repeat(33),
      description: '   ',
      quantity: 0,
      unitPriceCents: -5,
    });
    expect(badItem.valid).toBe(false);
    expect(badItem.errors).toEqual({
      description: 'description_required',
      treatmentCode: 'code_too_long',
      quantity: 'quantity_invalid',
      unitPriceCents: 'price_invalid',
    });

    const validForm = validateQuoteFormInput({
      patientId: ' patient-1 ',
      dentistId: ' dentist-1 ',
      validUntil: '2027-01-15',
      notes: '  Valid for 30 days.  ',
      items: [
        {
          treatmentId: 'treat-1',
          treatmentCode: 'CLEAN-01',
          description: ' Ultrasonic cleaning ',
          quantity: 1,
          unitPriceCents: 25000,
        },
      ],
    });
    expect(validForm.valid).toBe(true);
    if (validForm.valid) {
      expect(validForm.value).toEqual({
        patientId: 'patient-1',
        dentistId: 'dentist-1',
        validUntil: '2027-01-15',
        notes: 'Valid for 30 days.',
        items: [
          {
            treatmentId: 'treat-1',
            treatmentCode: 'CLEAN-01',
            description: 'Ultrasonic cleaning',
            quantity: 1,
            unitPriceCents: 25000,
          },
        ],
      });
    }

    const emptyItemsForm = validateQuoteFormInput({
      patientId: '',
      dentistId: '',
      validUntil: '2026-02-30',
      notes: 'a'.repeat(2001),
      items: [],
    });
    expect(emptyItemsForm.valid).toBe(false);
    expect(emptyItemsForm.errors.patientId).toBe('patient_required');
    expect(emptyItemsForm.errors.dentistId).toBe('dentist_required');
    expect(emptyItemsForm.errors.validUntil).toBe('valid_until_invalid');
    expect(emptyItemsForm.errors.notes).toBe('notes_too_long');
    expect(emptyItemsForm.errors.itemsList).toBe('items_required');

    const tooManyItems = Array.from({ length: QUOTE_MAX_ITEMS + 1 }, () => ({
      treatmentId: null,
      treatmentCode: '',
      description: 'Item',
      quantity: 1,
      unitPriceCents: 100,
    }));
    const overflowCountResult = validateQuoteFormInput({
      patientId: 'p1',
      dentistId: 'd1',
      validUntil: '',
      notes: '',
      items: tooManyItems,
    });
    expect(overflowCountResult.valid).toBe(false);
    expect(overflowCountResult.errors.itemsList).toBe('too_many_items');
  });

  it('filters quotes accent-insensitively by quoteNumber or patient name and by status', () => {
    const q1 = makeQuote({
      id: 'q1',
      patientId: 'p1',
      quoteNumber: 'Q-00001',
      status: 'draft',
    });
    const q2 = makeQuote({
      id: 'q2',
      patientId: 'p2',
      quoteNumber: 'Q-00002',
      status: 'accepted',
    });
    const names = new Map([
      ['p1', 'Sofía Martínez'],
      ['p2', 'Tariq Al Mansoor'],
    ]);

    expect(
      filterQuotes([q1, q2], {
        query: 'sofia',
        status: 'all',
        patientNamesById: names,
      }).map((q) => q.id),
    ).toEqual(['q1']);

    expect(
      filterQuotes([q1, q2], {
        query: 'q-00002',
        status: 'accepted',
        patientNamesById: names,
      }).map((q) => q.id),
    ).toEqual(['q2']);

    expect(
      filterQuotes([q1, q2], {
        query: '',
        status: 'sent',
        patientNamesById: names,
      }),
    ).toEqual([]);
  });

  it('computes default validity date 30 days ahead in ISO YYYY-MM-DD format', () => {
    const date = getDefaultQuoteValidUntil(
      new Date('2026-12-13T10:00:00Z'),
      30,
    );
    expect(date).toBe('2027-01-12');
  });
});
