import { describe, expect, it } from 'vitest';
import {
  calculateInvoiceLineTotalCents,
  calculateInvoicesSummaryStats,
  calculateInvoiceTotalsCents,
  calculatePaymentBalanceCents,
  canManageBilling,
  canRecordPaymentOnInvoice,
  canVoidInvoice,
  filterInvoices,
  getInvoiceDualCurrencyConfig,
  INVOICE_MAX_ITEMS,
  INVOICE_NOTES_MAX_LENGTH,
  INVOICE_VOID_REASON_MAX_LENGTH,
  PAYMENT_REFERENCE_MAX_LENGTH,
  parseInvoiceQuantityString,
  validateInvoiceFormInput,
  validatePaymentInput,
  validateVoidReason,
  type InvoiceRecord,
} from '@/domain/invoices';

function makeInvoice(overrides: Partial<InvoiceRecord> = {}): InvoiceRecord {
  return Object.freeze({
    id: 'inv-1',
    clinicId: 'clinic-1',
    patientId: 'pat-1',
    quoteId: null,
    invoiceNumber: 'INV-00001',
    status: 'issued',
    currencyCode: 'AED',
    currencySymbol: 'AED',
    taxRateBps: 500,
    taxLabel: 'VAT',
    secondaryCurrencyCode: null,
    secondaryCurrencySymbol: null,
    exchangeRateMicros: null,
    subtotalCents: 10000,
    taxCents: 500,
    totalCents: 10500,
    paidCents: 0,
    balanceCents: 10500,
    issuedAt: '2026-12-14T10:00:00.000Z',
    dueDate: '2026-12-30',
    notes: null,
    voidedAt: null,
    voidedBy: null,
    voidReason: null,
    createdAt: '2026-12-14T10:00:00.000Z',
    updatedAt: '2026-12-14T10:00:00.000Z',
    ...overrides,
  });
}

describe('invoices domain (pure BigInt accounting & validation)', () => {
  it('computes exact line totals and multi-tax totals (0%, 5%, 16%, 21%) with half-up parity to SQL', () => {
    expect(calculateInvoiceLineTotalCents(3, 12500)).toBe(37500);
    expect(calculateInvoiceLineTotalCents(1, 0)).toBe(0);

    // 0% tax
    expect(
      calculateInvoiceTotalsCents([{ quantity: 2, unitPriceCents: 9999 }], 0),
    ).toEqual({
      lineTotalsCents: [19998],
      subtotalCents: 19998,
      taxCents: 0,
      totalCents: 19998,
    });

    // 5% VAT on 10 cents -> 0.5 cent rounds half-up to 1 cent
    expect(
      calculateInvoiceTotalsCents([{ quantity: 1, unitPriceCents: 10 }], 500),
    ).toEqual({
      lineTotalsCents: [10],
      subtotalCents: 10,
      taxCents: 1,
      totalCents: 11,
    });

    // 16% IVA on 3333 cents -> 533.28 -> 533
    expect(
      calculateInvoiceTotalsCents(
        [
          { quantity: 1, unitPriceCents: 2000 },
          { quantity: 1, unitPriceCents: 1333 },
        ],
        1600,
      ),
    ).toEqual({
      lineTotalsCents: [2000, 1333],
      subtotalCents: 3333,
      taxCents: 533,
      totalCents: 3866,
    });

    // 21% IVA on 10050 cents -> 2110.5 -> 2111
    expect(
      calculateInvoiceTotalsCents(
        [{ quantity: 1, unitPriceCents: 10050 }],
        2100,
      ),
    ).toEqual({
      lineTotalsCents: [10050],
      subtotalCents: 10050,
      taxCents: 2111,
      totalCents: 12161,
    });
  });

  it('tracks multi-payment balances in exact BigInt and rejects 1-cent overpayment', () => {
    expect(calculatePaymentBalanceCents(10500, [])).toEqual({
      paidCents: 0,
      balanceCents: 10500,
      derivedStatus: 'issued',
    });

    // Partial payment
    expect(
      calculatePaymentBalanceCents(10500, [{ amountCents: 4000 }]),
    ).toEqual({
      paidCents: 4000,
      balanceCents: 6500,
      derivedStatus: 'partially_paid',
    });

    // Second payment completing exact balance to 0
    expect(
      calculatePaymentBalanceCents(10500, [
        { amountCents: 4000 },
        { amountCents: 6500 },
      ]),
    ).toEqual({
      paidCents: 10500,
      balanceCents: 0,
      derivedStatus: 'paid',
    });

    // Overpayment by 1 cent throws RangeError
    expect(() =>
      calculatePaymentBalanceCents(10500, [
        { amountCents: 4000 },
        { amountCents: 6501 },
      ]),
    ).toThrow(RangeError);
  });

  it('computes clinic KPI summary stats excluding draft and void invoices', () => {
    const stats = calculateInvoicesSummaryStats([
      makeInvoice({
        id: '1',
        status: 'issued',
        totalCents: 10000,
        paidCents: 0,
        balanceCents: 10000,
      }),
      makeInvoice({
        id: '2',
        status: 'partially_paid',
        totalCents: 20000,
        paidCents: 7500,
        balanceCents: 12500,
      }),
      makeInvoice({
        id: '3',
        status: 'paid',
        totalCents: 15000,
        paidCents: 15000,
        balanceCents: 0,
      }),
      makeInvoice({
        id: '4',
        status: 'void',
        totalCents: 99000,
        paidCents: 50000,
        balanceCents: 49000,
      }),
      makeInvoice({
        id: '5',
        status: 'draft',
        totalCents: 5000,
        paidCents: 0,
        balanceCents: 5000,
      }),
    ]);

    expect(stats).toEqual({
      totalBilledCents: 45000,
      totalCollectedCents: 22500,
      totalOutstandingCents: 22500,
      openCount: 2,
    });
  });

  it('enforces role permissions and status action guards', () => {
    expect(canManageBilling('admin')).toBe(true);
    expect(canManageBilling('receptionist')).toBe(true);
    expect(canManageBilling('dentist')).toBe(false);
    expect(canManageBilling(null)).toBe(false);
    expect(canManageBilling(undefined)).toBe(false);

    expect(
      canRecordPaymentOnInvoice({ status: 'issued', balanceCents: 100 }),
    ).toBe(true);
    expect(
      canRecordPaymentOnInvoice({
        status: 'partially_paid',
        balanceCents: 50,
      }),
    ).toBe(true);
    expect(
      canRecordPaymentOnInvoice({ status: 'paid', balanceCents: 0 }),
    ).toBe(false);
    expect(
      canRecordPaymentOnInvoice({ status: 'void', balanceCents: 100 }),
    ).toBe(false);
    expect(
      canRecordPaymentOnInvoice({ status: 'draft', balanceCents: 100 }),
    ).toBe(false);

    expect(canVoidInvoice({ status: 'issued' })).toBe(true);
    expect(canVoidInvoice({ status: 'partially_paid' })).toBe(true);
    expect(canVoidInvoice({ status: 'paid' })).toBe(true);
    expect(canVoidInvoice({ status: 'void' })).toBe(false);
    expect(canVoidInvoice({ status: 'draft' })).toBe(false);
  });

  it('extracts frozen dual-currency snapshot strictly from the invoice record', () => {
    expect(getInvoiceDualCurrencyConfig(makeInvoice())).toBeNull();

    const dual = getInvoiceDualCurrencyConfig(
      makeInvoice({
        currencyCode: 'USD',
        secondaryCurrencyCode: 'VES',
        secondaryCurrencySymbol: 'Bs.',
        exchangeRateMicros: 52345600,
      }),
    );
    expect(dual).toEqual({
      secondaryCurrencyCode: 'VES',
      secondaryCurrencySymbol: 'Bs.',
      exchangeRateMicros: 52345600,
      exchangeRateUpdatedAt: null,
    });

    // Rejects mismatched primary === secondary
    expect(
      getInvoiceDualCurrencyConfig(
        makeInvoice({
          currencyCode: 'USD',
          secondaryCurrencyCode: 'USD',
          secondaryCurrencySymbol: '$',
          exchangeRateMicros: 1000000,
        }),
      ),
    ).toBeNull();
  });

  it('validates invoice form input including rejecting $0.00 totals and boundary limits', () => {
    // Rejects $0.00 total
    const zeroResult = validateInvoiceFormInput(
      {
        patientId: 'pat-1',
        dueDate: '2026-12-31',
        notes: '',
        items: [
          {
            treatmentId: null,
            treatmentCode: '',
            description: 'Free follow-up',
            quantity: 1,
            unitPriceCents: 0,
          },
        ],
      },
      500,
    );
    expect(zeroResult.valid).toBe(false);
    expect(zeroResult.errors.itemsList).toBe('total_must_be_positive');

    // Rejects missing patient, bad date, notes overflow, empty items
    const badResult = validateInvoiceFormInput(
      {
        patientId: '  ',
        dueDate: '2026-02-30',
        notes: 'x'.repeat(INVOICE_NOTES_MAX_LENGTH + 1),
        items: [],
      },
      500,
    );
    expect(badResult.valid).toBe(false);
    expect(badResult.errors.patientId).toBe('patient_required');
    expect(badResult.errors.dueDate).toBe('due_date_invalid');
    expect(badResult.errors.notes).toBe('notes_too_long');
    expect(badResult.errors.itemsList).toBe('items_required');

    // Rejects > INVOICE_MAX_ITEMS
    const tooManyItems = Array.from({ length: INVOICE_MAX_ITEMS + 1 }, () => ({
      treatmentId: null,
      treatmentCode: '',
      description: 'Line',
      quantity: 1,
      unitPriceCents: 100,
    }));
    const tooManyRes = validateInvoiceFormInput(
      { patientId: 'pat-1', dueDate: '', notes: '', items: tooManyItems },
      0,
    );
    expect(tooManyRes.valid).toBe(false);
    expect(tooManyRes.errors.itemsList).toBe('too_many_items');

    // Valid invoice form
    const okResult = validateInvoiceFormInput(
      {
        patientId: ' pat-1 ',
        quoteId: ' quote-9 ',
        dueDate: '2026-12-31',
        notes: '  Thank you  ',
        items: [
          {
            treatmentId: 'tr-1',
            treatmentCode: ' PRO-01 ',
            description: ' Dental Cleaning ',
            quantity: 2,
            unitPriceCents: 15000,
          },
        ],
      },
      500,
    );
    expect(okResult.valid).toBe(true);
    if (okResult.valid) {
      expect(okResult.value).toEqual({
        patientId: 'pat-1',
        quoteId: 'quote-9',
        dueDate: '2026-12-31',
        notes: 'Thank you',
        items: [
          {
            treatmentId: 'tr-1',
            treatmentCode: 'PRO-01',
            description: 'Dental Cleaning',
            quantity: 2,
            unitPriceCents: 15000,
          },
        ],
      });
    }
  });

  it('validates payment inputs, void reasons, quantities, and diacritic-insensitive search filtering', () => {
    // Payment exceeding balance by 1 cent
    const overpay = validatePaymentInput(
      { amountCents: 5001, method: 'card', reference: '' },
      5000,
    );
    expect(overpay.valid).toBe(false);
    expect(overpay.errors.amountCents).toBe('amount_exceeds_balance');

    // Invalid method and reference too long
    const badPay = validatePaymentInput(
      {
        amountCents: 0,
        method: 'crypto',
        reference: 'R'.repeat(PAYMENT_REFERENCE_MAX_LENGTH + 1),
      },
      5000,
    );
    expect(badPay.valid).toBe(false);
    expect(badPay.errors.amountCents).toBe('amount_invalid');
    expect(badPay.errors.method).toBe('method_invalid');
    expect(badPay.errors.reference).toBe('reference_too_long');

    // Valid exact payment
    const goodPay = validatePaymentInput(
      { amountCents: 5000, method: 'bank_transfer', reference: '  TX-99  ' },
      5000,
    );
    expect(goodPay.valid).toBe(true);
    if (goodPay.valid) {
      expect(goodPay.value).toEqual({
        amountCents: 5000,
        method: 'bank_transfer',
        reference: 'TX-99',
      });
    }

    // Void reason validation
    expect(validateVoidReason('   ')).toEqual({
      valid: true,
      value: null,
      error: null,
    });
    expect(validateVoidReason('  Duplicate entry  ')).toEqual({
      valid: true,
      value: 'Duplicate entry',
      error: null,
    });
    expect(
      validateVoidReason('a'.repeat(INVOICE_VOID_REASON_MAX_LENGTH + 1)),
    ).toEqual({
      valid: false,
      value: null,
      error: 'void_reason_too_long',
    });

    // Quantity parsing
    expect(parseInvoiceQuantityString('03')).toBe(3);
    expect(parseInvoiceQuantityString('1.5')).toBeNull();
    expect(parseInvoiceQuantityString('-2')).toBeNull();

    // Filter invoices (diacritic-insensitive patient name & invoice number)
    const invA = makeInvoice({
      id: 'a',
      patientId: 'p1',
      invoiceNumber: 'INV-00001',
      status: 'issued',
    });
    const invB = makeInvoice({
      id: 'b',
      patientId: 'p2',
      invoiceNumber: 'INV-00002',
      status: 'paid',
    });
    const patientMap = new Map([
      ['p1', 'Sofía Martínez'],
      ['p2', 'Tariq Hassan'],
    ]);

    expect(
      filterInvoices([invA, invB], {
        query: 'sofia',
        status: 'all',
        patientNameById: patientMap,
      }),
    ).toEqual([invA]);
    expect(
      filterInvoices([invA, invB], {
        query: 'inv-00002',
        status: 'paid',
        patientNameById: patientMap,
      }),
    ).toEqual([invB]);
  });
});
