import {
  calculateTaxSummaryCents,
  CURRENCY_SYMBOL_MAX_LENGTH,
  MAX_EXCHANGE_RATE_MICROS,
  MAX_MONEY_AMOUNT_CENTS,
  MIN_EXCHANGE_RATE_MICROS,
  type DualCurrencyConfig,
} from '@/domain/money';

export const QUOTE_STATUSES = Object.freeze([
  'draft',
  'sent',
  'accepted',
  'rejected',
  'expired',
] as const);

export type QuoteStatus = (typeof QUOTE_STATUSES)[number];
export type QuoteStatusFilter = 'all' | QuoteStatus;

export const QUOTE_NOTES_MAX_LENGTH = 2000;
export const QUOTE_ITEM_DESCRIPTION_MAX_LENGTH = 200;
export const QUOTE_ITEM_CODE_MAX_LENGTH = 32;
export const QUOTE_ITEM_MIN_QUANTITY = 1;
export const QUOTE_ITEM_MAX_QUANTITY = 1000;
export const QUOTE_MAX_ITEMS = 100;
export const MAX_QUOTE_SUBTOTAL_CENTS = 99_999_999_999_999;
export const QUOTE_MIN_VALID_UNTIL = '2000-01-01';
export const QUOTE_MAX_VALID_UNTIL = '2100-01-01';
export const QUOTE_DEFAULT_VALIDITY_DAYS = 30;

const QUOTE_STATUS_SET: ReadonlySet<string> = new Set(QUOTE_STATUSES);
const CURRENCY_CODE_PATTERN = /^[A-Z]{3}$/;
const ISO_CALENDAR_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const QUANTITY_INTEGER_PATTERN = /^\d+$/;
const DIACRITICS_PATTERN = /[\u0300-\u036f]/g;
const MAX_QUOTE_SUBTOTAL_BIGINT = BigInt(MAX_QUOTE_SUBTOTAL_CENTS);
const MAX_SAFE_INTEGER_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

export interface QuoteItemRecord {
  readonly id: string;
  readonly clinicId: string;
  readonly quoteId: string;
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

export interface QuoteRecord {
  readonly id: string;
  readonly clinicId: string;
  readonly patientId: string;
  readonly dentistId: string;
  readonly quoteNumber: string;
  readonly status: QuoteStatus;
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
  readonly validUntil: string | null;
  readonly notes: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface ArchivedQuoteRecord extends QuoteRecord {
  readonly deletedAt: string;
}

export interface QuoteWithItems {
  readonly quote: QuoteRecord;
  readonly deletedAt: string | null;
  readonly items: readonly QuoteItemRecord[];
}

export interface QuoteItemDraftInput {
  readonly id?: string;
  readonly treatmentId: string | null;
  readonly treatmentCode: string | null;
  readonly description: string;
  readonly quantity: number;
  readonly unitPriceCents: number;
}

export interface RawQuoteItemDraftInput {
  readonly id?: string;
  readonly treatmentId: string | null;
  readonly treatmentCode: string;
  readonly description: string;
  readonly quantity: number | null;
  readonly unitPriceCents: number | null;
}

export interface RawQuoteFormInput {
  readonly patientId: string;
  readonly dentistId: string;
  readonly validUntil: string;
  readonly notes: string;
  readonly items: readonly RawQuoteItemDraftInput[];
}

export interface ValidatedQuoteFormInput {
  readonly patientId: string;
  readonly dentistId: string;
  readonly validUntil: string | null;
  readonly notes: string | null;
  readonly items: readonly QuoteItemDraftInput[];
}

export interface QuoteTotalsBreakdown {
  readonly lineTotalsCents: readonly number[];
  readonly subtotalCents: number;
  readonly taxCents: number;
  readonly totalCents: number;
}

export type QuoteItemDescriptionErrorCode =
  | 'description_required'
  | 'description_too_long';
export type QuoteItemCodeErrorCode = 'code_too_long';
export type QuoteItemQuantityErrorCode = 'quantity_invalid';
export type QuoteItemPriceErrorCode = 'price_invalid';

export interface QuoteItemFieldErrors {
  readonly description: QuoteItemDescriptionErrorCode | null;
  readonly treatmentCode: QuoteItemCodeErrorCode | null;
  readonly quantity: QuoteItemQuantityErrorCode | null;
  readonly unitPriceCents: QuoteItemPriceErrorCode | null;
}

export type QuoteItemValidationResult =
  | {
      readonly valid: true;
      readonly value: QuoteItemDraftInput;
      readonly errors: QuoteItemFieldErrors;
    }
  | {
      readonly valid: false;
      readonly value: null;
      readonly errors: QuoteItemFieldErrors;
    };

export type QuotePatientErrorCode = 'patient_required';
export type QuoteDentistErrorCode = 'dentist_required';
export type QuoteValidUntilErrorCode = 'valid_until_invalid';
export type QuoteNotesErrorCode = 'notes_too_long';
export type QuoteItemsListErrorCode =
  | 'items_required'
  | 'too_many_items'
  | 'subtotal_overflow';

export interface QuoteFormFieldErrors {
  readonly patientId: QuotePatientErrorCode | null;
  readonly dentistId: QuoteDentistErrorCode | null;
  readonly validUntil: QuoteValidUntilErrorCode | null;
  readonly notes: QuoteNotesErrorCode | null;
  readonly itemsList: QuoteItemsListErrorCode | null;
  readonly itemErrors: readonly QuoteItemFieldErrors[];
}

export type QuoteFormValidationResult =
  | {
      readonly valid: true;
      readonly value: ValidatedQuoteFormInput;
      readonly errors: QuoteFormFieldErrors;
    }
  | {
      readonly valid: false;
      readonly value: null;
      readonly errors: QuoteFormFieldErrors;
    };

export interface QuoteFilterOptions {
  readonly query: string;
  readonly status: QuoteStatusFilter;
  readonly patientNamesById?: ReadonlyMap<string, string>;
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

  return value >= QUOTE_MIN_VALID_UNTIL && value <= QUOTE_MAX_VALID_UNTIL;
}

/**
 * Pure runtime type guard verifying that `value` is one of the canonical
 * PostgreSQL `public.quotes.status` values.
 */
export function isQuoteStatus(value: string): value is QuoteStatus {
  return QUOTE_STATUS_SET.has(value);
}

/**
 * Parses a human integer quantity string (`"1"`, `"2"`, `"10"`) into a safe
 * integer, returning `null` for blank, decimal, negative, or non-numeric strings.
 */
export function parseQuoteQuantityString(rawQuantity: string): number | null {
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
export function calculateQuoteLineTotalCents(
  quantity: number,
  unitPriceCents: number,
): number {
  if (
    !Number.isSafeInteger(quantity) ||
    quantity < QUOTE_ITEM_MIN_QUANTITY ||
    quantity > QUOTE_ITEM_MAX_QUANTITY
  ) {
    throw new RangeError(
      `quantity must be a safe integer between ${QUOTE_ITEM_MIN_QUANTITY} and ${QUOTE_ITEM_MAX_QUANTITY}`,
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
    lineTotalBig > MAX_QUOTE_SUBTOTAL_BIGINT ||
    lineTotalBig > MAX_SAFE_INTEGER_BIGINT
  ) {
    throw new RangeError('Calculated lineTotalCents exceeds safe bounds');
  }

  const result = Number(lineTotalBig);
  return result === 0 ? 0 : result;
}

/**
 * Computes exact multi-line totals (`lineTotalsCents`, `subtotalCents`,
 * `taxCents`, `totalCents`) in integer cents using `BigInt`, 100% aligned with
 * the PostgreSQL `sync_quote_totals_from_items()` trigger for any `taxRateBps`.
 */
export function calculateQuoteTotalsCents(
  items: readonly {
    readonly quantity: number;
    readonly unitPriceCents: number;
  }[],
  taxRateBps: number,
): QuoteTotalsBreakdown {
  const lineTotals: number[] = [];
  let subtotalBig = 0n;

  for (const item of items) {
    const lineTotal = calculateQuoteLineTotalCents(
      item.quantity,
      item.unitPriceCents,
    );
    lineTotals.push(lineTotal);
    subtotalBig += BigInt(lineTotal);

    if (
      subtotalBig > MAX_QUOTE_SUBTOTAL_BIGINT ||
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
 * Returns the allowed next lifecycle statuses for a quote, enforcing that
 * `draft -> sent` and `draft -> accepted` require at least 1 active line item
 * and terminal statuses (`accepted`, `rejected`, `expired`) are frozen.
 */
export function getAllowedNextQuoteStatuses(
  status: QuoteStatus,
  itemCount: number,
): readonly QuoteStatus[] {
  const hasItems = Number.isSafeInteger(itemCount) && itemCount >= 1;

  if (status === 'draft') {
    return hasItems
      ? Object.freeze(['sent', 'accepted', 'rejected', 'expired'] as const)
      : Object.freeze(['rejected', 'expired'] as const);
  }

  if (status === 'sent') {
    return Object.freeze(['accepted', 'rejected', 'expired'] as const);
  }

  return Object.freeze([] as const);
}

/**
 * Checks whether transitioning a quote from `from` to `to` is permitted.
 */
export function canTransitionQuoteStatus(
  from: QuoteStatus,
  to: QuoteStatus,
  itemCount: number,
): boolean {
  return getAllowedNextQuoteStatuses(from, itemCount).includes(to);
}

/**
 * Extracts an immutable `DualCurrencyConfig` strictly from the **frozen snapshot**
 * stored on the quote itself (never from the clinic's live settings), ensuring
 * past quotes are never altered by later exchange rate updates.
 */
export function getQuoteDualCurrencyConfig(
  quote: Pick<
    QuoteRecord,
    | 'currencyCode'
    | 'secondaryCurrencyCode'
    | 'secondaryCurrencySymbol'
    | 'exchangeRateMicros'
  >,
): DualCurrencyConfig | null {
  if (
    quote.secondaryCurrencyCode === null ||
    quote.secondaryCurrencySymbol === null ||
    quote.exchangeRateMicros === null
  ) {
    return null;
  }

  const primaryCode = quote.currencyCode.trim().toUpperCase();
  const secondaryCode = quote.secondaryCurrencyCode.trim().toUpperCase();
  const secondarySymbol = quote.secondaryCurrencySymbol.trim();

  if (
    !CURRENCY_CODE_PATTERN.test(secondaryCode) ||
    secondaryCode === primaryCode ||
    secondarySymbol.length === 0 ||
    secondarySymbol.length > CURRENCY_SYMBOL_MAX_LENGTH ||
    !Number.isSafeInteger(quote.exchangeRateMicros) ||
    quote.exchangeRateMicros < MIN_EXCHANGE_RATE_MICROS ||
    quote.exchangeRateMicros > MAX_EXCHANGE_RATE_MICROS
  ) {
    return null;
  }

  return Object.freeze({
    secondaryCurrencyCode: secondaryCode,
    secondaryCurrencySymbol: secondarySymbol,
    exchangeRateMicros: quote.exchangeRateMicros,
    exchangeRateUpdatedAt: null,
  });
}

/**
 * Validates a single quote line item draft aligned 1:1 with `public.quote_items`
 * CHECK constraints.
 */
export function validateQuoteItemDraft(
  raw: RawQuoteItemDraftInput,
): QuoteItemValidationResult {
  const normalizedDescription = raw.description.trim();
  const normalizedCode = raw.treatmentCode.trim();
  const normalizedTreatmentId = raw.treatmentId?.trim() || null;

  let descriptionError: QuoteItemDescriptionErrorCode | null = null;
  if (normalizedDescription.length === 0) {
    descriptionError = 'description_required';
  } else if (normalizedDescription.length > QUOTE_ITEM_DESCRIPTION_MAX_LENGTH) {
    descriptionError = 'description_too_long';
  }

  const codeError: QuoteItemCodeErrorCode | null =
    normalizedCode.length > QUOTE_ITEM_CODE_MAX_LENGTH ? 'code_too_long' : null;

  const quantityError: QuoteItemQuantityErrorCode | null =
    raw.quantity === null ||
    !Number.isSafeInteger(raw.quantity) ||
    raw.quantity < QUOTE_ITEM_MIN_QUANTITY ||
    raw.quantity > QUOTE_ITEM_MAX_QUANTITY
      ? 'quantity_invalid'
      : null;

  const priceError: QuoteItemPriceErrorCode | null =
    raw.unitPriceCents === null ||
    !Number.isSafeInteger(raw.unitPriceCents) ||
    raw.unitPriceCents < 0 ||
    raw.unitPriceCents > MAX_MONEY_AMOUNT_CENTS
      ? 'price_invalid'
      : null;

  const errors: QuoteItemFieldErrors = Object.freeze({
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
    return Object.freeze({
      valid: false,
      value: null,
      errors,
    });
  }

  const value: QuoteItemDraftInput = Object.freeze({
    ...(raw.id ? { id: raw.id } : {}),
    treatmentId: normalizedTreatmentId,
    treatmentCode: normalizedCode.length > 0 ? normalizedCode : null,
    description: normalizedDescription,
    quantity: raw.quantity,
    unitPriceCents: raw.unitPriceCents === 0 ? 0 : raw.unitPriceCents,
  });

  return Object.freeze({
    valid: true,
    value,
    errors,
  });
}

/**
 * Validates the complete quote form (header + line items + exact subtotal bound)
 * aligned 1:1 with `public.quotes` and `public.quote_items` CHECK constraints.
 */
export function validateQuoteFormInput(
  raw: RawQuoteFormInput,
): QuoteFormValidationResult {
  const normalizedPatientId = raw.patientId.trim();
  const normalizedDentistId = raw.dentistId.trim();
  const normalizedValidUntil = raw.validUntil.trim();
  const normalizedNotes = raw.notes.trim();

  const patientError: QuotePatientErrorCode | null =
    normalizedPatientId.length === 0 ? 'patient_required' : null;

  const dentistError: QuoteDentistErrorCode | null =
    normalizedDentistId.length === 0 ? 'dentist_required' : null;

  const validUntilError: QuoteValidUntilErrorCode | null =
    normalizedValidUntil.length > 0 &&
    !isValidCalendarDateString(normalizedValidUntil)
      ? 'valid_until_invalid'
      : null;

  const notesError: QuoteNotesErrorCode | null =
    normalizedNotes.length > QUOTE_NOTES_MAX_LENGTH ? 'notes_too_long' : null;

  let itemsListError: QuoteItemsListErrorCode | null = null;
  if (raw.items.length === 0) {
    itemsListError = 'items_required';
  } else if (raw.items.length > QUOTE_MAX_ITEMS) {
    itemsListError = 'too_many_items';
  }

  const itemResults = raw.items.map(validateQuoteItemDraft);
  const itemErrors = Object.freeze(itemResults.map((result) => result.errors));
  const hasInvalidItem = itemResults.some((result) => !result.valid);

  const validItems: QuoteItemDraftInput[] = [];
  if (!hasInvalidItem) {
    let runningSubtotal = 0n;
    for (const result of itemResults) {
      if (result.valid) {
        validItems.push(result.value);
        runningSubtotal +=
          BigInt(result.value.quantity) * BigInt(result.value.unitPriceCents);
      }
    }

    if (
      itemsListError === null &&
      runningSubtotal > MAX_QUOTE_SUBTOTAL_BIGINT
    ) {
      itemsListError = 'subtotal_overflow';
    }
  }

  const errors: QuoteFormFieldErrors = Object.freeze({
    patientId: patientError,
    dentistId: dentistError,
    validUntil: validUntilError,
    notes: notesError,
    itemsList: itemsListError,
    itemErrors,
  });

  if (
    patientError !== null ||
    dentistError !== null ||
    validUntilError !== null ||
    notesError !== null ||
    itemsListError !== null ||
    hasInvalidItem
  ) {
    return Object.freeze({
      valid: false,
      value: null,
      errors,
    });
  }

  return Object.freeze({
    valid: true,
    value: Object.freeze({
      patientId: normalizedPatientId,
      dentistId: normalizedDentistId,
      validUntil: normalizedValidUntil.length > 0 ? normalizedValidUntil : null,
      notes: normalizedNotes.length > 0 ? normalizedNotes : null,
      items: Object.freeze(validItems),
    }),
    errors,
  });
}

/**
 * Pure, immutable, accent- and case-insensitive filter across `quoteNumber`
 * and resolved patient name, plus lifecycle status.
 */
export function filterQuotes<T extends QuoteRecord>(
  quotes: readonly T[],
  options: QuoteFilterOptions,
): readonly T[] {
  const trimmedQuery = options.query.trim();
  const normalizedQuery =
    trimmedQuery.length > 0 ? normalizeSearchToken(trimmedQuery) : '';

  const filtered = quotes.filter((quote) => {
    if (options.status !== 'all' && quote.status !== options.status) {
      return false;
    }

    if (normalizedQuery.length === 0) {
      return true;
    }

    if (normalizeSearchToken(quote.quoteNumber).includes(normalizedQuery)) {
      return true;
    }

    const patientName = options.patientNamesById?.get(quote.patientId) ?? '';
    return (
      patientName.length > 0 &&
      normalizeSearchToken(patientName).includes(normalizedQuery)
    );
  });

  return Object.freeze(filtered);
}

/**
 * Computes a default ISO calendar date (`YYYY-MM-DD`) `daysAhead` days from `now`
 * (default 30 days) for quote validity prefill.
 */
export function getDefaultQuoteValidUntil(
  now: Date = new Date(),
  daysAhead: number = QUOTE_DEFAULT_VALIDITY_DAYS,
): string {
  const target = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + daysAhead),
  );
  const year = String(target.getUTCFullYear()).padStart(4, '0');
  const month = String(target.getUTCMonth() + 1).padStart(2, '0');
  const day = String(target.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
