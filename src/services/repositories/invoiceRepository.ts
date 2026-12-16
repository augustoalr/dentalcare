import {
  INVOICE_ITEM_MAX_QUANTITY,
  INVOICE_ITEM_MIN_QUANTITY,
  isInvoiceStatus,
  isPaymentMethod,
  MAX_INVOICE_SUBTOTAL_CENTS,
  MAX_INVOICE_TOTAL_CENTS,
  type InvoiceItemDraftInput,
  type InvoiceItemRecord,
  type InvoiceRecord,
  type InvoiceWithDetails,
  type PaymentMethod,
  type PaymentRecord,
} from '@/domain/invoices';
import {
  MAX_EXCHANGE_RATE_MICROS,
  MAX_MONEY_AMOUNT_CENTS,
  MAX_TAX_RATE_BPS,
  MIN_EXCHANGE_RATE_MICROS,
} from '@/domain/money';
import type {
  InvoiceItemInsert,
  InvoiceItemRow,
  InvoiceRow,
  PaymentRow,
} from '@/services/supabase/database.types';
import {
  getSupabaseClient,
  type DentalCareSupabaseClient,
} from '@/services/supabase/supabaseClient';

const SAFE_ERROR_CODE_PATTERN = /^[A-Z0-9_]{1,32}$/i;
const STRICT_UNSIGNED_INT_PATTERN = /^\d+$/;

export type InvoiceRepositoryErrorReason =
  | 'quote_already_invoiced'
  | 'payment_exceeds_balance'
  | 'permission_denied'
  | 'unknown';

export class InvoiceRepositoryError extends Error {
  readonly reason: InvoiceRepositoryErrorReason;
  readonly code?: string;

  constructor(
    reason: InvoiceRepositoryErrorReason,
    message: string,
    code?: string,
  ) {
    super(message);
    this.name = 'InvoiceRepositoryError';
    this.reason = reason;
    if (code) {
      this.code = code;
    }
  }
}

export interface CreateInvoiceInput {
  readonly patientId: string;
  readonly quoteId: string | null;
  readonly dueDate: string | null;
  readonly notes: string | null;
  readonly items: readonly InvoiceItemDraftInput[];
}

export interface RecordPaymentInput {
  readonly invoiceId: string;
  readonly amountCents: number;
  readonly method: PaymentMethod;
  readonly reference: string | null;
}

export interface GetInvoiceDetailsOptions {
  readonly includePayments?: boolean;
}

/**
 * Agnostic repository contract for clinic invoices, line items, and immutable payments.
 * Isolates Supabase access from UI and domain layers, delegates numbering, fiscal/dual-currency
 * snapshots, totals, payment balances, and audit logging exclusively to PostgreSQL triggers,
 * and never performs physical `.delete()` calls.
 */
export interface IInvoiceRepository {
  listInvoices(clinicId: string): Promise<readonly InvoiceRecord[]>;
  listInvoicesByPatient(
    clinicId: string,
    patientId: string,
  ): Promise<readonly InvoiceRecord[]>;
  getInvoiceByQuoteId(
    clinicId: string,
    quoteId: string,
  ): Promise<InvoiceRecord | null>;
  getInvoiceWithDetails(
    invoiceId: string,
    options?: GetInvoiceDetailsOptions,
  ): Promise<InvoiceWithDetails | null>;
  createAndIssueInvoice(
    clinicId: string,
    input: CreateInvoiceInput,
  ): Promise<InvoiceWithDetails>;
  recordPayment(
    clinicId: string,
    input: RecordPaymentInput,
  ): Promise<InvoiceWithDetails>;
  voidInvoice(
    invoiceId: string,
    voidReason: string | null,
  ): Promise<InvoiceRecord>;
}

function parseSafeBigIntField(
  raw: unknown,
  fieldName: string,
  minValue: number,
  maxValue: number,
): number {
  let parsed: number;
  if (typeof raw === 'string') {
    if (!STRICT_UNSIGNED_INT_PATTERN.test(raw)) {
      throw new Error(`Invalid invoice ${fieldName} format received`);
    }
    parsed = Number(raw);
  } else if (typeof raw === 'number') {
    parsed = raw;
  } else {
    throw new Error(`Invalid invoice ${fieldName} type received`);
  }

  if (!Number.isSafeInteger(parsed) || parsed < minValue || parsed > maxValue) {
    throw new Error(`Invoice ${fieldName} is outside safe bounds`);
  }

  return parsed === 0 ? 0 : parsed;
}

function parseNullableSafeBigIntField(
  raw: unknown,
  fieldName: string,
  minValue: number,
  maxValue: number,
): number | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  return parseSafeBigIntField(raw, fieldName, minValue, maxValue);
}

function mapInvoiceRow(row: InvoiceRow): InvoiceRecord {
  if (!isInvoiceStatus(row.status)) {
    throw new Error('Invalid invoice status received from database');
  }

  const taxRateBps = parseSafeBigIntField(
    row.tax_rate_bps,
    'tax_rate_bps',
    0,
    MAX_TAX_RATE_BPS,
  );
  const subtotalCents = parseSafeBigIntField(
    row.subtotal_cents,
    'subtotal_cents',
    0,
    MAX_INVOICE_SUBTOTAL_CENTS,
  );
  const taxCents = parseSafeBigIntField(
    row.tax_cents,
    'tax_cents',
    0,
    MAX_INVOICE_SUBTOTAL_CENTS,
  );
  const totalCents = parseSafeBigIntField(
    row.total_cents,
    'total_cents',
    0,
    MAX_INVOICE_TOTAL_CENTS,
  );
  const paidCents = parseSafeBigIntField(
    row.paid_cents,
    'paid_cents',
    0,
    MAX_INVOICE_TOTAL_CENTS,
  );
  const balanceCents = parseSafeBigIntField(
    row.balance_cents,
    'balance_cents',
    0,
    MAX_INVOICE_TOTAL_CENTS,
  );
  const exchangeRateMicros = parseNullableSafeBigIntField(
    row.exchange_rate_micros,
    'exchange_rate_micros',
    MIN_EXCHANGE_RATE_MICROS,
    MAX_EXCHANGE_RATE_MICROS,
  );

  return Object.freeze({
    id: row.id,
    clinicId: row.clinic_id,
    patientId: row.patient_id,
    quoteId: row.quote_id ?? null,
    invoiceNumber: row.invoice_number,
    status: row.status,
    currencyCode: row.currency_code,
    currencySymbol: row.currency_symbol,
    taxRateBps,
    taxLabel: row.tax_label,
    secondaryCurrencyCode: row.secondary_currency_code ?? null,
    secondaryCurrencySymbol: row.secondary_currency_symbol ?? null,
    exchangeRateMicros,
    subtotalCents,
    taxCents,
    totalCents,
    paidCents,
    balanceCents,
    issuedAt: row.issued_at ?? null,
    dueDate: row.due_date ?? null,
    notes: row.notes ?? null,
    voidedAt: row.voided_at ?? null,
    voidedBy: row.voided_by ?? null,
    voidReason: row.void_reason ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}

function mapInvoiceItemRow(row: InvoiceItemRow): InvoiceItemRecord {
  const quantity = parseSafeBigIntField(
    row.quantity,
    'quantity',
    INVOICE_ITEM_MIN_QUANTITY,
    INVOICE_ITEM_MAX_QUANTITY,
  );
  const unitPriceCents = parseSafeBigIntField(
    row.unit_price_cents,
    'unit_price_cents',
    0,
    MAX_MONEY_AMOUNT_CENTS,
  );
  const lineTotalCents = parseSafeBigIntField(
    row.line_total_cents,
    'line_total_cents',
    0,
    MAX_INVOICE_SUBTOTAL_CENTS,
  );

  return Object.freeze({
    id: row.id,
    clinicId: row.clinic_id,
    invoiceId: row.invoice_id,
    treatmentId: row.treatment_id ?? null,
    sortOrder: row.sort_order,
    treatmentCode: row.treatment_code ?? null,
    description: row.description,
    quantity,
    unitPriceCents,
    lineTotalCents,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}

function mapPaymentRow(row: PaymentRow): PaymentRecord {
  if (!isPaymentMethod(row.method)) {
    throw new Error('Invalid payment method received from database');
  }

  const amountCents = parseSafeBigIntField(
    row.amount_cents,
    'amount_cents',
    1,
    MAX_INVOICE_SUBTOTAL_CENTS,
  );

  return Object.freeze({
    id: row.id,
    clinicId: row.clinic_id,
    invoiceId: row.invoice_id,
    amountCents,
    method: row.method,
    paidAt: row.paid_at,
    reference: row.reference ?? null,
    recordedBy: row.recorded_by,
    createdAt: row.created_at,
  });
}

function sanitizeDbErrorCode(
  dbError: { readonly code?: string } | null | undefined,
): string {
  const rawCode =
    typeof dbError?.code === 'string' ? dbError.code.trim() : '';
  return SAFE_ERROR_CODE_PATTERN.test(rawCode) ? rawCode : '';
}

function createSafeInvoiceError(
  operationMessage: string,
  dbError: { readonly code?: string } | null | undefined,
  overrideReason?: InvoiceRepositoryErrorReason,
): InvoiceRepositoryError {
  const safeCode = sanitizeDbErrorCode(dbError);
  const reason: InvoiceRepositoryErrorReason =
    overrideReason ??
    (safeCode === '42501' ? 'permission_denied' : 'unknown');
  const message = safeCode
    ? `${operationMessage} (code: ${safeCode})`
    : operationMessage;

  return new InvoiceRepositoryError(reason, message, safeCode || undefined);
}

export class SupabaseInvoiceRepository implements IInvoiceRepository {
  private readonly client: DentalCareSupabaseClient;

  constructor(client: DentalCareSupabaseClient) {
    this.client = client;
  }

  async listInvoices(clinicId: string): Promise<readonly InvoiceRecord[]> {
    const normalizedClinicId = clinicId.trim();
    if (normalizedClinicId.length === 0) {
      throw new Error('Cannot list invoices without a valid clinicId');
    }

    const { data, error } = await this.client
      .from('invoices')
      .select('*')
      .eq('clinic_id', normalizedClinicId)
      .is('deleted_at', null)
      .order('created_at', { ascending: false });

    if (error) {
      throw createSafeInvoiceError('Failed to list clinic invoices', error);
    }

    return Object.freeze((data ?? []).map(mapInvoiceRow));
  }

  async listInvoicesByPatient(
    clinicId: string,
    patientId: string,
  ): Promise<readonly InvoiceRecord[]> {
    const normalizedClinicId = clinicId.trim();
    const normalizedPatientId = patientId.trim();
    if (normalizedClinicId.length === 0 || normalizedPatientId.length === 0) {
      throw new Error(
        'Cannot list patient invoices without valid clinicId and patientId',
      );
    }

    const { data, error } = await this.client
      .from('invoices')
      .select('*')
      .eq('clinic_id', normalizedClinicId)
      .eq('patient_id', normalizedPatientId)
      .is('deleted_at', null)
      .order('created_at', { ascending: false });

    if (error) {
      throw createSafeInvoiceError('Failed to list patient invoices', error);
    }

    return Object.freeze((data ?? []).map(mapInvoiceRow));
  }

  async getInvoiceByQuoteId(
    clinicId: string,
    quoteId: string,
  ): Promise<InvoiceRecord | null> {
    const normalizedClinicId = clinicId.trim();
    const normalizedQuoteId = quoteId.trim();
    if (normalizedClinicId.length === 0 || normalizedQuoteId.length === 0) {
      throw new Error(
        'Cannot look up invoice by quote without valid clinicId and quoteId',
      );
    }

    const { data, error } = await this.client
      .from('invoices')
      .select('*')
      .eq('clinic_id', normalizedClinicId)
      .eq('quote_id', normalizedQuoteId)
      .is('deleted_at', null)
      .neq('status', 'void')
      .maybeSingle();

    if (error) {
      throw createSafeInvoiceError(
        'Failed to look up invoice for quote',
        error,
      );
    }

    return data ? mapInvoiceRow(data) : null;
  }

  async getInvoiceWithDetails(
    invoiceId: string,
    options?: GetInvoiceDetailsOptions,
  ): Promise<InvoiceWithDetails | null> {
    const normalizedInvoiceId = invoiceId.trim();
    if (normalizedInvoiceId.length === 0) {
      throw new Error('Cannot fetch invoice without a valid invoiceId');
    }

    const includePayments = options?.includePayments !== false;

    const invoiceResponse = await this.client
      .from('invoices')
      .select('*')
      .eq('id', normalizedInvoiceId)
      .is('deleted_at', null)
      .maybeSingle();

    if (invoiceResponse.error) {
      throw createSafeInvoiceError(
        'Failed to fetch invoice details',
        invoiceResponse.error,
      );
    }

    if (!invoiceResponse.data) {
      return null;
    }

    const itemsResponse = await this.client
      .from('invoice_items')
      .select('*')
      .eq('invoice_id', normalizedInvoiceId)
      .is('deleted_at', null)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true });

    if (itemsResponse.error) {
      throw createSafeInvoiceError(
        'Failed to fetch invoice line items',
        itemsResponse.error,
      );
    }

    let payments: readonly PaymentRecord[] = Object.freeze([]);
    if (includePayments) {
      const paymentsResponse = await this.client
        .from('payments')
        .select('*')
        .eq('invoice_id', normalizedInvoiceId)
        .is('deleted_at', null)
        .order('paid_at', { ascending: false })
        .order('created_at', { ascending: false });

      if (paymentsResponse.error) {
        throw createSafeInvoiceError(
          'Failed to fetch invoice payments',
          paymentsResponse.error,
        );
      }

      payments = Object.freeze((paymentsResponse.data ?? []).map(mapPaymentRow));
    }

    return Object.freeze({
      invoice: mapInvoiceRow(invoiceResponse.data),
      items: Object.freeze((itemsResponse.data ?? []).map(mapInvoiceItemRow)),
      payments,
    });
  }

  async createAndIssueInvoice(
    clinicId: string,
    input: CreateInvoiceInput,
  ): Promise<InvoiceWithDetails> {
    const normalizedClinicId = clinicId.trim();
    if (normalizedClinicId.length === 0) {
      throw new Error('Cannot create invoice without a valid clinicId');
    }

    if (input.items.length === 0) {
      throw new Error('Cannot issue an invoice without at least one line item');
    }

    // 1. Insert draft header sending ONLY the 5 client-owned columns.
    //    PostgreSQL triggers authoritatively assign invoice_number, freeze currency/tax/dual-currency,
    //    and initialize all totals and balances to 0.
    const headerResponse = await this.client
      .from('invoices')
      .insert({
        clinic_id: normalizedClinicId,
        patient_id: input.patientId,
        quote_id: input.quoteId,
        due_date: input.dueDate,
        notes: input.notes,
      })
      .select('*')
      .single();

    if (headerResponse.error) {
      const safeCode = sanitizeDbErrorCode(headerResponse.error);
      if (safeCode === '23505') {
        throw createSafeInvoiceError(
          'Accepted quote has already been invoiced',
          headerResponse.error,
          'quote_already_invoiced',
        );
      }
      throw createSafeInvoiceError(
        'Failed to create draft invoice',
        headerResponse.error,
      );
    }

    if (!headerResponse.data) {
      throw new InvoiceRepositoryError(
        'unknown',
        'Failed to create draft invoice: empty response',
      );
    }

    const createdInvoiceId = headerResponse.data.id;

    const discardOrphanDraft = async (): Promise<void> => {
      try {
        await this.client
          .from('invoices')
          .update({ deleted_at: new Date().toISOString() })
          .eq('id', createdInvoiceId)
          .is('deleted_at', null);
      } catch {
        // Best-effort orphan cleanup; never mask the original error
      }
    };

    // 2. Insert line items (NEVER send line_total_cents; DB trigger computes and syncs totals)
    const itemPayloads: InvoiceItemInsert[] = input.items.map(
      (item, index) => ({
        clinic_id: normalizedClinicId,
        invoice_id: createdInvoiceId,
        treatment_id: item.treatmentId,
        sort_order: index,
        treatment_code: item.treatmentCode,
        description: item.description,
        quantity: item.quantity,
        unit_price_cents: item.unitPriceCents,
      }),
    );

    const itemsInsert = await this.client
      .from('invoice_items')
      .insert(itemPayloads);

    if (itemsInsert.error) {
      await discardOrphanDraft();
      throw createSafeInvoiceError(
        'Failed to insert invoice line items',
        itemsInsert.error,
      );
    }

    // 3. Issue the invoice sending ONLY { status: 'issued' }
    const issueResponse = await this.client
      .from('invoices')
      .update({ status: 'issued' })
      .eq('id', createdInvoiceId)
      .is('deleted_at', null)
      .select('*')
      .single();

    if (issueResponse.error || !issueResponse.data) {
      await discardOrphanDraft();
      throw createSafeInvoiceError(
        'Failed to issue invoice',
        issueResponse.error,
      );
    }

    const hydrated = await this.getInvoiceWithDetails(createdInvoiceId, {
      includePayments: true,
    });
    if (!hydrated) {
      throw new InvoiceRepositoryError(
        'unknown',
        'Failed to reload issued invoice',
      );
    }

    return hydrated;
  }

  async recordPayment(
    clinicId: string,
    input: RecordPaymentInput,
  ): Promise<InvoiceWithDetails> {
    const normalizedClinicId = clinicId.trim();
    const normalizedInvoiceId = input.invoiceId.trim();
    if (normalizedClinicId.length === 0 || normalizedInvoiceId.length === 0) {
      throw new Error(
        'Cannot record payment without valid clinicId and invoiceId',
      );
    }

    // Send ONLY the 5 business columns (NEVER recorded_by, paid_at, deleted_at)
    const insertResponse = await this.client.from('payments').insert({
      clinic_id: normalizedClinicId,
      invoice_id: normalizedInvoiceId,
      amount_cents: input.amountCents,
      method: input.method,
      reference: input.reference,
    });

    if (insertResponse.error) {
      const safeCode = sanitizeDbErrorCode(insertResponse.error);
      if (safeCode === '23514') {
        throw createSafeInvoiceError(
          'Payment exceeds remaining invoice balance',
          insertResponse.error,
          'payment_exceeds_balance',
        );
      }
      throw createSafeInvoiceError(
        'Failed to record payment',
        insertResponse.error,
      );
    }

    const hydrated = await this.getInvoiceWithDetails(normalizedInvoiceId, {
      includePayments: true,
    });
    if (!hydrated) {
      throw new InvoiceRepositoryError(
        'unknown',
        'Failed to reload invoice after recording payment',
      );
    }

    return hydrated;
  }

  async voidInvoice(
    invoiceId: string,
    voidReason: string | null,
  ): Promise<InvoiceRecord> {
    const normalizedInvoiceId = invoiceId.trim();
    if (normalizedInvoiceId.length === 0) {
      throw new Error('Cannot void invoice without a valid invoiceId');
    }

    // Send ONLY { status: 'void', void_reason } — server assigns voided_at & voided_by
    const { data, error } = await this.client
      .from('invoices')
      .update({
        status: 'void',
        void_reason: voidReason,
      })
      .eq('id', normalizedInvoiceId)
      .is('deleted_at', null)
      .select('*')
      .single();

    if (error || !data) {
      throw createSafeInvoiceError('Failed to void invoice', error);
    }

    return mapInvoiceRow(data);
  }
}

export function createDefaultInvoiceRepository(): IInvoiceRepository | null {
  const client = getSupabaseClient();
  if (!client) {
    return null;
  }
  return new SupabaseInvoiceRepository(client);
}
