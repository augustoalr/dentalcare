import type { ClinicProvider } from '@/domain/appointments';
import {
  MAX_EXCHANGE_RATE_MICROS,
  MAX_MONEY_AMOUNT_CENTS,
  MAX_TAX_RATE_BPS,
  MIN_EXCHANGE_RATE_MICROS,
} from '@/domain/money';
import {
  isQuoteStatus,
  MAX_QUOTE_SUBTOTAL_CENTS,
  QUOTE_ITEM_MAX_QUANTITY,
  QUOTE_ITEM_MIN_QUANTITY,
  type ArchivedQuoteRecord,
  type QuoteItemDraftInput,
  type QuoteItemRecord,
  type QuoteRecord,
  type QuoteStatus,
  type QuoteWithItems,
} from '@/domain/quotes';
import type {
  QuoteItemInsert,
  QuoteItemRow,
  QuoteRow,
} from '@/services/supabase/database.types';
import {
  getSupabaseClient,
  type DentalCareSupabaseClient,
} from '@/services/supabase/supabaseClient';

const SAFE_ERROR_CODE_PATTERN = /^[A-Z0-9_]{1,32}$/i;
const STRICT_UNSIGNED_INT_PATTERN = /^\d+$/;
const MAX_QUOTE_TOTAL_CENTS = MAX_QUOTE_SUBTOTAL_CENTS * 2;

export interface CreateQuoteInput {
  readonly patientId: string;
  readonly dentistId: string;
  readonly validUntil: string | null;
  readonly notes: string | null;
  readonly items: readonly QuoteItemDraftInput[];
}

export interface UpdateDraftQuoteInput {
  readonly dentistId: string;
  readonly validUntil: string | null;
  readonly notes: string | null;
  readonly items: readonly QuoteItemDraftInput[];
}

/**
 * Agnostic repository contract for clinic quotes and line items.
 * Isolates Supabase access from UI and domain layers, leaves currency/tax/dual-currency
 * snapshotting and totals calculation exclusively to PostgreSQL triggers, and enforces
 * logical archiving (`deleted_at`) without physical deletes.
 */
export interface IQuoteRepository {
  listClinicProviders(clinicId: string): Promise<readonly ClinicProvider[]>;
  listQuotes(clinicId: string): Promise<readonly QuoteRecord[]>;
  listArchivedQuotes(clinicId: string): Promise<readonly ArchivedQuoteRecord[]>;
  getQuoteWithItems(quoteId: string): Promise<QuoteWithItems | null>;
  listQuotesByPatient(
    clinicId: string,
    patientId: string,
  ): Promise<readonly QuoteRecord[]>;
  createDraftQuoteWithItems(
    clinicId: string,
    input: CreateQuoteInput,
  ): Promise<QuoteWithItems>;
  updateDraftQuote(
    quoteId: string,
    input: UpdateDraftQuoteInput,
  ): Promise<QuoteWithItems>;
  updateQuoteStatus(
    quoteId: string,
    status: QuoteStatus,
  ): Promise<QuoteRecord>;
  archiveQuote(quoteId: string): Promise<void>;
  restoreQuote(quoteId: string): Promise<void>;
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
      throw new Error(`Invalid quote ${fieldName} format received`);
    }
    parsed = Number(raw);
  } else if (typeof raw === 'number') {
    parsed = raw;
  } else {
    throw new Error(`Invalid quote ${fieldName} type received`);
  }

  if (!Number.isSafeInteger(parsed) || parsed < minValue || parsed > maxValue) {
    throw new Error(`Quote ${fieldName} is outside safe bounds`);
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

function mapQuoteRow(row: QuoteRow): QuoteRecord {
  if (!isQuoteStatus(row.status)) {
    throw new Error('Invalid quote status received from database');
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
    MAX_QUOTE_SUBTOTAL_CENTS,
  );
  const taxCents = parseSafeBigIntField(
    row.tax_cents,
    'tax_cents',
    0,
    MAX_QUOTE_SUBTOTAL_CENTS,
  );
  const totalCents = parseSafeBigIntField(
    row.total_cents,
    'total_cents',
    0,
    MAX_QUOTE_TOTAL_CENTS,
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
    dentistId: row.dentist_id,
    quoteNumber: row.quote_number,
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
    validUntil: row.valid_until ?? null,
    notes: row.notes ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}

function mapArchivedQuoteRow(
  row: QuoteRow & { readonly deleted_at: string },
): ArchivedQuoteRecord {
  return Object.freeze({
    ...mapQuoteRow(row),
    deletedAt: row.deleted_at,
  });
}

function mapQuoteItemRow(row: QuoteItemRow): QuoteItemRecord {
  const quantity = parseSafeBigIntField(
    row.quantity,
    'quantity',
    QUOTE_ITEM_MIN_QUANTITY,
    QUOTE_ITEM_MAX_QUANTITY,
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
    MAX_QUOTE_SUBTOTAL_CENTS,
  );

  return Object.freeze({
    id: row.id,
    clinicId: row.clinic_id,
    quoteId: row.quote_id,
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

/**
 * Builds a PII-safe Error carrying only sanitized SQL error codes (e.g. `23514`,
 * `42501`) without exposing raw PostgreSQL messages, patient names, or notes.
 */
function createSafeQuoteRepositoryError(
  operationMessage: string,
  dbError: { readonly code?: string } | null | undefined,
): Error {
  const rawCode =
    typeof dbError?.code === 'string' ? dbError.code.trim() : '';
  const safeCode = SAFE_ERROR_CODE_PATTERN.test(rawCode) ? rawCode : '';
  const message = safeCode
    ? `${operationMessage} (code: ${safeCode})`
    : operationMessage;

  return safeCode
    ? Object.assign(new Error(message), { code: safeCode })
    : new Error(message);
}

export class SupabaseQuoteRepository implements IQuoteRepository {
  private readonly client: DentalCareSupabaseClient;

  constructor(client: DentalCareSupabaseClient) {
    this.client = client;
  }

  async listClinicProviders(
    clinicId: string,
  ): Promise<readonly ClinicProvider[]> {
    const normalizedClinicId = clinicId.trim();
    if (normalizedClinicId.length === 0) {
      throw new Error('Cannot list clinic providers without a valid clinicId');
    }

    const { data, error } = await this.client
      .from('profiles')
      .select('id, full_name, role')
      .eq('clinic_id', normalizedClinicId)
      .in('role', ['dentist', 'admin'])
      .eq('is_active', true)
      .is('deleted_at', null)
      .order('full_name', { ascending: true });

    if (error) {
      throw createSafeQuoteRepositoryError(
        'Failed to list clinic providers',
        error,
      );
    }

    const providers: ClinicProvider[] = [];
    for (const row of data ?? []) {
      if (row.role === 'admin' || row.role === 'dentist') {
        providers.push(
          Object.freeze({
            id: row.id,
            fullName: row.full_name,
            role: row.role,
          }),
        );
      }
    }

    return Object.freeze(providers);
  }

  async listQuotes(clinicId: string): Promise<readonly QuoteRecord[]> {
    const normalizedClinicId = clinicId.trim();
    if (normalizedClinicId.length === 0) {
      throw new Error('Cannot list quotes without a valid clinicId');
    }

    const { data, error } = await this.client
      .from('quotes')
      .select('*')
      .eq('clinic_id', normalizedClinicId)
      .is('deleted_at', null)
      .order('created_at', { ascending: false });

    if (error) {
      throw createSafeQuoteRepositoryError('Failed to list clinic quotes', error);
    }

    return Object.freeze((data ?? []).map(mapQuoteRow));
  }

  async listArchivedQuotes(
    clinicId: string,
  ): Promise<readonly ArchivedQuoteRecord[]> {
    const normalizedClinicId = clinicId.trim();
    if (normalizedClinicId.length === 0) {
      throw new Error('Cannot list archived quotes without a valid clinicId');
    }

    const { data, error } = await this.client
      .from('quotes')
      .select('*')
      .eq('clinic_id', normalizedClinicId)
      .not('deleted_at', 'is', null)
      .order('deleted_at', { ascending: false });

    if (error) {
      throw createSafeQuoteRepositoryError(
        'Failed to list archived clinic quotes',
        error,
      );
    }

    const archivedRows = (data ?? []).filter(
      (row): row is QuoteRow & { readonly deleted_at: string } =>
        typeof row.deleted_at === 'string' && row.deleted_at.length > 0,
    );

    return Object.freeze(archivedRows.map(mapArchivedQuoteRow));
  }

  async getQuoteWithItems(quoteId: string): Promise<QuoteWithItems | null> {
    const normalizedQuoteId = quoteId.trim();
    if (normalizedQuoteId.length === 0) {
      throw new Error('Cannot fetch quote without a valid quoteId');
    }

    const quoteResponse = await this.client
      .from('quotes')
      .select('*')
      .eq('id', normalizedQuoteId)
      .maybeSingle();

    if (quoteResponse.error) {
      throw createSafeQuoteRepositoryError(
        'Failed to fetch quote details',
        quoteResponse.error,
      );
    }

    if (!quoteResponse.data) {
      return null;
    }

    const itemsResponse = await this.client
      .from('quote_items')
      .select('*')
      .eq('quote_id', normalizedQuoteId)
      .is('deleted_at', null)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true });

    if (itemsResponse.error) {
      throw createSafeQuoteRepositoryError(
        'Failed to fetch quote line items',
        itemsResponse.error,
      );
    }

    return Object.freeze({
      quote: mapQuoteRow(quoteResponse.data),
      deletedAt: quoteResponse.data.deleted_at ?? null,
      items: Object.freeze((itemsResponse.data ?? []).map(mapQuoteItemRow)),
    });
  }

  async listQuotesByPatient(
    clinicId: string,
    patientId: string,
  ): Promise<readonly QuoteRecord[]> {
    const normalizedClinicId = clinicId.trim();
    const normalizedPatientId = patientId.trim();
    if (normalizedClinicId.length === 0 || normalizedPatientId.length === 0) {
      throw new Error(
        'Cannot list patient quotes without valid clinicId and patientId',
      );
    }

    const { data, error } = await this.client
      .from('quotes')
      .select('*')
      .eq('clinic_id', normalizedClinicId)
      .eq('patient_id', normalizedPatientId)
      .is('deleted_at', null)
      .order('created_at', { ascending: false });

    if (error) {
      throw createSafeQuoteRepositoryError(
        'Failed to list patient quotes',
        error,
      );
    }

    return Object.freeze((data ?? []).map(mapQuoteRow));
  }

  async createDraftQuoteWithItems(
    clinicId: string,
    input: CreateQuoteInput,
  ): Promise<QuoteWithItems> {
    const normalizedClinicId = clinicId.trim();
    if (normalizedClinicId.length === 0) {
      throw new Error('Cannot create quote without a valid clinicId');
    }

    // IMPORTANT: Send ONLY the 5 creation columns (`clinic_id`, `patient_id`,
    // `dentist_id`, `valid_until`, `notes`). PostgreSQL triggers authoritatively
    // assign `quote_number`, freeze currency/tax/dual-currency snapshot, and
    // initialize totals to 0.
    const headerResponse = await this.client
      .from('quotes')
      .insert({
        clinic_id: normalizedClinicId,
        patient_id: input.patientId,
        dentist_id: input.dentistId,
        valid_until: input.validUntil,
        notes: input.notes,
      })
      .select('*')
      .single();

    if (headerResponse.error) {
      throw createSafeQuoteRepositoryError(
        'Failed to create draft quote',
        headerResponse.error,
      );
    }

    if (!headerResponse.data) {
      throw new Error('Failed to create draft quote: empty response');
    }

    const createdQuoteId = headerResponse.data.id;

    if (input.items.length > 0) {
      // IMPORTANT: Never send `line_total_cents`; PostgreSQL BEFORE INSERT trigger
      // computes `quantity * unit_price_cents` and AFTER trigger updates quote totals.
      const itemPayloads: QuoteItemInsert[] = input.items.map((item, index) => ({
        clinic_id: normalizedClinicId,
        quote_id: createdQuoteId,
        treatment_id: item.treatmentId,
        sort_order: index,
        treatment_code: item.treatmentCode,
        description: item.description,
        quantity: item.quantity,
        unit_price_cents: item.unitPriceCents,
      }));

      const itemsInsert = await this.client
        .from('quote_items')
        .insert(itemPayloads);

      if (itemsInsert.error) {
        // Cleanly soft-archive the orphan empty draft header without masking the original error
        try {
          await this.client
            .from('quotes')
            .update({ deleted_at: new Date().toISOString() })
            .eq('id', createdQuoteId)
            .is('deleted_at', null);
        } catch {
          // Best-effort orphan cleanup
        }

        throw createSafeQuoteRepositoryError(
          'Failed to insert quote line items',
          itemsInsert.error,
        );
      }
    }

    const hydrated = await this.getQuoteWithItems(createdQuoteId);
    if (!hydrated) {
      throw new Error('Failed to reload created quote');
    }

    return hydrated;
  }

  async updateDraftQuote(
    quoteId: string,
    input: UpdateDraftQuoteInput,
  ): Promise<QuoteWithItems> {
    const normalizedQuoteId = quoteId.trim();
    if (normalizedQuoteId.length === 0) {
      throw new Error('Cannot update draft quote without a valid quoteId');
    }

    // 1. Update ONLY editable draft header columns (`dentist_id`, `valid_until`, `notes`).
    // PostgreSQL `guard_quote_update()` rejects non-draft quotes with 42501.
    const headerUpdate = await this.client
      .from('quotes')
      .update({
        dentist_id: input.dentistId,
        valid_until: input.validUntil,
        notes: input.notes,
      })
      .eq('id', normalizedQuoteId)
      .is('deleted_at', null)
      .select('id, clinic_id')
      .single();

    if (headerUpdate.error) {
      throw createSafeQuoteRepositoryError(
        'Failed to update draft quote',
        headerUpdate.error,
      );
    }

    if (!headerUpdate.data) {
      throw new Error('Failed to update draft quote: record not found');
    }

    const clinicId = headerUpdate.data.clinic_id;

    // 2. Read existing active items to compute diff
    const existingItemsRes = await this.client
      .from('quote_items')
      .select('*')
      .eq('quote_id', normalizedQuoteId)
      .is('deleted_at', null);

    if (existingItemsRes.error) {
      throw createSafeQuoteRepositoryError(
        'Failed to load existing quote line items',
        existingItemsRes.error,
      );
    }

    const existingById = new Map(
      (existingItemsRes.data ?? []).map((row) => [row.id, row]),
    );
    const retainedIds = new Set<string>();
    const toInsert: QuoteItemInsert[] = [];
    const toUpdate: {
      readonly id: string;
      readonly treatment_id: string | null;
      readonly sort_order: number;
      readonly treatment_code: string | null;
      readonly description: string;
      readonly quantity: number;
      readonly unit_price_cents: number;
    }[] = [];

    input.items.forEach((item, index) => {
      if (item.id && existingById.has(item.id)) {
        retainedIds.add(item.id);
        const existing = existingById.get(item.id)!;
        const existingQuantity = parseSafeBigIntField(
          existing.quantity,
          'quantity',
          QUOTE_ITEM_MIN_QUANTITY,
          QUOTE_ITEM_MAX_QUANTITY,
        );
        const existingUnitPriceCents = parseSafeBigIntField(
          existing.unit_price_cents,
          'unit_price_cents',
          0,
          MAX_MONEY_AMOUNT_CENTS,
        );
        const hasChanged =
          existing.treatment_id !== item.treatmentId ||
          existing.sort_order !== index ||
          existing.treatment_code !== item.treatmentCode ||
          existing.description !== item.description ||
          existingQuantity !== item.quantity ||
          existingUnitPriceCents !== item.unitPriceCents;

        if (hasChanged) {
          toUpdate.push({
            id: item.id,
            treatment_id: item.treatmentId,
            sort_order: index,
            treatment_code: item.treatmentCode,
            description: item.description,
            quantity: item.quantity,
            unit_price_cents: item.unitPriceCents,
          });
        }
      } else {
        toInsert.push({
          clinic_id: clinicId,
          quote_id: normalizedQuoteId,
          treatment_id: item.treatmentId,
          sort_order: index,
          treatment_code: item.treatmentCode,
          description: item.description,
          quantity: item.quantity,
          unit_price_cents: item.unitPriceCents,
        });
      }
    });

    // 1. Soft-archive removed draft items FIRST via `{ deleted_at }` WITHOUT `.select()`
    //    or `.delete()` so totals decrease before updates/inserts (avoids transient ceiling overflow).
    for (const existingId of existingById.keys()) {
      if (!retainedIds.has(existingId)) {
        const archiveRes = await this.client
          .from('quote_items')
          .update({ deleted_at: new Date().toISOString() })
          .eq('id', existingId)
          .is('deleted_at', null);

        if (archiveRes.error) {
          throw createSafeQuoteRepositoryError(
            'Failed to remove quote line item',
            archiveRes.error,
          );
        }
      }
    }

    // 2. Update modified retained items
    for (const item of toUpdate) {
      const updateRes = await this.client
        .from('quote_items')
        .update({
          treatment_id: item.treatment_id,
          sort_order: item.sort_order,
          treatment_code: item.treatment_code,
          description: item.description,
          quantity: item.quantity,
          unit_price_cents: item.unit_price_cents,
        })
        .eq('id', item.id)
        .is('deleted_at', null);

      if (updateRes.error) {
        throw createSafeQuoteRepositoryError(
          'Failed to update quote line item',
          updateRes.error,
        );
      }
    }

    // 3. Insert newly added items
    if (toInsert.length > 0) {
      const insertRes = await this.client.from('quote_items').insert(toInsert);
      if (insertRes.error) {
        throw createSafeQuoteRepositoryError(
          'Failed to add quote line items',
          insertRes.error,
        );
      }
    }

    const hydrated = await this.getQuoteWithItems(normalizedQuoteId);
    if (!hydrated) {
      throw new Error('Failed to reload updated draft quote');
    }

    return hydrated;
  }

  async updateQuoteStatus(
    quoteId: string,
    status: QuoteStatus,
  ): Promise<QuoteRecord> {
    const normalizedQuoteId = quoteId.trim();
    if (normalizedQuoteId.length === 0) {
      throw new Error('Cannot update quote status without a valid quoteId');
    }

    // IMPORTANT: Send ONLY `{ status }` so `guard_quote_update()` permits pure
    // transitions from `draft` or `sent` without touching immutable fields.
    const { data, error } = await this.client
      .from('quotes')
      .update({ status })
      .eq('id', normalizedQuoteId)
      .is('deleted_at', null)
      .select('*')
      .single();

    if (error) {
      throw createSafeQuoteRepositoryError(
        'Failed to update quote status',
        error,
      );
    }

    if (!data) {
      throw new Error('Failed to update quote status: record not found');
    }

    return mapQuoteRow(data);
  }

  async archiveQuote(quoteId: string): Promise<void> {
    const normalizedQuoteId = quoteId.trim();
    if (normalizedQuoteId.length === 0) {
      throw new Error('Cannot archive quote without a valid quoteId');
    }

    // IMPORTANT: Pure soft-delete via `{ deleted_at }` WITHOUT `.select()` or `.delete()`.
    const { error } = await this.client
      .from('quotes')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', normalizedQuoteId)
      .is('deleted_at', null);

    if (error) {
      throw createSafeQuoteRepositoryError('Failed to archive quote', error);
    }
  }

  async restoreQuote(quoteId: string): Promise<void> {
    const normalizedQuoteId = quoteId.trim();
    if (normalizedQuoteId.length === 0) {
      throw new Error('Cannot restore quote without a valid quoteId');
    }

    // IMPORTANT: Pure admin-only restore sends ONLY `{ deleted_at: null }` WITHOUT `.select()`.
    const { error } = await this.client
      .from('quotes')
      .update({ deleted_at: null })
      .eq('id', normalizedQuoteId)
      .not('deleted_at', 'is', null);

    if (error) {
      throw createSafeQuoteRepositoryError('Failed to restore quote', error);
    }
  }
}

/**
 * Returns the default browser quote repository when Supabase public env vars
 * are configured, or `null` in safe degraded mode.
 */
export function createDefaultQuoteRepository(): IQuoteRepository | null {
  const client = getSupabaseClient();
  return client ? new SupabaseQuoteRepository(client) : null;
}
