import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  applyAllMigrations,
  createTestDbHarness,
  extractPgErrorCode,
  listMigrationFiles,
  readMigrationSql,
  type ITestDbHarness,
} from './testDbHarness';

interface DualCurrencyFixtures {
  readonly clinicA: string;
  readonly clinicB: string;
  readonly adminA: string;
  readonly dentistA: string;
  readonly receptionistA: string;
  readonly adminB: string;
}

function createFixtures(): DualCurrencyFixtures {
  return Object.freeze({
    clinicA: randomUUID(),
    clinicB: randomUUID(),
    adminA: randomUUID(),
    dentistA: randomUUID(),
    receptionistA: randomUUID(),
    adminB: randomUUID(),
  });
}

async function expectPgError(
  operation: () => Promise<unknown>,
  expectedCode: string,
): Promise<void> {
  let caught: unknown;
  try {
    await operation();
  } catch (error) {
    caught = error;
  }

  expect(caught).toBeDefined();
  expect(extractPgErrorCode(caught)).toBe(expectedCode);
}

describe('T-09b Clinic dual currency RLS, CHECK constraints, timestamp anti-spoofing, and dedicated audit trigger', () => {
  let db: ITestDbHarness;
  let fixtures: DualCurrencyFixtures;

  beforeAll(async () => {
    db = await createTestDbHarness();
    fixtures = createFixtures();

    await applyAllMigrations(db);

    await db.queryAsOwner(
      `INSERT INTO public.clinics (id, name, currency_code, currency_symbol, tax_rate_bps, tax_label, timezone, default_locale)
       VALUES
         ($1, 'Clínica Sintética Caracas USD', 'USD', '$', 0, 'IVA', 'America/Caracas', 'es'),
         ($2, 'Al Noor Synthetic Clinic Dubai', 'AED', 'AED', 500, 'VAT', 'Asia/Dubai', 'en')`,
      [fixtures.clinicA, fixtures.clinicB],
    );

    const users: readonly [string, string][] = [
      [fixtures.adminA, `admin-dual-a-${fixtures.adminA}@example.test`],
      [fixtures.dentistA, `dentist-dual-a-${fixtures.dentistA}@example.test`],
      [
        fixtures.receptionistA,
        `receptionist-dual-a-${fixtures.receptionistA}@example.test`,
      ],
      [fixtures.adminB, `admin-dual-b-${fixtures.adminB}@example.test`],
    ];

    for (const [id, email] of users) {
      await db.queryAsOwner(
        `INSERT INTO auth.users (id, email) VALUES ($1, $2)`,
        [id, email],
      );
    }

    await db.queryAsOwner(
      `INSERT INTO public.profiles (id, clinic_id, full_name, role, preferred_locale, is_active, deleted_at)
       VALUES
         ($1, $5, 'Admin Dual Alpha', 'admin', 'es', true, NULL),
         ($2, $5, 'Dentist Dual Alpha', 'dentist', 'es', true, NULL),
         ($3, $5, 'Receptionist Dual Alpha', 'receptionist', 'es', true, NULL),
         ($4, $6, 'Admin Dual Beta', 'admin', 'en', true, NULL)`,
      [
        fixtures.adminA,
        fixtures.dentistA,
        fixtures.receptionistA,
        fixtures.adminB,
        fixtures.clinicA,
        fixtures.clinicB,
      ],
    );
  });

  afterAll(async () => {
    await db.close();
  });

  it('1. Applies all migrations including 202611280002_clinic_dual_currency.sql twice without errors (idempotency)', async () => {
    const files = listMigrationFiles();
    expect(files).toContain('202611280002_clinic_dual_currency.sql');
    expect(files.indexOf('202611260001_clinic_settings_audit_trigger.sql')).toBeLessThan(
      files.indexOf('202611280002_clinic_dual_currency.sql'),
    );

    await expect(applyAllMigrations(db)).resolves.toBeUndefined();
  });

  it('2. Handles activation (anti-spoofing timestamp), quick rate update (deterministic backdated timestamp), no-op update, T-04 settings edit isolation, and deactivation with atomic audit_log', async () => {
    // 2a. Activate USD + VES (Bs., 52.3456 -> 52_345_600) while attempting to spoof exchange_rate_updated_at to 2099-01-01
    const activated = await db.runAsRole(
      { role: 'authenticated', userId: fixtures.adminA, commit: true },
      async (tx) => {
        const res = await tx.query<{
          secondary_currency_code: string | null;
          secondary_currency_symbol: string | null;
          exchange_rate_micros: string | number | null;
          exchange_rate_updated_at: string | Date | null;
        }>(
          `UPDATE public.clinics
           SET secondary_currency_code = 'VES',
               secondary_currency_symbol = 'Bs.',
               exchange_rate_micros = 52345600,
               exchange_rate_updated_at = '2099-01-01T00:00:00Z'
           WHERE id = $1
             AND deleted_at IS NULL
           RETURNING secondary_currency_code, secondary_currency_symbol, exchange_rate_micros, exchange_rate_updated_at`,
          [fixtures.clinicA],
        );
        return res.rows[0]!;
      },
    );

    expect(activated.secondary_currency_code).toBe('VES');
    expect(activated.secondary_currency_symbol).toBe('Bs.');
    expect(Number(activated.exchange_rate_micros)).toBe(52_345_600);
    expect(activated.exchange_rate_updated_at).not.toBeNull();
    const activatedTs = new Date(
      activated.exchange_rate_updated_at as string | Date,
    );
    expect(activatedTs.getUTCFullYear()).toBeLessThan(2099);

    // Must record clinic.dual_currency_updated and ZERO clinic.settings_updated
    const auditsAfterActivate = await db.runAsRole(
      { role: 'authenticated', userId: fixtures.adminA },
      (tx) =>
        tx.query<{
          clinic_id: string;
          actor_id: string;
          action: string;
          entity_type: string;
          entity_id: string;
          metadata_json: Record<string, unknown>;
        }>(
          `SELECT
             clinic_id::text,
             actor_id::text,
             action,
             entity_type,
             entity_id::text,
             metadata_json
           FROM public.audit_log
           WHERE clinic_id = $1
           ORDER BY created_at ASC`,
          [fixtures.clinicA],
        ),
    );

    expect(auditsAfterActivate.rows).toHaveLength(1);
    expect(auditsAfterActivate.rows[0]).toEqual({
      clinic_id: fixtures.clinicA,
      actor_id: fixtures.adminA,
      action: 'clinic.dual_currency_updated',
      entity_type: 'clinic',
      entity_id: fixtures.clinicA,
      metadata_json: {
        before: {
          secondary_currency_code: null,
          secondary_currency_symbol: null,
          exchange_rate_micros: null,
        },
        after: {
          secondary_currency_code: 'VES',
          secondary_currency_symbol: 'Bs.',
          exchange_rate_micros: 52_345_600,
        },
      },
    });

    // 2b. Seed past timestamp as owner (2026-01-01T00:00:00Z, M-05) then update only exchange_rate_micros as adminA
    const seededPastIso = '2026-01-01T00:00:00.000Z';
    await db.queryAsOwner(
      `UPDATE public.clinics
       SET exchange_rate_updated_at = $2
       WHERE id = $1`,
      [fixtures.clinicA, seededPastIso],
    );

    const rateUpdated = await db.runAsRole(
      { role: 'authenticated', userId: fixtures.adminA, commit: true },
      async (tx) => {
        const res = await tx.query<{
          exchange_rate_micros: string | number | null;
          exchange_rate_updated_at: string | Date | null;
        }>(
          `UPDATE public.clinics
           SET exchange_rate_micros = 54100000
           WHERE id = $1
           RETURNING exchange_rate_micros, exchange_rate_updated_at`,
          [fixtures.clinicA],
        );
        return res.rows[0]!;
      },
    );

    expect(Number(rateUpdated.exchange_rate_micros)).toBe(54_100_000);
    const updatedTs = new Date(
      rateUpdated.exchange_rate_updated_at as string | Date,
    );
    expect(updatedTs.getTime()).toBeGreaterThan(
      new Date(seededPastIso).getTime(),
    );

    const dualAuditsAfterRateUpdate = await db.queryAsOwner<{
      metadata_json: Record<string, unknown>;
    }>(
      `SELECT metadata_json
       FROM public.audit_log
       WHERE clinic_id = $1
         AND action = 'clinic.dual_currency_updated'
       ORDER BY created_at ASC`,
      [fixtures.clinicA],
    );
    expect(dualAuditsAfterRateUpdate.rows).toHaveLength(2);
    expect(dualAuditsAfterRateUpdate.rows[1]?.metadata_json).toEqual({
      before: {
        secondary_currency_code: 'VES',
        secondary_currency_symbol: 'Bs.',
        exchange_rate_micros: 52_345_600,
      },
      after: {
        secondary_currency_code: 'VES',
        secondary_currency_symbol: 'Bs.',
        exchange_rate_micros: 54_100_000,
      },
    });

    // 2c. No-op UPDATE with identical dual currency values produces 0 new audit rows
    const countBeforeNoOp = await db.queryAsOwner<{ count: string }>(
      `SELECT count(*)::text AS count
       FROM public.audit_log
       WHERE clinic_id = $1`,
      [fixtures.clinicA],
    );

    await db.runAsRole(
      { role: 'authenticated', userId: fixtures.adminA, commit: true },
      (tx) =>
        tx.query(
          `UPDATE public.clinics
           SET secondary_currency_code = 'VES',
               secondary_currency_symbol = 'Bs.',
               exchange_rate_micros = 54100000,
               exchange_rate_updated_at = '2099-01-01T00:00:00Z'
           WHERE id = $1`,
          [fixtures.clinicA],
        ),
    );

    const afterNoOpRow = await db.queryAsOwner<{
      exchange_rate_updated_at: string | Date | null;
    }>(
      `SELECT exchange_rate_updated_at FROM public.clinics WHERE id = $1`,
      [fixtures.clinicA],
    );
    expect(
      new Date(afterNoOpRow.rows[0]!.exchange_rate_updated_at as string | Date).getTime(),
    ).toBe(updatedTs.getTime());

    const countAfterNoOp = await db.queryAsOwner<{ count: string }>(
      `SELECT count(*)::text AS count
       FROM public.audit_log
       WHERE clinic_id = $1`,
      [fixtures.clinicA],
    );
    expect(countAfterNoOp.rows[0]?.count).toBe(countBeforeNoOp.rows[0]?.count);

    // 2d. Editing only clinics.name (T-04) preserves exchange_rate_updated_at, emits only clinic.settings_updated and 0 new clinic.dual_currency_updated
    const renamedRow = await db.runAsRole(
      { role: 'authenticated', userId: fixtures.adminA, commit: true },
      async (tx) => {
        const res = await tx.query<{
          name: string;
          exchange_rate_updated_at: string | Date | null;
        }>(
          `UPDATE public.clinics
           SET name = 'Clínica Sintética Caracas Renovada'
           WHERE id = $1
           RETURNING name, exchange_rate_updated_at`,
          [fixtures.clinicA],
        );
        return res.rows[0]!;
      },
    );

    expect(renamedRow.name).toBe('Clínica Sintética Caracas Renovada');
    expect(
      new Date(renamedRow.exchange_rate_updated_at as string | Date).getTime(),
    ).toBe(updatedTs.getTime());

    const settingsAudits = await db.queryAsOwner<{ action: string }>(
      `SELECT action FROM public.audit_log WHERE clinic_id = $1 AND action = 'clinic.settings_updated'`,
      [fixtures.clinicA],
    );
    const dualAuditsAfterRename = await db.queryAsOwner<{ action: string }>(
      `SELECT action FROM public.audit_log WHERE clinic_id = $1 AND action = 'clinic.dual_currency_updated'`,
      [fixtures.clinicA],
    );
    expect(settingsAudits.rows).toHaveLength(1);
    expect(dualAuditsAfterRename.rows).toHaveLength(2);

    // 2e. Deactivating dual currency clears exchange_rate_updated_at to NULL and audits clinic.dual_currency_updated
    const deactivated = await db.runAsRole(
      { role: 'authenticated', userId: fixtures.adminA, commit: true },
      async (tx) => {
        const res = await tx.query<{
          secondary_currency_code: string | null;
          secondary_currency_symbol: string | null;
          exchange_rate_micros: string | number | null;
          exchange_rate_updated_at: string | Date | null;
        }>(
          `UPDATE public.clinics
           SET secondary_currency_code = NULL,
               secondary_currency_symbol = NULL,
               exchange_rate_micros = NULL
           WHERE id = $1
           RETURNING secondary_currency_code, secondary_currency_symbol, exchange_rate_micros, exchange_rate_updated_at`,
          [fixtures.clinicA],
        );
        return res.rows[0]!;
      },
    );

    expect(deactivated).toEqual({
      secondary_currency_code: null,
      secondary_currency_symbol: null,
      exchange_rate_micros: null,
      exchange_rate_updated_at: null,
    });

    const dualAuditsAfterDisable = await db.queryAsOwner<{
      metadata_json: Record<string, unknown>;
    }>(
      `SELECT metadata_json
       FROM public.audit_log
       WHERE clinic_id = $1
         AND action = 'clinic.dual_currency_updated'
       ORDER BY created_at ASC`,
      [fixtures.clinicA],
    );
    expect(dualAuditsAfterDisable.rows).toHaveLength(3);
    expect(dualAuditsAfterDisable.rows[2]?.metadata_json).toEqual({
      before: {
        secondary_currency_code: 'VES',
        secondary_currency_symbol: 'Bs.',
        exchange_rate_micros: 54_100_000,
      },
      after: {
        secondary_currency_code: null,
        secondary_currency_symbol: null,
        exchange_rate_micros: null,
      },
    });
  });

  it('3. Enforces RLS and cross-clinic isolation (dentist/receptionist read-only; adminB blocked from Clinic A rate and audit_log)', async () => {
    // Re-enable dual currency on Clinic A so non-admins can read it
    await db.runAsRole(
      { role: 'authenticated', userId: fixtures.adminA, commit: true },
      (tx) =>
        tx.query(
          `UPDATE public.clinics
           SET secondary_currency_code = 'VES',
               secondary_currency_symbol = 'Bs.',
               exchange_rate_micros = 55000000
           WHERE id = $1`,
          [fixtures.clinicA],
        ),
    );

    const auditCountBefore = await db.queryAsOwner<{ count: string }>(
      `SELECT count(*)::text AS count FROM public.audit_log WHERE clinic_id = $1`,
      [fixtures.clinicA],
    );

    for (const nonAdminId of [fixtures.dentistA, fixtures.receptionistA]) {
      const readRes = await db.runAsRole(
        { role: 'authenticated', userId: nonAdminId },
        (tx) =>
          tx.query<{
            secondary_currency_code: string | null;
            exchange_rate_micros: string | number | null;
          }>(
            `SELECT secondary_currency_code, exchange_rate_micros
             FROM public.clinics
             WHERE id = $1`,
            [fixtures.clinicA],
          ),
      );
      expect(readRes.rows).toHaveLength(1);
      expect(readRes.rows[0]?.secondary_currency_code).toBe('VES');
      expect(Number(readRes.rows[0]?.exchange_rate_micros)).toBe(55_000_000);

      const updateRes = await db.runAsRole(
        { role: 'authenticated', userId: nonAdminId, commit: true },
        (tx) =>
          tx.query(
            `UPDATE public.clinics
             SET exchange_rate_micros = 99990000
             WHERE id = $1`,
            [fixtures.clinicA],
          ),
      );
      expect(updateRes.rowCount).toBe(0);
    }

    // Cross-clinic isolation: adminB cannot read Clinic A audit_log or update Clinic A rate
    const adminBReadAudit = await db.runAsRole(
      { role: 'authenticated', userId: fixtures.adminB },
      (tx) =>
        tx.query(
          `SELECT id FROM public.audit_log WHERE clinic_id = $1 OR entity_id = $1`,
          [fixtures.clinicA],
        ),
    );
    expect(adminBReadAudit.rows).toHaveLength(0);

    const adminBUpdateA = await db.runAsRole(
      { role: 'authenticated', userId: fixtures.adminB, commit: true },
      (tx) =>
        tx.query(
          `UPDATE public.clinics
           SET exchange_rate_micros = 12340000
           WHERE id = $1`,
          [fixtures.clinicA],
        ),
    );
    expect(adminBUpdateA.rowCount).toBe(0);

    const auditCountAfter = await db.queryAsOwner<{ count: string }>(
      `SELECT count(*)::text AS count FROM public.audit_log WHERE clinic_id = $1`,
      [fixtures.clinicA],
    );
    expect(auditCountAfter.rows[0]?.count).toBe(
      auditCountBefore.rows[0]?.count,
    );
  });

  it('4. Enforces all-or-nothing CHECK constraint clinics_dual_currency_consistency_check (23514)', async () => {
    const invalidUpdates: readonly string[] = [
      // Partial config (code without symbol/rate)
      `UPDATE public.clinics
       SET secondary_currency_code = 'VES',
           secondary_currency_symbol = NULL,
           exchange_rate_micros = NULL
       WHERE id = $1`,
      // Secondary currency equal to primary currency (USD === USD)
      `UPDATE public.clinics
       SET secondary_currency_code = 'USD',
           secondary_currency_symbol = '$',
           exchange_rate_micros = 1000000
       WHERE id = $1`,
      // Zero rate
      `UPDATE public.clinics
       SET secondary_currency_code = 'VES',
           secondary_currency_symbol = 'Bs.',
           exchange_rate_micros = 0
       WHERE id = $1`,
      // Negative rate
      `UPDATE public.clinics
       SET secondary_currency_code = 'VES',
           secondary_currency_symbol = 'Bs.',
           exchange_rate_micros = -5000000
       WHERE id = $1`,
      // Above MAX_EXCHANGE_RATE_MICROS (999999999999999)
      `UPDATE public.clinics
       SET secondary_currency_code = 'VES',
           secondary_currency_symbol = 'Bs.',
           exchange_rate_micros = 1000000000000000
       WHERE id = $1`,
      // Lowercase code
      `UPDATE public.clinics
       SET secondary_currency_code = 'ves',
           secondary_currency_symbol = 'Bs.',
           exchange_rate_micros = 52000000
       WHERE id = $1`,
      // Blank symbol
      `UPDATE public.clinics
       SET secondary_currency_code = 'VES',
           secondary_currency_symbol = '   ',
           exchange_rate_micros = 52000000
       WHERE id = $1`,
      // Symbol > 10 chars
      `UPDATE public.clinics
       SET secondary_currency_code = 'VES',
           secondary_currency_symbol = 'BOLIVARESSO',
           exchange_rate_micros = 52000000
       WHERE id = $1`,
    ];

    for (const sql of invalidUpdates) {
      await expectPgError(
        () =>
          db.runAsRole(
            { role: 'authenticated', userId: fixtures.adminA, commit: true },
            (tx) => tx.query(sql, [fixtures.clinicA]),
          ),
        '23514',
      );
    }
  });

  it('5. Executes the documented T-09b individual rollback in supabase/README.md cleanly in an isolated PGlite (PG 17) instance and re-applies cleanly', async () => {
    const isolatedDb = new PGlite();
    try {
      await isolatedDb.exec(`
        DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN NOINHERIT; END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN NOINHERIT; END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN NOINHERIT BYPASSRLS; END IF;
        END $$;
        GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
        CREATE SCHEMA IF NOT EXISTS auth;
        CREATE TABLE IF NOT EXISTS auth.users (id uuid PRIMARY KEY, email text UNIQUE NOT NULL);
        CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid; $$;
        CREATE SCHEMA IF NOT EXISTS storage;
        CREATE TABLE IF NOT EXISTS storage.buckets (id text PRIMARY KEY, name text NOT NULL, public boolean DEFAULT false, file_size_limit bigint, allowed_mime_types text[]);
        CREATE TABLE IF NOT EXISTS storage.objects (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text REFERENCES storage.buckets(id), name text, owner uuid, metadata jsonb, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), UNIQUE (bucket_id, name));
        CREATE OR REPLACE FUNCTION storage.foldername(name text) RETURNS text[] LANGUAGE plpgsql AS $$ DECLARE _parts text[]; BEGIN SELECT string_to_array(name, '/') INTO _parts; RETURN _parts[1:array_length(_parts, 1) - 1]; END $$;
      `);

      for (const filename of listMigrationFiles().filter(
        (f) => f <= '202611280002_clinic_dual_currency.sql',
      )) {
        await isolatedDb.exec(readMigrationSql(filename));
      }

      // Extract rollback SQL block by migration filename without relying on section letters
      const readmePath = path.resolve(process.cwd(), 'supabase', 'README.md');
      const readme = readFileSync(readmePath, 'utf8');
      const sectionHeaderRegex =
        /### [A-Z]\) Revertir únicamente `202611280002_clinic_dual_currency\.sql`[^\r\n]*/;
      const headerMatch = sectionHeaderRegex.exec(readme);
      expect(headerMatch).not.toBeNull();
      const afterHeader = readme.slice(
        headerMatch!.index + headerMatch![0].length,
      );
      const nextSectionIdx = afterHeader.search(/\r?\n### /);
      const sectionBody =
        nextSectionIdx === -1
          ? afterHeader
          : afterHeader.slice(0, nextSectionIdx);
      const sqlMatch = /```sql\r?\n([\s\S]*?)```/.exec(sectionBody);
      expect(sqlMatch?.[1]).toBeTruthy();

      await isolatedDb.exec(sqlMatch![1]!);

      // Verify dual currency triggers, functions, constraint, and columns were removed
      const triggerCheck = await isolatedDb.query<{ tgname: string }>(
        `SELECT tgname FROM pg_trigger
         WHERE tgrelid = 'public.clinics'::regclass
           AND tgname IN (
             'trg_clinics_05_enforce_dual_currency_defaults',
             'trg_clinics_15_guard_dual_currency',
             'trg_clinics_35_audit_dual_currency'
           )`,
      );
      expect(triggerCheck.rows).toHaveLength(0);

      const fnCheck = await isolatedDb.query<{ proname: string }>(
        `SELECT p.proname
         FROM pg_proc AS p
         JOIN pg_namespace AS n ON n.oid = p.pronamespace
         WHERE n.nspname = 'private'
           AND p.proname IN (
             'enforce_clinic_dual_currency_defaults',
             'guard_clinic_dual_currency_update',
             'log_clinic_dual_currency_change'
           )`,
      );
      expect(fnCheck.rows).toHaveLength(0);

      const constraintCheck = await isolatedDb.query<{ conname: string }>(
        `SELECT conname FROM pg_constraint
         WHERE conrelid = 'public.clinics'::regclass
           AND conname = 'clinics_dual_currency_consistency_check'`,
      );
      expect(constraintCheck.rows).toHaveLength(0);

      const columnCheck = await isolatedDb.query<{ column_name: string }>(
        `SELECT column_name
         FROM information_schema.columns
         WHERE table_schema = 'public'
           AND table_name = 'clinics'
           AND column_name IN (
             'secondary_currency_code',
             'secondary_currency_symbol',
             'exchange_rate_micros',
             'exchange_rate_updated_at'
           )`,
      );
      expect(columnCheck.rows).toHaveLength(0);

      // Verify T-02..T-08 core objects remain intact (including T-04 audit trigger)
      const intactCheck = await isolatedDb.query<{
        clinics_tbl: string | null;
        appointments_tbl: string | null;
        t04_trigger_count: string;
      }>(
        `SELECT
           to_regclass('public.clinics')::text AS clinics_tbl,
           to_regclass('public.appointments')::text AS appointments_tbl,
           (SELECT count(*)::text FROM pg_trigger WHERE tgrelid = 'public.clinics'::regclass AND tgname = 'trg_clinics_30_audit_settings') AS t04_trigger_count`,
      );
      expect(intactCheck.rows[0]).toEqual({
        clinics_tbl: 'clinics',
        appointments_tbl: 'appointments',
        t04_trigger_count: '1',
      });

      // Re-apply T-09b migration cleanly to confirm forward recovery
      await isolatedDb.exec(
        readMigrationSql('202611280002_clinic_dual_currency.sql'),
      );
      const afterReapply = await isolatedDb.query<{ column_name: string }>(
        `SELECT column_name
         FROM information_schema.columns
         WHERE table_schema = 'public'
           AND table_name = 'clinics'
           AND column_name IN (
             'secondary_currency_code',
             'secondary_currency_symbol',
             'exchange_rate_micros',
             'exchange_rate_updated_at'
           )
         ORDER BY column_name ASC`,
      );
      expect(afterReapply.rows.map((r) => r.column_name)).toEqual([
        'exchange_rate_micros',
        'exchange_rate_updated_at',
        'secondary_currency_code',
        'secondary_currency_symbol',
      ]);
    } finally {
      await isolatedDb.close();
    }
  });
});
