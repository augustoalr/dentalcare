import type { UserRole } from '@/domain/auth';
import {
  calculateTaxSummaryCents,
  CURRENCY_SYMBOL_MAX_LENGTH,
  MAX_EXCHANGE_RATE_MICROS,
  MAX_MONEY_AMOUNT_CENTS,
  MIN_EXCHANGE_RATE_MICROS,
  type DualCurrencyConfig,
} from '@/domain/money';

export const INVOICE_STATUSES = Object.freeze([
  'draft',
  'issued',
  'partially_paid',
  'paid',
  'void',
] as const);

export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];
export type InvoiceStatusFilter =
  | 'all'
  | 'issued'
  | 'partially_paid'
  | 'paid'
  | 'void';

export const PAYMENT_METHODS = Object.freeze([
  'cash',
  'card',
  'bank_transfer',
  'mobile_payment',
  'other',
] as const);

export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const MAX_INVOICE_SUBTOTAL_CENTS = 99_999_999_999_999;
export const MAX_INVOICE_TOTAL_CENTS = MAX_INVOICE_SUBTOTAL_CENTS * 2;
export const INVOICE_MAX_ITEMS = 100;
export const INVOICE_ITEM_MIN_QUANTITY = 1;
export const INVOICE_ITEM_MAX_QUANTITY = 1000;
export const INVOICE_ITEM_DESCRIPTION_MAX_LENGTH = 200;
export const INVOICE_ITEM_CODE_MAX_LENGTH = 32;
export const INVOICE_NOTES_MAX_LENGTH = 2000;
export const INVOICE_VOID_REASON_MAX_LENGTH = 500;
export const PAYMENT_REFERENCE_MAX_LENGTH = 120;
export const INVOICE_MIN_DUE_DATE = '2000-01-01';
export const INVOICE_MAX_DUE_DATE = '2100-01-01';

const INVOICE_STATUS_SET: ReadonlySet<string> = new Set(INVOICE_STATUSES);
const PAYMENT_METHOD_SET: ReadonlySet<string> = new Set(PAYMENT_METHODS);
const CURRENCY_CODE_PATTERN = /^[A-Z]{3}$/;
const ISO_CALENDAR_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const QUANTITY_INTEGER_PATTERN = /^\d+$/;
const DIACRITICS_PATTERN = /[\u0300-\u036f]/g;
const MAX_INVOICE_SUBTOTAL_BIGINT = BigInt(MAX_INVOICE_SUBTOTAL_CENTS);
const MAX_INVOICE_TOTAL_BIGINT = BigInt(MAX_INVOICE_TOTAL_CENTS);
const MAX_SAFE_INTEGER_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

export interface InvoiceRecord {
  readonly id: string;
  readonly clinicId: string;
  readonly patientId: string;
  readonly quoteId: string | null;
  readonly invoiceNumber: string;
  readonly status: InvoiceStatus;
  readonly currencyCode: string;
  readonly currencySymbol: string;
  readonly taxRateBps: number;
  readonly taxLabel: string;
  readonly secondaryCurrencyCode: string | null;
  readonly secondaryCurrencySymbol: string | null;
  readonly exchangeRateMicros: number | null;
  readonly subtotalCents: number;
  readonly taxCents: number;
  readonly totalCents: number;
  readonly paidCents: number;
  readonly balanceCents: number;
  readonly issuedAt: string | null;
  readonly dueDate: string | null;
  readonly notes: string | null;
  readonly voidedAt: string | null;
  readonly voidedBy: string | null;
  readonly voidReason: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface InvoiceItemRecord {
  readonly id: string;
  readonly clinicId: string;
  readonly invoiceId: string;
  readonly treatmentId: string | null;
  readonly sortOrder: number;
  readonly treatmentCode: string | null;
  readonly description: string;
  readonly quantity: number;
  readonly unitPriceCents: number;
  readonly lineTotalCents: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface PaymentRecord {
  readonly id: string;
  readonly clinicId: string;
  readonly invoiceId: string;
  readonly amountCents: number;
  readonly method: PaymentMethod;
  readonly paidAt: string;
  readonly reference: string | null;
  readonly recordedBy: string;
  readonly createdAt: string;
}

export interface InvoiceWithDetails {
  readonly invoice: InvoiceRecord;
  readonly items: readonly InvoiceItemRecord[];
  readonly payments: readonly PaymentRecord[];
}

export interface InvoiceSummaryStats {
  readonly totalBilledCents: number;
  readonly totalCollectedCents: number;
  readonly totalOutstandingCents: number;
  readonly openCount: number;
}

export interface InvoiceItemDraftInput {
  readonly treatmentId: string | null;
  readonly treatmentCode: string | null;
  readonly description: string;
  readonly quantity: number;
  readonly unitPriceCents: number;
}

export interface RawInvoiceItemDraftInput {
  readonly treatmentId: string | null;
  readonly treatmentCode: string;
  readonly description: string;
  readonly quantity: number | null;
  readonly unitPriceCents: number | null;
}

export interface RawInvoiceFormInput {
  readonly patientId: string;
  readonly quoteId?: string | null;
  readonly dueDate: string;
  readonly notes: string;
  readonly items: readonly RawInvoiceItemDraftInput[];
}

export interface ValidatedInvoiceFormInput {
  readonly patientId: string;
  readonly quoteId: string | null;
  readonly dueDate: string | null;
  readonly notes: string | null;
  readonly items: readonly InvoiceItemDraftInput[];
}

export interface InvoiceTotalsBreakdown {
  readonly lineTotalsCents: readonly number[];
  readonly subtotalCents: number;
  readonly taxCents: number;
  readonly totalCents: number;
}

export interface PaymentBalanceSummary {
  readonly paidCents: number;
  readonly balanceCents: number;
  readonly derivedStatus: 'issued' | 'partially_paid' | 'paid';
}

export type InvoiceItemDescriptionErrorCode =
  | 'description_required'
  | 'description_too_long';
export type InvoiceItemCodeErrorCode = 'code_too_long';
export type InvoiceItemQuantityErrorCode = 'quantity_invalid';
export type InvoiceItemPriceErrorCode = 'price_invalid';

export interface InvoiceItemFieldErrors {
  readonly description: InvoiceItemDescriptionErrorCode | null;
  readonly treatmentCode: InvoiceItemCodeErrorCode | null;
  readonly quantity: InvoiceItemQuantityErrorCode | null;
  readonly unitPriceCents: InvoiceItemPriceErrorCode | null;
}

export type InvoiceItemValidationResult =
  | {
      readonly valid: true;
      readonly value: InvoiceItemDraftInput;
      readonly errors: InvoiceItemFieldErrors;
    }
  | {
      readonly valid: false;
      readonly value: null;
      readonly errors: InvoiceItemFieldErrors;
    };

export type InvoicePatientErrorCode = 'patient_required';
export type InvoiceDueDateErrorCode = 'due_date_invalid';
export type InvoiceNotesErrorCode = 'notes_too_long';
export type InvoiceItemsListErrorCode =
  | 'items_required'
  | 'too_many_items'
  | 'subtotal_overflow'
  | 'total_must_be_positive';

export interface InvoiceFormFieldErrors {
  readonly patientId: InvoicePatientErrorCode | null;
  readonly dueDate: InvoiceDueDateErrorCode | null;
  readonly notes: InvoiceNotesErrorCode | null;
  readonly itemsList: InvoiceItemsListErrorCode | null;
  readonly itemErrors: readonly InvoiceItemFieldErrors[];
}

export type InvoiceFormValidationResult =
  | {
      readonly valid: true;
      readonly value: ValidatedInvoiceFormInput;
      readonly errors: InvoiceFormFieldErrors;
    }
  | {
      readonly valid: false;
      readonly value: null;
      readonly errors: InvoiceFormFieldErrors;
    };

export interface RawPaymentInput {
  readonly amountCents: number | null;
  readonly method: string;
  readonly reference: string;
}

export interface ValidatedPaymentInput {
  readonly amountCents: number;
  readonly method: PaymentMethod;
  readonly reference: string | null;
}

export type PaymentAmountErrorCode =
  | 'amount_required'
  | 'amount_invalid'
  | 'amount_exceeds_balance';
export type PaymentMethodErrorCode = 'method_invalid';
export type PaymentReferenceErrorCode = 'reference_too_long';

export interface PaymentFieldErrors {
  readonly amountCents: PaymentAmountErrorCode | null;
  readonly method: PaymentMethodErrorCode | null;
  readonly reference: PaymentReferenceErrorCode | null;
}

export type PaymentValidationResult =
  | {
      readonly valid: true;
      readonly value: ValidatedPaymentInput;
      readonly errors: PaymentFieldErrors;
    }
  | {
      readonly valid: false;
      readonly value: null;
      readonly errors: PaymentFieldErrors;
    };

export type VoidReasonErrorCode = 'void_reason_too_long';

export type VoidReasonValidationResult =
  | {
      readonly valid: true;
      readonly value: string | null;
      readonly error: null;
    }
  | {
      readonly valid: false;
      readonly value: null;
      readonly error: VoidReasonErrorCode;
    };

export interface InvoiceFilterOptions {
  readonly query: string;
  readonly status: InvoiceStatusFilter;
  readonly patientNameById?: ReadonlyMap<string, string>;
}

function normalizeSearchToken(value: string): string {
  return value.normalize('NFD').replace(DIACRITICS_PATTERN, '').toLowerCase();
}

function isValidCalendarDateString(value: string): boolean {
  const match = ISO_CALENDAR_DATE_PATTERN.exec(value);
  if (!match) {
    return false;
  }

  const year = Number.parseInt(match[1] ?? '', 10);
  const month = Number.parseInt(match[2] ?? '', 10);
  const day = Number.parseInt(match[3] ?? '', 10);

  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }

  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return false;
  }

  return value >= INVOICE_MIN_DUE_DATE && value <= INVOICE_MAX_DUE_DATE;
}

export function isInvoiceStatus(value: string): value is InvoiceStatus {
  return INVOICE_STATUS_SET.has(value);
}

export function isPaymentMethod(value: string): value is PaymentMethod {
  return PAYMENT_METHOD_SET.has(value);
}

/**
 * Only clinic `admin` and `receptionist` roles can create, issue, void invoices,
 * or view and record payments. Dentists have read-only access to invoices.
 */
export function canManageBilling(role: UserRole | null | undefined): boolean {
  return role === 'admin' || role === 'receptionist';
}

export function canRecordPaymentOnInvoice(
  invoice: Pick<InvoiceRecord, 'status' | 'balanceCents'>,
): boolean {
  return (
    (invoice.status === 'issued' || invoice.status === 'partially_paid') &&
    Number.isSafeInteger(invoice.balanceCents) &&
    invoice.balanceCents > 0
  );
}

export function canVoidInvoice(
  invoice: Pick<InvoiceRecord, 'status'>,
): boolean {
  return (
    invoice.status === 'issued' ||
    invoice.status === 'partially_paid' ||
    invoice.status === 'paid'
  );
}

export function parseInvoiceQuantityString(rawQuantity: string): number | null {
  const trimmed = rawQuantity.trim();
  if (trimmed.length === 0 || !QUANTITY_INTEGER_PATTERN.test(trimmed)) {
    return null;
  }

  const significant = trimmed.replace(/^0+/, '') || '0';
  if (significant.length > 6) {
    return null;
  }

  const parsed = Number.parseInt(significant, 10);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

/**
 * Calculates an exact integer line total (`quantity * unitPriceCents`) using
 * `BigInt` with zero floating-point arithmetic.
 */
export function calculateInvoiceLineTotalCents(
  quantity: number,
  unitPriceCents: number,
): number {
  if (
    !Number.isSafeInteger(quantity) ||
    quantity < INVOICE_ITEM_MIN_QUANTITY ||
    quantity > INVOICE_ITEM_MAX_QUANTITY
  ) {
    throw new RangeError(
      `quantity must be a safe integer between ${INVOICE_ITEM_MIN_QUANTITY} and ${INVOICE_ITEM_MAX_QUANTITY}`,
    );
  }

  if (
    !Number.isSafeInteger(unitPriceCents) ||
    unitPriceCents < 0 ||
    unitPriceCents > MAX_MONEY_AMOUNT_CENTS
  ) {
    throw new RangeError(
      `unitPriceCents must be a safe integer between 0 and ${MAX_MONEY_AMOUNT_CENTS}`,
    );
  }

  const lineTotalBig = BigInt(quantity) * BigInt(unitPriceCents);
  if (
    lineTotalBig < 0n ||
    lineTotalBig > MAX_INVOICE_SUBTOTAL_BIGINT ||
    lineTotalBig > MAX_SAFE_INTEGER_BIGINT
  ) {
    throw new RangeError('Calculated lineTotalCents exceeds safe bounds');
  }

  const result = Number(lineTotalBig);
  return result === 0 ? 0 : result;
}

/**
 * Computes exact multi-line invoice totals (`lineTotalsCents`, `subtotalCents`,
 * `taxCents`, `totalCents`) in integer cents using `BigInt`, 100% aligned with
 * the PostgreSQL `sync_invoice_totals_from_items()` trigger for any `taxRateBps`.
 */
export function calculateInvoiceTotalsCents(
  items: readonly {
    readonly quantity: number;
    readonly unitPriceCents: number;
  }[],
  taxRateBps: number,
): InvoiceTotalsBreakdown {
  const lineTotals: number[] = [];
  let subtotalBig = 0n;

  for (const item of items) {
    const lineTotal = calculateInvoiceLineTotalCents(
      item.quantity,
      item.unitPriceCents,
    );
    lineTotals.push(lineTotal);
    subtotalBig += BigInt(lineTotal);

    if (
      subtotalBig > MAX_INVOICE_SUBTOTAL_BIGINT ||
      subtotalBig > MAX_SAFE_INTEGER_BIGINT
    ) {
      throw new RangeError('Calculated subtotalCents exceeds safe bounds');
    }
  }

  const subtotalCents = Number(subtotalBig);
  const taxSummary = calculateTaxSummaryCents(subtotalCents, taxRateBps);

  return Object.freeze({
    lineTotalsCents: Object.freeze(lineTotals),
    subtotalCents: taxSummary.subtotalCents,
    taxCents: taxSummary.taxCents,
    totalCents: taxSummary.totalCents,
  });
}

/**
 * Sums all recorded payments in `BigInt` and computes exact `paidCents`,
 * `balanceCents`, and derived status (`issued`, `partially_paid`, or `paid`).
 * Throws `RangeError` if `totalCents` is non-positive or payments exceed total.
 */
export function calculatePaymentBalanceCents(
  totalCents: number,
  payments: readonly { readonly amountCents: number }[],
): PaymentBalanceSummary {
  if (
    !Number.isSafeInteger(totalCents) ||
    totalCents < 1 ||
    totalCents > MAX_INVOICE_TOTAL_CENTS
  ) {
    throw new RangeError(
      `totalCents must be a safe positive integer up to ${MAX_INVOICE_TOTAL_CENTS}`,
    );
  }

  const totalBig = BigInt(totalCents);
  let paidBig = 0n;

  for (const payment of payments) {
    if (
      !Number.isSafeInteger(payment.amountCents) ||
      payment.amountCents < 1 ||
      payment.amountCents > MAX_INVOICE_SUBTOTAL_CENTS
    ) {
      throw new RangeError(
        `payment.amountCents must be a safe positive integer up to ${MAX_INVOICE_SUBTOTAL_CENTS}`,
      );
    }

    paidBig += BigInt(payment.amountCents);
    if (paidBig > totalBig) {
      throw new RangeError('Recorded payments exceed invoice total');
    }
  }

  const balanceBig = totalBig - paidBig;
  if (
    paidBig > MAX_INVOICE_TOTAL_BIGINT ||
    paidBig > MAX_SAFE_INTEGER_BIGINT ||
    balanceBig > MAX_SAFE_INTEGER_BIGINT
  ) {
    throw new RangeError('Payment balance calculation exceeds safe bounds');
  }

  const paidCents = Number(paidBig);
  const balanceCents = Number(balanceBig);
  const derivedStatus =
    paidBig === 0n ? 'issued' : balanceBig === 0n ? 'paid' : 'partially_paid';

  return Object.freeze({
    paidCents: paidCents === 0 ? 0 : paidCents,
    balanceCents: balanceCents === 0 ? 0 : balanceCents,
    derivedStatus,
  });
}

/**
 * Computes clinic-level billing KPIs (`totalBilledCents`, `totalCollectedCents`,
 * `totalOutstandingCents`, `openCount`) in exact `BigInt`, excluding `draft`
 * and `void` invoices so annulled or unissued documents never skew revenue.
 */
export function calculateInvoicesSummaryStats(
  invoices: readonly Pick<
    InvoiceRecord,
    'status' | 'totalCents' | 'paidCents' | 'balanceCents'
  >[],
): InvoiceSummaryStats {
  let billedBig = 0n;
  let collectedBig = 0n;
  let outstandingBig = 0n;
  let openCount = 0;

  for (const invoice of invoices) {
    if (invoice.status === 'draft' || invoice.status === 'void') {
      continue;
    }

    billedBig += BigInt(Math.max(0, Math.trunc(invoice.totalCents)));
    collectedBig += BigInt(Math.max(0, Math.trunc(invoice.paidCents)));
    outstandingBig += BigInt(Math.max(0, Math.trunc(invoice.balanceCents)));

    if (invoice.status === 'issued' || invoice.status === 'partially_paid') {
      openCount += 1;
    }
  }

  const toSafeNumber = (value: bigint): number => {
    if (value > MAX_SAFE_INTEGER_BIGINT) {
      return Number.MAX_SAFE_INTEGER;
    }
    const num = Number(value);
    return num === 0 ? 0 : num;
  };

  return Object.freeze({
    totalBilledCents: toSafeNumber(billedBig),
    totalCollectedCents: toSafeNumber(collectedBig),
    totalOutstandingCents: toSafeNumber(outstandingBig),
    openCount,
  });
}

/**
 * Extracts an immutable `DualCurrencyConfig` strictly from the **frozen snapshot**
 * stored on the invoice itself (never from live clinic settings).
 */
export function getInvoiceDualCurrencyConfig(
  invoice: Pick<
    InvoiceRecord,
    | 'currencyCode'
    | 'secondaryCurrencyCode'
    | 'secondaryCurrencySymbol'
    | 'exchangeRateMicros'
  >,
): DualCurrencyConfig | null {
  if (
    invoice.secondaryCurrencyCode === null ||
    invoice.secondaryCurrencySymbol === null ||
    invoice.exchangeRateMicros === null
  ) {
    return null;
  }

  const primaryCode = invoice.currencyCode.trim().toUpperCase();
  const secondaryCode = invoice.secondaryCurrencyCode.trim().toUpperCase();
  const secondarySymbol = invoice.secondaryCurrencySymbol.trim();

  if (
    !CURRENCY_CODE_PATTERN.test(secondaryCode) ||
    secondaryCode === primaryCode ||
    secondarySymbol.length === 0 ||
    secondarySymbol.length > CURRENCY_SYMBOL_MAX_LENGTH ||
    !Number.isSafeInteger(invoice.exchangeRateMicros) ||
    invoice.exchangeRateMicros < MIN_EXCHANGE_RATE_MICROS ||
    invoice.exchangeRateMicros > MAX_EXCHANGE_RATE_MICROS
  ) {
    return null;
  }

  return Object.freeze({
    secondaryCurrencyCode: secondaryCode,
    secondaryCurrencySymbol: secondarySymbol,
    exchangeRateMicros: invoice.exchangeRateMicros,
    exchangeRateUpdatedAt: null,
  });
}

export function validateInvoiceItemDraft(
  raw: RawInvoiceItemDraftInput,
): InvoiceItemValidationResult {
  const normalizedDescription = raw.description.trim();
  const normalizedCode = raw.treatmentCode.trim();
  const normalizedTreatmentId = raw.treatmentId?.trim() || null;

  let descriptionError: InvoiceItemDescriptionErrorCode | null = null;
  if (normalizedDescription.length === 0) {
    descriptionError = 'description_required';
  } else if (
    normalizedDescription.length > INVOICE_ITEM_DESCRIPTION_MAX_LENGTH
  ) {
    descriptionError = 'description_too_long';
  }

  const codeError: InvoiceItemCodeErrorCode | null =
    normalizedCode.length > INVOICE_ITEM_CODE_MAX_LENGTH
      ? 'code_too_long'
      : null;

  const quantityError: InvoiceItemQuantityErrorCode | null =
    raw.quantity === null ||
    !Number.isSafeInteger(raw.quantity) ||
    raw.quantity < INVOICE_ITEM_MIN_QUANTITY ||
    raw.quantity > INVOICE_ITEM_MAX_QUANTITY
      ? 'quantity_invalid'
      : null;

  const priceError: InvoiceItemPriceErrorCode | null =
    raw.unitPriceCents === null ||
    !Number.isSafeInteger(raw.unitPriceCents) ||
    raw.unitPriceCents < 0 ||
    raw.unitPriceCents > MAX_MONEY_AMOUNT_CENTS
      ? 'price_invalid'
      : null;

  const errors: InvoiceItemFieldErrors = Object.freeze({
    description: descriptionError,
    treatmentCode: codeError,
    quantity: quantityError,
    unitPriceCents: priceError,
  });

  if (
    descriptionError !== null ||
    codeError !== null ||
    quantityError !== null ||
    priceError !== null ||
    raw.quantity === null ||
    raw.unitPriceCents === null
  ) {
    return Object.freeze({ valid: false, value: null, errors });
  }

  return Object.freeze({
    valid: true,
    value: Object.freeze({
      treatmentId: normalizedTreatmentId,
      treatmentCode: normalizedCode.length > 0 ? normalizedCode : null,
      description: normalizedDescription,
      quantity: raw.quantity,
      unitPriceCents: raw.unitPriceCents,
    }),
    errors,
  });
}

export function validateInvoiceFormInput(
  raw: RawInvoiceFormInput,
  taxRateBps: number,
): InvoiceFormValidationResult {
  const normalizedPatientId = raw.patientId.trim();
  const normalizedQuoteId = raw.quoteId?.trim() || null;
  const normalizedDueDate = raw.dueDate.trim();
  const normalizedNotes = raw.notes.trim();

  const patientError: InvoicePatientErrorCode | null =
    normalizedPatientId.length === 0 ? 'patient_required' : null;

  const dueDateError: InvoiceDueDateErrorCode | null =
    normalizedDueDate.length > 0 && !isValidCalendarDateString(normalizedDueDate)
      ? 'due_date_invalid'
      : null;

  const notesError: InvoiceNotesErrorCode | null =
    normalizedNotes.length > INVOICE_NOTES_MAX_LENGTH ? 'notes_too_long' : null;

  const itemResults = raw.items.map((item) => validateInvoiceItemDraft(item));
  const itemErrors = Object.freeze(itemResults.map((result) => result.errors));

  let itemsListError: InvoiceItemsListErrorCode | null = null;
  if (raw.items.length === 0) {
    itemsListError = 'items_required';
  } else if (raw.items.length > INVOICE_MAX_ITEMS) {
    itemsListError = 'too_many_items';
  }

  const allItemsValid = itemResults.every((result) => result.valid);
  const validatedItems: InvoiceItemDraftInput[] = [];

  if (itemsListError === null && allItemsValid) {
    for (const result of itemResults) {
      if (result.valid) {
        validatedItems.push(result.value);
      }
    }

    try {
      const totals = calculateInvoiceTotalsCents(validatedItems, taxRateBps);
      if (totals.totalCents <= 0) {
        itemsListError = 'total_must_be_positive';
      }
    } catch {
      itemsListError = 'subtotal_overflow';
    }
  }

  const errors: InvoiceFormFieldErrors = Object.freeze({
    patientId: patientError,
    dueDate: dueDateError,
    notes: notesError,
    itemsList: itemsListError,
    itemErrors,
  });

  if (
    patientError !== null ||
    dueDateError !== null ||
    notesError !== null ||
    itemsListError !== null ||
    !allItemsValid
  ) {
    return Object.freeze({ valid: false, value: null, errors });
  }

  return Object.freeze({
    valid: true,
    value: Object.freeze({
      patientId: normalizedPatientId,
      quoteId: normalizedQuoteId,
      dueDate: normalizedDueDate.length > 0 ? normalizedDueDate : null,
      notes: normalizedNotes.length > 0 ? normalizedNotes : null,
      items: Object.freeze(validatedItems),
    }),
    errors,
  });
}

export function validatePaymentInput(
  raw: RawPaymentInput,
  remainingBalanceCents: number,
): PaymentValidationResult {
  const normalizedMethod = raw.method.trim();
  const normalizedReference = raw.reference.trim();

  let amountError: PaymentAmountErrorCode | null = null;
  if (raw.amountCents === null) {
    amountError = 'amount_required';
  } else if (
    !Number.isSafeInteger(raw.amountCents) ||
    raw.amountCents < 1 ||
    raw.amountCents > MAX_INVOICE_SUBTOTAL_CENTS
  ) {
    amountError = 'amount_invalid';
  } else if (
    !Number.isSafeInteger(remainingBalanceCents) ||
    remainingBalanceCents < 1 ||
    raw.amountCents > remainingBalanceCents
  ) {
    amountError = 'amount_exceeds_balance';
  }

  const methodError: PaymentMethodErrorCode | null = isPaymentMethod(
    normalizedMethod,
  )
    ? null
    : 'method_invalid';

  const referenceError: PaymentReferenceErrorCode | null =
    normalizedReference.length > PAYMENT_REFERENCE_MAX_LENGTH
      ? 'reference_too_long'
      : null;

  const errors: PaymentFieldErrors = Object.freeze({
    amountCents: amountError,
    method: methodError,
    reference: referenceError,
  });

  if (
    amountError !== null ||
    methodError !== null ||
    referenceError !== null ||
    raw.amountCents === null ||
    !isPaymentMethod(normalizedMethod)
  ) {
    return Object.freeze({ valid: false, value: null, errors });
  }

  return Object.freeze({
    valid: true,
    value: Object.freeze({
      amountCents: raw.amountCents,
      method: normalizedMethod,
      reference: normalizedReference.length > 0 ? normalizedReference : null,
    }),
    errors,
  });
}

export function validateVoidReason(raw: string): VoidReasonValidationResult {
  const trimmed = raw.trim();
  if (trimmed.length > INVOICE_VOID_REASON_MAX_LENGTH) {
    return Object.freeze({
      valid: false,
      value: null,
      error: 'void_reason_too_long',
    });
  }

  return Object.freeze({
    valid: true,
    value: trimmed.length > 0 ? trimmed : null,
    error: null,
  });
}

export function filterInvoices(
  invoices: readonly InvoiceRecord[],
  options: InvoiceFilterOptions,
): readonly InvoiceRecord[] {
  const normalizedQuery = normalizeSearchToken(options.query.trim());

  const filtered = invoices.filter((invoice) => {
    if (options.status !== 'all' && invoice.status !== options.status) {
      return false;
    }

    if (normalizedQuery.length === 0) {
      return true;
    }

    const invoiceNum = normalizeSearchToken(invoice.invoiceNumber);
    if (invoiceNum.includes(normalizedQuery)) {
      return true;
    }

    const patientName = options.patientNameById?.get(invoice.patientId);
    if (patientName) {
      return normalizeSearchToken(patientName).includes(normalizedQuery);
    }

    return false;
  });

  return Object.freeze(filtered);
}
