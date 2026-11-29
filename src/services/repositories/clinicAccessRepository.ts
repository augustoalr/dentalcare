import type { SupportedLocale } from '@/domain/locale';
import {
  MAX_EXCHANGE_RATE_MICROS,
  MIN_EXCHANGE_RATE_MICROS,
  type ClinicSettingsInput,
  type DualCurrencyClinicFields,
  type DualCurrencyUpdateInput,
} from '@/domain/money';
import type {
  ClinicRole,
  ClinicRow,
  Json,
  ProfileRow,
} from '@/services/supabase/database.types';
import {
  getSupabaseClient,
  type DentalCareSupabaseClient,
} from '@/services/supabase/supabaseClient';

const STRICT_UNSIGNED_INT_PATTERN = /^\d+$/;

export interface ClinicSummary extends DualCurrencyClinicFields {
  readonly id: string;
  readonly name: string;
  readonly currencyCode: string;
  readonly currencySymbol: string;
  readonly taxRateBps: number;
  readonly taxLabel: string;
  readonly timezone: string;
  readonly defaultLocale: SupportedLocale;
  readonly secondaryCurrencyCode?: string | null;
  readonly secondaryCurrencySymbol?: string | null;
  readonly exchangeRateMicros?: number | null;
  readonly exchangeRateUpdatedAt?: string | null;
}

export interface UserProfile {
  readonly id: string;
  readonly clinicId: string;
  readonly fullName: string;
  readonly role: ClinicRole;
  readonly preferredLocale: SupportedLocale;
  readonly isActive: boolean;
}

export interface CreateAuditLogInput {
  readonly clinicId: string;
  readonly actorId: string;
  readonly action: string;
  readonly entityType: string;
  readonly entityId?: string | null;
  readonly metadata?: Json;
}

/**
 * Agnostic repository contract for clinic identity, user profile, and immutable
 * audit trail entries. UI and domain layers depend on this interface, never on
 * Supabase directly.
 */
export interface IClinicAccessRepository {
  getActiveClinic(): Promise<ClinicSummary | null>;
  getCurrentProfile(userId: string): Promise<UserProfile | null>;
  updatePreferredLocale(userId: string, locale: SupportedLocale): Promise<void>;
  updateClinicSettings(
    clinicId: string,
    input: ClinicSettingsInput,
  ): Promise<ClinicSummary>;
  updateClinicDualCurrency(
    clinicId: string,
    input: DualCurrencyUpdateInput,
  ): Promise<ClinicSummary>;
  appendAuditLog(input: CreateAuditLogInput): Promise<void>;
}

function parseNullableExchangeRateMicros(raw: unknown): number | null {
  if (raw === null || raw === undefined) {
    return null;
  }

  let parsed: number;
  if (typeof raw === 'string') {
    if (!STRICT_UNSIGNED_INT_PATTERN.test(raw)) {
      throw new Error('Invalid clinic exchange_rate_micros format received');
    }
    parsed = Number(raw);
  } else if (typeof raw === 'number') {
    parsed = raw;
  } else {
    throw new Error('Invalid clinic exchange_rate_micros type received');
  }

  if (
    !Number.isSafeInteger(parsed) ||
    parsed < MIN_EXCHANGE_RATE_MICROS ||
    parsed > MAX_EXCHANGE_RATE_MICROS
  ) {
    throw new Error('Clinic exchange_rate_micros is outside safe bounds');
  }

  return parsed;
}

function mapClinicRow(row: ClinicRow): ClinicSummary {
  const secondaryCurrencyCode =
    row.secondary_currency_code === null ||
    row.secondary_currency_code === undefined
      ? null
      : row.secondary_currency_code;
  const secondaryCurrencySymbol =
    row.secondary_currency_symbol === null ||
    row.secondary_currency_symbol === undefined
      ? null
      : row.secondary_currency_symbol;
  const exchangeRateMicros = parseNullableExchangeRateMicros(
    row.exchange_rate_micros,
  );
  const exchangeRateUpdatedAt =
    row.exchange_rate_updated_at === null ||
    row.exchange_rate_updated_at === undefined
      ? null
      : row.exchange_rate_updated_at;

  return Object.freeze({
    id: row.id,
    name: row.name,
    currencyCode: row.currency_code,
    currencySymbol: row.currency_symbol,
    taxRateBps: row.tax_rate_bps,
    taxLabel: row.tax_label,
    timezone: row.timezone,
    defaultLocale: row.default_locale,
    secondaryCurrencyCode,
    secondaryCurrencySymbol,
    exchangeRateMicros,
    exchangeRateUpdatedAt,
  });
}

function mapProfileRow(row: ProfileRow): UserProfile {
  return Object.freeze({
    id: row.id,
    clinicId: row.clinic_id,
    fullName: row.full_name,
    role: row.role,
    preferredLocale: row.preferred_locale,
    isActive: row.is_active,
  });
}

export class SupabaseClinicAccessRepository implements IClinicAccessRepository {
  private readonly client: DentalCareSupabaseClient;

  constructor(client: DentalCareSupabaseClient) {
    this.client = client;
  }

  async getActiveClinic(): Promise<ClinicSummary | null> {
    const { data, error } = await this.client
      .from('clinics')
      .select('*')
      .is('deleted_at', null)
      .maybeSingle();

    if (error) {
      throw new Error(`Failed to fetch active clinic: ${error.message}`);
    }

    return data ? mapClinicRow(data) : null;
  }

  async getCurrentProfile(userId: string): Promise<UserProfile | null> {
    if (userId.trim().length === 0) {
      return null;
    }

    const { data, error } = await this.client
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .eq('is_active', true)
      .is('deleted_at', null)
      .maybeSingle();

    if (error) {
      throw new Error(`Failed to fetch user profile: ${error.message}`);
    }

    return data ? mapProfileRow(data) : null;
  }

  async updatePreferredLocale(
    userId: string,
    locale: SupportedLocale,
  ): Promise<void> {
    if (userId.trim().length === 0) {
      throw new Error('Cannot update preferred locale without a valid userId');
    }

    // IMPORTANT: Send ONLY `{ preferred_locale: locale }` so `private.guard_profile_update()`
    // permits non-admin roles (`dentist`, `receptionist`) to update their own language
    // without triggering PostgreSQL 42501.
    const { error } = await this.client
      .from('profiles')
      .update({ preferred_locale: locale })
      .eq('id', userId);

    if (error) {
      throw new Error(`Failed to update preferred locale: ${error.message}`);
    }
  }

  async updateClinicSettings(
    clinicId: string,
    input: ClinicSettingsInput,
  ): Promise<ClinicSummary> {
    const normalizedClinicId = clinicId.trim();
    if (normalizedClinicId.length === 0) {
      throw new Error('Cannot update clinic settings without a valid clinicId');
    }

    // IMPORTANT: Send ONLY the 7 editable clinic configuration columns (never `id`,
    // `created_at`, `updated_at`, or `deleted_at`). Do NOT call `appendAuditLog`
    // manually here because `trg_clinics_30_audit_settings` records the audit entry
    // atomically inside PostgreSQL within the same transaction.
    const { data, error } = await this.client
      .from('clinics')
      .update({
        name: input.name,
        currency_code: input.currencyCode,
        currency_symbol: input.currencySymbol,
        tax_rate_bps: input.taxRateBps,
        tax_label: input.taxLabel,
        timezone: input.timezone,
        default_locale: input.defaultLocale,
      })
      .eq('id', normalizedClinicId)
      .is('deleted_at', null)
      .select('*')
      .single();

    if (error) {
      throw new Error(`Failed to update clinic settings: ${error.message}`);
    }

    if (!data) {
      throw new Error(
        'Failed to update clinic settings: clinic record not found',
      );
    }

    return mapClinicRow(data);
  }

  async updateClinicDualCurrency(
    clinicId: string,
    input: DualCurrencyUpdateInput,
  ): Promise<ClinicSummary> {
    const normalizedClinicId = clinicId.trim();
    if (normalizedClinicId.length === 0) {
      throw new Error(
        'Cannot update clinic dual currency without a valid clinicId',
      );
    }

    // IMPORTANT: Send ONLY the 3 dual-currency configuration columns (never
    // `exchange_rate_updated_at`, `id`, `created_at`, `updated_at`, or the 7 base
    // settings columns). PostgreSQL triggers set `exchange_rate_updated_at`
    // authoritatively and insert `clinic.dual_currency_updated` atomically.
    const payload = input.enabled
      ? {
          secondary_currency_code: input.secondaryCurrencyCode,
          secondary_currency_symbol: input.secondaryCurrencySymbol,
          exchange_rate_micros: input.exchangeRateMicros,
        }
      : {
          secondary_currency_code: null,
          secondary_currency_symbol: null,
          exchange_rate_micros: null,
        };

    const { data, error } = await this.client
      .from('clinics')
      .update(payload)
      .eq('id', normalizedClinicId)
      .is('deleted_at', null)
      .select('*')
      .single();

    if (error) {
      throw new Error(`Failed to update clinic dual currency: ${error.message}`);
    }

    if (!data) {
      throw new Error(
        'Failed to update clinic dual currency: clinic record not found',
      );
    }

    return mapClinicRow(data);
  }

  async appendAuditLog(input: CreateAuditLogInput): Promise<void> {
    // IMPORTANT: Never chain `.select()` after `.insert()` on `audit_log`.
    // `dentist` and `receptionist` roles are intentionally denied SELECT on `audit_log` by RLS,
    // so chaining `.select()` would fail with PostgreSQL 42501 for non-admin members.
    const { error } = await this.client.from('audit_log').insert({
      clinic_id: input.clinicId,
      actor_id: input.actorId,
      action: input.action,
      entity_type: input.entityType,
      entity_id: input.entityId ?? null,
      metadata_json: input.metadata ?? {},
    });

    if (error) {
      throw new Error(`Failed to append audit log entry: ${error.message}`);
    }
  }
}

/**
 * Returns the default browser clinic repository when Supabase public env vars are configured,
 * or `null` in safe degraded mode.
 */
export function createDefaultClinicAccessRepository(): IClinicAccessRepository | null {
  const client = getSupabaseClient();
  return client ? new SupabaseClinicAccessRepository(client) : null;
}
