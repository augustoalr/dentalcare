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

interface QuotesFixtures {
  readonly clinicA: string; // AED 5% VAT
  readonly clinicB: string; // USD 0% + VES Bs. dual currency
  readonly clinicC: string; // EUR 21% IVA
  readonly adminA: string;
  readonly dentistA: string;
  readonly receptionistA: string;
  readonly adminB: string;
  readonly adminC: string;
  readonly patientA: string;
  readonly patientAArchived: string;
  readonly patientB: string;
  readonly patientC: string;
  readonly treatmentAActive: string;
  readonly treatmentAInactive: string;
  readonly treatmentAArchived: string;
  readonly treatmentBActive: string;
}

function createFixtures(): QuotesFixtures {
  return Object.freeze({
    clinicA: randomUUID(),
    clinicB: randomUUID(),
    clinicC: randomUUID(),
    adminA: randomUUID(),
    dentistA: randomUUID(),
    receptionistA: randomUUID(),
    adminB: randomUUID(),
    adminC: randomUUID(),
    patientA: randomUUID(),
    patientAArchived: randomUUID(),
    patientB: randomUUID(),
    patientC: randomUUID(),
    treatmentAActive: randomUUID(),
    treatmentAInactive: randomUUID(),
    treatmentAArchived: randomUUID(),
    treatmentBActive: randomUUID(),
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

describe('T-10 Quotes & Quote Items Schema, Snapshots, Exact Totals Triggers, Multi-Clinic RLS & Rollback', () => {
  let db: ITestDbHarness;
  let fixtures: QuotesFixtures;

  beforeAll(async () => {
    db = await createTestDbHarness();
    fixtures = createFixtures();

    await applyAllMigrations(db);

    await db.queryAsOwner(
      `INSERT INTO public.clinics (
         id, name, currency_code, currency_symbol, tax_rate_bps, tax_label, timezone, default_locale,
         secondary_currency_code, secondary_currency_symbol, exchange_rate_micros
       )
       VALUES
         ($1, 'Al Noor Synthetic Clinic Dubai', 'AED', 'AED', 500, 'VAT', 'Asia/Dubai', 'en', NULL, NULL, NULL),
         ($2, 'Clínica Sintética Caracas Dual', 'USD', '$', 0, 'IVA', 'America/Caracas', 'es', 'VES', 'Bs.', 52345600),
         ($3, 'Clínica Sintética Madrid EUR', 'EUR', '€', 2100, 'IVA', 'Europe/Madrid', 'es', NULL, NULL, NULL)`,
      [fixtures.clinicA, fixtures.clinicB, fixtures.clinicC],
    );

    const users: readonly [string, string][] = [
      [fixtures.adminA, `admin-q-a-${fixtures.adminA}@example.test`],
      [fixtures.dentistA, `dentist-q-a-${fixtures.dentistA}@example.test`],
      [
        fixtures.receptionistA,
        `receptionist-q-a-${fixtures.receptionistA}@example.test`,
      ],
      [fixtures.adminB, `admin-q-b-${fixtures.adminB}@example.test`],
      [fixtures.adminC, `admin-q-c-${fixtures.adminC}@example.test`],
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
         ($1, $6, 'Admin Alpha', 'admin', 'en', true, NULL),
         ($2, $6, 'Dr. Nadia Synthetic', 'dentist', 'en', true, NULL),
         ($3, $6, 'Recep Alpha', 'receptionist', 'en', true, NULL),
         ($4, $7, 'Admin Beta', 'admin', 'es', true, NULL),
         ($5, $8, 'Admin Gamma', 'admin', 'es', true, NULL)`,
      [
        fixtures.adminA,
        fixtures.dentistA,
        fixtures.receptionistA,
        fixtures.adminB,
        fixtures.adminC,
        fixtures.clinicA,
        fixtures.clinicB,
        fixtures.clinicC,
      ],
    );

    await db.queryAsOwner(
      `INSERT INTO public.patients (id, clinic_id, full_name, phone, email, medical_alerts, deleted_at)
       VALUES
         ($1, $5, 'Tariq Synthetic Patient A', '+971500001001', 'tariq@example.test', 'SEVERE PENICILLIN ALLERGY', NULL),
         ($2, $5, 'Archived Synthetic Patient A', '+971500001002', NULL, NULL, now()),
         ($3, $6, 'Sofía Synthetic Patient B', '+584120001003', 'sofia@example.test', NULL, NULL),
         ($4, $7, 'Carlos Synthetic Patient C', '+34600001004', 'carlos@example.test', NULL, NULL)`,
      [
        fixtures.patientA,
        fixtures.patientAArchived,
        fixtures.patientB,
        fixtures.patientC,
        fixtures.clinicA,
        fixtures.clinicB,
        fixtures.clinicC,
      ],
    );

    await db.queryAsOwner(
      `INSERT INTO public.treatments_catalog (
         id, clinic_id, code, name_en, name_es, category, default_price_cents, default_duration_min, is_active, deleted_at
       )
       VALUES
         ($1, $5, 'CLEAN-01', 'Ultrasonic cleaning', 'Limpieza ultrasónica', 'preventive', 25000, 30, true, NULL),
         ($2, $5, 'PAUSED-01', 'Paused whitening', 'Blanqueamiento pausado', 'aesthetics', 80000, 60, false, NULL),
         ($3, $5, 'ARCH-01', 'Archived crown', 'Corona archivada', 'prosthetics', 120000, 60, true, now()),
         ($4, $6, 'CLEAN-B1', 'Clinic B Cleaning', 'Limpieza Clínica B', 'preventive', 5000, 30, true, NULL)`,
      [
        fixtures.treatmentAActive,
        fixtures.treatmentAInactive,
        fixtures.treatmentAArchived,
        fixtures.treatmentBActive,
        fixtures.clinicA,
        fixtures.clinicB,
      ],
    );
  });

  afterAll(async () => {
    await db.close();
  });

  it('1. Applies all migrations including 202612130001_quotes_rls.sql twice without errors (idempotency)', async () => {
    const files = listMigrationFiles();
    expect(files).toContain('202612130001_quotes_rls.sql');
    expect(files.indexOf('202611280002_clinic_dual_currency.sql')).toBeLessThan(
      files.indexOf('202612130001_quotes_rls.sql'),
    );

    await expect(applyAllMigrations(db)).resolves.toBeUndefined();
  });

  it('2. Enforces authoritative snapshot, sequential numbering (B-01/M-01), exact server totals (0%, 5%, 21%), and immutability', async () => {
    // B-01: Direct call to next_quote_number outside trigger rejected with 42501
    await expectPgError(
      () =>
        db.runAsRole(
          { role: 'authenticated', userId: fixtures.dentistA },
          (tx) =>
            tx.query(`SELECT private.next_quote_number($1)`, [fixtures.clinicA]),
        ),
      '42501',
    );

    // B-01: Privileged sequence helper is NEVER executable by authenticated (42501)
    await expectPgError(
      () =>
        db.runAsRole(
          { role: 'authenticated', userId: fixtures.adminA },
          (tx) =>
            tx.query(`SELECT private.next_quote_number_privileged($1)`, [
              fixtures.clinicA,
            ]),
        ),
      '42501',
    );

    // B-01: Cross-clinic INSERT by adminA targeting clinicB fails with 42501 BEFORE touching clinicB sequence
    await expectPgError(
      () =>
        db.runAsRole(
          { role: 'authenticated', userId: fixtures.adminA },
          (tx) =>
            tx.query(
              `INSERT INTO public.quotes (clinic_id, patient_id, dentist_id)
               VALUES ($1, $2, $3)`,
              [fixtures.clinicB, fixtures.patientB, fixtures.adminB],
            ),
        ),
      '42501',
    );

    const clinicBSeqCheck = await db.queryAsOwner<{ last_number: number }>(
      `SELECT last_number FROM private.clinic_quote_sequences WHERE clinic_id = $1`,
      [fixtures.clinicB],
    );
    expect(clinicBSeqCheck.rows).toHaveLength(0);

    // Create first quote in Clinic A (AED 5% VAT) trying to spoof quote_number, status, currency, tax, and totals
    const quoteA1 = await db.runAsRole(
      { role: 'authenticated', userId: fixtures.dentistA, commit: true },
      async (tx) => {
        const res = await tx.query<{
          id: string;
          quote_number: string;
          status: string;
          currency_code: string;
          currency_symbol: string;
          tax_rate_bps: number;
          tax_label: string;
          secondary_currency_code: string | null;
          subtotal_cents: string | number;
          tax_cents: string | number;
          total_cents: string | number;
        }>(
          `INSERT INTO public.quotes (
             clinic_id, patient_id, dentist_id, quote_number, status,
             currency_code, currency_symbol, tax_rate_bps, tax_label,
             subtotal_cents, tax_cents, total_cents, notes
           )
           VALUES (
             $1, $2, $3, 'SPOOF-999', 'accepted',
             'USD', '$', 0, 'FAKE',
             999999, 0, 999999, 'Synthetic payment terms - never log in audit'
           )
           RETURNING
             id::text, quote_number, status, currency_code, currency_symbol,
             tax_rate_bps, tax_label, secondary_currency_code,
             subtotal_cents, tax_cents, total_cents`,
          [fixtures.clinicA, fixtures.patientA, fixtures.dentistA],
        );
        return res.rows[0]!;
      },
    );

    // Server overrode every spoofed field authoritatively
    expect(quoteA1.quote_number).toBe('Q-00001');
    expect(quoteA1.status).toBe('draft');
    expect(quoteA1.currency_code).toBe('AED');
    expect(quoteA1.currency_symbol).toBe('AED');
    expect(quoteA1.tax_rate_bps).toBe(500);
    expect(quoteA1.tax_label).toBe('VAT');
    expect(quoteA1.secondary_currency_code).toBeNull();
    expect(Number(quoteA1.subtotal_cents)).toBe(0);
    expect(Number(quoteA1.tax_cents)).toBe(0);
    expect(Number(quoteA1.total_cents)).toBe(0);

    // Second quote in Clinic A gets Q-00002 sequentially
    const quoteA2 = await db.runAsRole(
      { role: 'authenticated', userId: fixtures.receptionistA, commit: true },
      async (tx) => {
        const res = await tx.query<{ id: string; quote_number: string }>(
          `INSERT INTO public.quotes (clinic_id, patient_id, dentist_id)
           VALUES ($1, $2, $3)
           RETURNING id::text, quote_number`,
          [fixtures.clinicA, fixtures.patientA, fixtures.dentistA],
        );
        return res.rows[0]!;
      },
    );
    expect(quoteA2.quote_number).toBe('Q-00002');

    // Insert 3 lines into quoteA1 (2 * 1999 + 3 * 3333 + 1 * 15000 = 28997; 5% VAT = 1450; total = 30447)
    const insertedItems = await db.runAsRole(
      { role: 'authenticated', userId: fixtures.dentistA, commit: true },
      async (tx) => {
        const res = await tx.query<{
          id: string;
          line_total_cents: string | number;
        }>(
          `INSERT INTO public.quote_items (
             clinic_id, quote_id, treatment_id, sort_order, treatment_code, description, quantity, unit_price_cents, line_total_cents
           )
           VALUES
             ($1, $2, $3, 0, 'CLEAN-01', 'Ultrasonic cleaning', 2, 1999, 1),
             ($1, $2, NULL, 1, NULL, 'Custom polishing', 3, 3333, 1),
             ($1, $2, NULL, 2, 'XRAY', 'Panoramic X-ray', 1, 15000, 1)
           RETURNING id::text, line_total_cents`,
          [fixtures.clinicA, quoteA1.id, fixtures.treatmentAActive],
        );
        return res.rows;
      },
    );

    expect(insertedItems.map((r) => Number(r.line_total_cents))).toEqual([
      3998, 9999, 15000,
    ]);

    const totalsAfterInsert = await db.runAsRole(
      { role: 'authenticated', userId: fixtures.dentistA },
      (tx) =>
        tx.query<{
          subtotal_cents: string | number;
          tax_cents: string | number;
          total_cents: string | number;
        }>(
          `SELECT subtotal_cents, tax_cents, total_cents FROM public.quotes WHERE id = $1`,
          [quoteA1.id],
        ),
    );
    expect({
      subtotal: Number(totalsAfterInsert.rows[0]!.subtotal_cents),
      tax: Number(totalsAfterInsert.rows[0]!.tax_cents),
      total: Number(totalsAfterInsert.rows[0]!.total_cents),
    }).toEqual({ subtotal: 28997, tax: 1450, total: 30447 });

    // Edit line 3 quantity from 1 -> 2 (subtotal = 43997, 5% = 2200, total = 46197)
    await db.runAsRole(
      { role: 'authenticated', userId: fixtures.dentistA, commit: true },
      (tx) =>
        tx.query(
          `UPDATE public.quote_items SET quantity = 2 WHERE id = $1`,
          [insertedItems[2]!.id],
        ),
    );

    const totalsAfterEdit = await db.runAsRole(
      { role: 'authenticated', userId: fixtures.dentistA },
      (tx) =>
        tx.query<{
          subtotal_cents: string | number;
          tax_cents: string | number;
          total_cents: string | number;
        }>(
          `SELECT subtotal_cents, tax_cents, total_cents FROM public.quotes WHERE id = $1`,
          [quoteA1.id],
        ),
    );
    expect({
      subtotal: Number(totalsAfterEdit.rows[0]!.subtotal_cents),
      tax: Number(totalsAfterEdit.rows[0]!.tax_cents),
      total: Number(totalsAfterEdit.rows[0]!.total_cents),
    }).toEqual({ subtotal: 43997, tax: 2200, total: 46197 });

    // Soft-remove line 3 (PG 17 WCO_RLS_CONFLICT_CHECK passes!) -> totals return to 13997 / 700 / 14697
    const removedItemId = insertedItems[2]!.id;
    const itemVisibleAfterRemove = await db.runAsRole(
      { role: 'authenticated', userId: fixtures.receptionistA, commit: true },
      async (tx) => {
        const upd = await tx.query(
          `UPDATE public.quote_items SET deleted_at = now() WHERE id = $1`,
          [removedItemId],
        );
        expect(upd.rowCount).toBe(1);

        // Spoofing GUC cannot reveal removed item
        await tx.query(
          `SELECT set_config('dentalcare.archiving_quote_item_active', 'on', true)`,
        );
        const sel = await tx.query(
          `SELECT id FROM public.quote_items WHERE id = $1`,
          [removedItemId],
        );
        return sel.rows.length;
      },
    );
    expect(itemVisibleAfterRemove).toBe(0);

    const totalsAfterRemove = await db.runAsRole(
      { role: 'authenticated', userId: fixtures.dentistA },
      (tx) =>
        tx.query<{
          subtotal_cents: string | number;
          tax_cents: string | number;
          total_cents: string | number;
        }>(
          `SELECT subtotal_cents, tax_cents, total_cents FROM public.quotes WHERE id = $1`,
          [quoteA1.id],
        ),
    );
    // 3998 + 9999 = 13997; 13997 * 500 + 5000 = 7_003_500 -> 700; total = 14697
    expect({
      subtotal: Number(totalsAfterRemove.rows[0]!.subtotal_cents),
      tax: Number(totalsAfterRemove.rows[0]!.tax_cents),
      total: Number(totalsAfterRemove.rows[0]!.total_cents),
    }).toEqual({ subtotal: 13997, tax: 700, total: 14697 });

    // Verify 0% tax + frozen dual-currency snapshot in Clinic B (USD + VES Bs. 52.3456)
    const quoteB1 = await db.runAsRole(
      { role: 'authenticated', userId: fixtures.adminB, commit: true },
      async (tx) => {
        const qRes = await tx.query<{
          id: string;
          quote_number: string;
          currency_code: string;
          secondary_currency_code: string | null;
          secondary_currency_symbol: string | null;
          exchange_rate_micros: string | number | null;
          tax_rate_bps: number;
        }>(
          `INSERT INTO public.quotes (clinic_id, patient_id, dentist_id)
           VALUES ($1, $2, $3)
           RETURNING id::text, quote_number, currency_code, secondary_currency_code, secondary_currency_symbol, exchange_rate_micros, tax_rate_bps`,
          [fixtures.clinicB, fixtures.patientB, fixtures.adminB],
        );
        const q = qRes.rows[0]!;
        await tx.query(
          `INSERT INTO public.quote_items (clinic_id, quote_id, description, quantity, unit_price_cents)
           VALUES ($1, $2, 'Composite filling', 2, 1999)`,
          [fixtures.clinicB, q.id],
        );
        return q;
      },
    );
    expect(quoteB1.quote_number).toBe('Q-00001');
    expect(quoteB1.currency_code).toBe('USD');
    expect(quoteB1.secondary_currency_code).toBe('VES');
    expect(quoteB1.secondary_currency_symbol).toBe('Bs.');
    expect(Number(quoteB1.exchange_rate_micros)).toBe(52_345_600);
    expect(quoteB1.tax_rate_bps).toBe(0);

    // Verify 21% IVA half-up rounding in Clinic C (28997 * 2100 = 60_893_700 -> +5000 -> 6089; total = 35086)
    const quoteC1Totals = await db.runAsRole(
      { role: 'authenticated', userId: fixtures.adminC, commit: true },
      async (tx) => {
        const qRes = await tx.query<{ id: string }>(
          `INSERT INTO public.quotes (clinic_id, patient_id, dentist_id)
           VALUES ($1, $2, $3)
           RETURNING id::text`,
          [fixtures.clinicC, fixtures.patientC, fixtures.adminC],
        );
        const qId = qRes.rows[0]!.id;
        await tx.query(
          `INSERT INTO public.quote_items (clinic_id, quote_id, description, quantity, unit_price_cents)
           VALUES
             ($1, $2, 'Line 1', 2, 1999),
             ($1, $2, 'Line 2', 3, 3333),
             ($1, $2, 'Line 3', 1, 15000)`,
          [fixtures.clinicC, qId],
        );
        const totals = await tx.query<{
          subtotal_cents: string | number;
          tax_cents: string | number;
          total_cents: string | number;
        }>(
          `SELECT subtotal_cents, tax_cents, total_cents FROM public.quotes WHERE id = $1`,
          [qId],
        );
        return totals.rows[0]!;
      },
    );
    expect({
      subtotal: Number(quoteC1Totals.subtotal_cents),
      tax: Number(quoteC1Totals.tax_cents),
      total: Number(quoteC1Totals.total_cents),
    }).toEqual({ subtotal: 28997, tax: 6089, total: 35086 });

    // Mutate catalog price AND clinic tax/exchange rate afterwards -> existing quotes MUST NOT change!
    await db.runAsRole(
      { role: 'authenticated', userId: fixtures.adminA, commit: true },
      async (tx) => {
        await tx.query(
          `UPDATE public.treatments_catalog SET default_price_cents = 99900 WHERE id = $1`,
          [fixtures.treatmentAActive],
        );
        await tx.query(
          `UPDATE public.clinics SET tax_rate_bps = 1500, tax_label = 'NEWTAX' WHERE id = $1`,
          [fixtures.clinicA],
        );
      },
    );
    await db.runAsRole(
      { role: 'authenticated', userId: fixtures.adminB, commit: true },
      (tx) =>
        tx.query(
          `UPDATE public.clinics SET exchange_rate_micros = 99000000 WHERE id = $1`,
          [fixtures.clinicB],
        ),
    );

    const quoteA1AfterSettingsChange = await db.queryAsOwner<{
      tax_rate_bps: number;
      tax_label: string;
      subtotal_cents: string | number;
      tax_cents: string | number;
      total_cents: string | number;
    }>(
      `SELECT tax_rate_bps, tax_label, subtotal_cents, tax_cents, total_cents FROM public.quotes WHERE id = $1`,
      [quoteA1.id],
    );
    expect({
      tax_rate_bps: quoteA1AfterSettingsChange.rows[0]!.tax_rate_bps,
      tax_label: quoteA1AfterSettingsChange.rows[0]!.tax_label,
      subtotal: Number(quoteA1AfterSettingsChange.rows[0]!.subtotal_cents),
      tax: Number(quoteA1AfterSettingsChange.rows[0]!.tax_cents),
      total: Number(quoteA1AfterSettingsChange.rows[0]!.total_cents),
    }).toEqual({
      tax_rate_bps: 500,
      tax_label: 'VAT',
      subtotal: 13997,
      tax: 700,
      total: 14697,
    });

    const quoteB1AfterRateChange = await db.queryAsOwner<{
      exchange_rate_micros: string | number | null;
      total_cents: string | number;
    }>(
      `SELECT exchange_rate_micros, total_cents FROM public.quotes WHERE id = $1`,
      [quoteB1.id],
    );
    expect(Number(quoteB1AfterRateChange.rows[0]!.exchange_rate_micros)).toBe(
      52_345_600,
    );
    expect(Number(quoteB1AfterRateChange.rows[0]!.total_cents)).toBe(3998);

    // Direct tampering with totals or immutable snapshot fields fails with 42501
    const tamperingQueries: readonly string[] = [
      `UPDATE public.quotes SET subtotal_cents = 100 WHERE id = $1`,
      `UPDATE public.quotes SET tax_cents = 100 WHERE id = $1`,
      `UPDATE public.quotes SET total_cents = 100 WHERE id = $1`,
      `UPDATE public.quotes SET tax_rate_bps = 0 WHERE id = $1`,
      `UPDATE public.quotes SET currency_code = 'USD' WHERE id = $1`,
      `UPDATE public.quotes SET quote_number = 'Q-99999' WHERE id = $1`,
      `UPDATE public.quotes SET patient_id = '${fixtures.patientAArchived}' WHERE id = $1`,
    ];

    for (const sql of tamperingQueries) {
      await expectPgError(
        () =>
          db.runAsRole(
            { role: 'authenticated', userId: fixtures.adminA },
            (tx) => tx.query(sql, [quoteA1.id]),
          ),
        '42501',
      );
    }

    // M-01: Sequence >= 100000 expands without truncating lpad (Q-100000)
    await db.queryAsOwner(
      `INSERT INTO private.clinic_quote_sequences (clinic_id, last_number)
       VALUES ($1, 99999)
       ON CONFLICT (clinic_id) DO UPDATE SET last_number = 99999`,
      [fixtures.clinicC],
    );
    const quoteC100k = await db.runAsRole(
      { role: 'authenticated', userId: fixtures.adminC, commit: true },
      async (tx) => {
        const res = await tx.query<{ quote_number: string }>(
          `INSERT INTO public.quotes (clinic_id, patient_id, dentist_id)
           VALUES ($1, $2, $3)
           RETURNING quote_number`,
          [fixtures.clinicC, fixtures.patientC, fixtures.adminC],
        );
        return res.rows[0]!;
      },
    );
    expect(quoteC100k.quote_number).toBe('Q-100000');

    // Restore Clinic A tax back to 500 for subsequent tests
    await db.runAsRole(
      { role: 'authenticated', userId: fixtures.adminA, commit: true },
      (tx) =>
        tx.query(
          `UPDATE public.clinics SET tax_rate_bps = 500, tax_label = 'VAT' WHERE id = $1`,
          [fixtures.clinicA],
        ),
    );
  });

  it('3. Enforces status lifecycle, post-draft freezing (B-02 & M-03), active treatment checks (M-02), and PII-free audit_log', async () => {
    // Create an empty draft quote in Clinic A
    const emptyDraft = await db.runAsRole(
      { role: 'authenticated', userId: fixtures.dentistA, commit: true },
      async (tx) => {
        const res = await tx.query<{ id: string; quote_number: string }>(
          `INSERT INTO public.quotes (clinic_id, patient_id, dentist_id, notes)
           VALUES ($1, $2, $3, 'Confidential note that must never reach audit_log')
           RETURNING id::text, quote_number`,
          [fixtures.clinicA, fixtures.patientA, fixtures.dentistA],
        );
        return res.rows[0]!;
      },
    );

    // Passing draft -> sent or draft -> accepted without active items fails with 23514
    for (const targetStatus of ['sent', 'accepted']) {
      await expectPgError(
        () =>
          db.runAsRole(
            { role: 'authenticated', userId: fixtures.dentistA },
            (tx) =>
              tx.query(
                `UPDATE public.quotes SET status = $2 WHERE id = $1`,
                [emptyDraft.id, targetStatus],
              ),
          ),
        '23514',
      );
    }

    // M-02: Inserting quote_item with inactive or archived treatment_id fails with 42501
    for (const badTreatmentId of [
      fixtures.treatmentAInactive,
      fixtures.treatmentAArchived,
    ]) {
      await expectPgError(
        () =>
          db.runAsRole(
            { role: 'authenticated', userId: fixtures.dentistA },
            (tx) =>
              tx.query(
                `INSERT INTO public.quote_items (clinic_id, quote_id, treatment_id, description, quantity, unit_price_cents)
                 VALUES ($1, $2, $3, 'Invalid ref', 1, 1000)`,
                [fixtures.clinicA, emptyDraft.id, badTreatmentId],
              ),
          ),
        '42501',
      );
    }

    // Add an active item
    const activeItem = await db.runAsRole(
      { role: 'authenticated', userId: fixtures.dentistA, commit: true },
      async (tx) => {
        const res = await tx.query<{ id: string }>(
          `INSERT INTO public.quote_items (clinic_id, quote_id, treatment_id, description, quantity, unit_price_cents)
           VALUES ($1, $2, $3, 'Sensitive line description never in audit', 1, 20000)
           RETURNING id::text`,
          [fixtures.clinicA, emptyDraft.id, fixtures.treatmentAActive],
        );
        return res.rows[0]!;
      },
    );

    // M-02: Reassigning treatment_id on UPDATE to inactive treatment fails with 42501
    await expectPgError(
      () =>
        db.runAsRole(
          { role: 'authenticated', userId: fixtures.dentistA },
          (tx) =>
            tx.query(
              `UPDATE public.quote_items SET treatment_id = $2 WHERE id = $1`,
              [activeItem.id, fixtures.treatmentAInactive],
            ),
        ),
      '42501',
    );

    // Transition draft -> sent succeeds
    await db.runAsRole(
      { role: 'authenticated', userId: fixtures.dentistA, commit: true },
      (tx) =>
        tx.query(`UPDATE public.quotes SET status = 'sent' WHERE id = $1`, [
          emptyDraft.id,
        ]),
    );

    // Once sent: editing notes/valid_until fails with 42501; reverting to draft fails with 42501
    await expectPgError(
      () =>
        db.runAsRole(
          { role: 'authenticated', userId: fixtures.dentistA },
          (tx) =>
            tx.query(
              `UPDATE public.quotes SET notes = 'Changed after sent' WHERE id = $1`,
              [emptyDraft.id],
            ),
        ),
      '42501',
    );
    await expectPgError(
      () =>
        db.runAsRole(
          { role: 'authenticated', userId: fixtures.dentistA },
          (tx) =>
            tx.query(`UPDATE public.quotes SET status = 'draft' WHERE id = $1`, [
              emptyDraft.id,
            ]),
        ),
      '42501',
    );

    // B-02: Once sent, inserting, editing, OR archiving quote_items MUST explicitly fail with 42501 (not silent rowCount=0!)
    await expectPgError(
      () =>
        db.runAsRole(
          { role: 'authenticated', userId: fixtures.dentistA },
          (tx) =>
            tx.query(
              `INSERT INTO public.quote_items (clinic_id, quote_id, description, quantity, unit_price_cents)
               VALUES ($1, $2, 'Late line', 1, 5000)`,
              [fixtures.clinicA, emptyDraft.id],
            ),
        ),
      '42501',
    );
    await expectPgError(
      () =>
        db.runAsRole(
          { role: 'authenticated', userId: fixtures.dentistA },
          (tx) =>
            tx.query(
              `UPDATE public.quote_items SET quantity = 5 WHERE id = $1`,
              [activeItem.id],
            ),
        ),
      '42501',
    );
    await expectPgError(
      () =>
        db.runAsRole(
          { role: 'authenticated', userId: fixtures.dentistA },
          (tx) =>
            tx.query(
              `UPDATE public.quote_items SET deleted_at = now() WHERE id = $1`,
              [activeItem.id],
            ),
        ),
      '42501',
    );

    // Transition sent -> accepted succeeds
    await db.runAsRole(
      { role: 'authenticated', userId: fixtures.receptionistA, commit: true },
      (tx) =>
        tx.query(`UPDATE public.quotes SET status = 'accepted' WHERE id = $1`, [
          emptyDraft.id,
        ]),
    );

    // M-03: Terminal state 'accepted' unconditionally rejects ANY active UPDATE (even no-op!) with 42501
    await expectPgError(
      () =>
        db.runAsRole(
          { role: 'authenticated', userId: fixtures.adminA },
          (tx) =>
            tx.query(
              `UPDATE public.quotes SET status = 'accepted' WHERE id = $1`,
              [emptyDraft.id],
            ),
        ),
      '42501',
    );
    await expectPgError(
      () =>
        db.runAsRole(
          { role: 'authenticated', userId: fixtures.adminA },
          (tx) =>
            tx.query(
              `UPDATE public.quotes SET status = 'rejected' WHERE id = $1`,
              [emptyDraft.id],
            ),
        ),
      '42501',
    );

    // Verify audit_log entries contain ZERO PII, ZERO notes, ZERO line descriptions
    const audits = await db.queryAsOwner<{
      action: string;
      metadata_json: Record<string, unknown>;
    }>(
      `SELECT action, metadata_json
       FROM public.audit_log
       WHERE entity_id = $1
       ORDER BY created_at ASC`,
      [emptyDraft.id],
    );

    expect(audits.rows.map((r) => r.action)).toEqual([
      'quote.created',
      'quote.status_changed',
      'quote.status_changed',
    ]);
    expect(audits.rows[1]?.metadata_json).toEqual({
      quote_number: emptyDraft.quote_number,
      before: 'draft',
      after: 'sent',
      total_cents: 21000,
    });
    expect(audits.rows[2]?.metadata_json).toEqual({
      quote_number: emptyDraft.quote_number,
      before: 'sent',
      after: 'accepted',
      total_cents: 21000,
    });

    const serializedAudit = JSON.stringify(audits.rows);
    expect(serializedAudit).not.toContain('Confidential note');
    expect(serializedAudit).not.toContain('Sensitive line');
    expect(serializedAudit).not.toContain('Tariq');
    expect(serializedAudit).not.toContain('PENICILLIN');
  });

  it('4. Enforces multi-clinic isolation, composite FKs, PG 17 WCO archive/restore, and blocks physical DELETE', async () => {
    // Clinic B (even adminB) sees 0 quotes and 0 quote_items from Clinic A
    const adminBQuotes = await db.runAsRole(
      { role: 'authenticated', userId: fixtures.adminB },
      (tx) =>
        tx.query(`SELECT id FROM public.quotes WHERE clinic_id = $1`, [
          fixtures.clinicA,
        ]),
    );
    expect(adminBQuotes.rows).toHaveLength(0);

    const adminBItems = await db.runAsRole(
      { role: 'authenticated', userId: fixtures.adminB },
      (tx) =>
        tx.query(`SELECT id FROM public.quote_items WHERE clinic_id = $1`, [
          fixtures.clinicA,
        ]),
    );
    expect(adminBItems.rows).toHaveLength(0);

    // Receptionist cannot be assigned as dentist_id (42501)
    await expectPgError(
      () =>
        db.runAsRole(
          { role: 'authenticated', userId: fixtures.adminA },
          (tx) =>
            tx.query(
              `INSERT INTO public.quotes (clinic_id, patient_id, dentist_id)
               VALUES ($1, $2, $3)`,
              [fixtures.clinicA, fixtures.patientA, fixtures.receptionistA],
            ),
        ),
      '42501',
    );

    // Cross-clinic composite FK rejected even as owner (23503)
    await expectPgError(
      () =>
        db.queryAsOwner(
          `INSERT INTO public.quotes (clinic_id, patient_id, dentist_id)
           VALUES ($1, $2, $3)`,
          [fixtures.clinicA, fixtures.patientB, fixtures.dentistA],
        ),
      '23503',
    );

    // Create a quote in Clinic A to test pure archive, WCO visibility, admin restore, and physical DELETE block
    const targetQuote = await db.runAsRole(
      { role: 'authenticated', userId: fixtures.dentistA, commit: true },
      async (tx) => {
        const res = await tx.query<{ id: string; quote_number: string }>(
          `INSERT INTO public.quotes (clinic_id, patient_id, dentist_id)
           VALUES ($1, $2, $3)
           RETURNING id::text, quote_number`,
          [fixtures.clinicA, fixtures.patientA, fixtures.dentistA],
        );
        return res.rows[0]!;
      },
    );

    // Simultaneous mutation while archiving fails with 42501
    await expectPgError(
      () =>
        db.runAsRole(
          { role: 'authenticated', userId: fixtures.receptionistA },
          (tx) =>
            tx.query(
              `UPDATE public.quotes SET deleted_at = now(), notes = 'sneaky' WHERE id = $1`,
              [targetQuote.id],
            ),
        ),
      '42501',
    );

    // Pure archive by receptionistA passes PG 17 WCO_RLS_CONFLICT_CHECK and becomes immediately invisible
    const visibleAfterArchive = await db.runAsRole(
      { role: 'authenticated', userId: fixtures.receptionistA, commit: true },
      async (tx) => {
        const upd = await tx.query(
          `UPDATE public.quotes SET deleted_at = now() WHERE id = $1`,
          [targetQuote.id],
        );
        expect(upd.rowCount).toBe(1);

        await tx.query(
          `SELECT set_config('dentalcare.archiving_quote_active', 'on', true)`,
        );
        const sel = await tx.query(
          `SELECT id FROM public.quotes WHERE id = $1`,
          [targetQuote.id],
        );
        return sel.rows.length;
      },
    );
    expect(visibleAfterArchive).toBe(0);

    // Non-admin (dentistA) cannot see or restore archived quote (rowCount === 0)
    const dentistRestore = await db.runAsRole(
      { role: 'authenticated', userId: fixtures.dentistA, commit: true },
      (tx) =>
        tx.query(`UPDATE public.quotes SET deleted_at = NULL WHERE id = $1`, [
          targetQuote.id,
        ]),
    );
    expect(dentistRestore.rowCount).toBe(0);

    // adminA sees archived quote and restores it cleanly
    const adminArchivedList = await db.runAsRole(
      { role: 'authenticated', userId: fixtures.adminA },
      (tx) =>
        tx.query<{ id: string }>(
          `SELECT id::text FROM public.quotes WHERE id = $1 AND deleted_at IS NOT NULL`,
          [targetQuote.id],
        ),
    );
    expect(adminArchivedList.rows).toHaveLength(1);

    const adminRestore = await db.runAsRole(
      { role: 'authenticated', userId: fixtures.adminA, commit: true },
      (tx) =>
        tx.query(`UPDATE public.quotes SET deleted_at = NULL WHERE id = $1`, [
          targetQuote.id,
        ]),
    );
    expect(adminRestore.rowCount).toBe(1);

    // Quote belonging to archived parent patient cannot be restored (RLS USING filters it -> rowCount === 0)
    const archivedPatientQuote = await db.queryAsOwner<{ id: string }>(
      `INSERT INTO public.quotes (clinic_id, patient_id, dentist_id, deleted_at)
       VALUES ($1, $2, $3, now())
       RETURNING id::text`,
      [fixtures.clinicA, fixtures.patientAArchived, fixtures.dentistA],
    );
    const restoreOrphan = await db.runAsRole(
      { role: 'authenticated', userId: fixtures.adminA, commit: true },
      (tx) =>
        tx.query(`UPDATE public.quotes SET deleted_at = NULL WHERE id = $1`, [
          archivedPatientQuote.rows[0]!.id,
        ]),
    );
    expect(restoreOrphan.rowCount).toBe(0);

    // Physical DELETE forbidden with 42501 even for adminA on both quotes and quote_items
    await expectPgError(
      () =>
        db.runAsRole(
          { role: 'authenticated', userId: fixtures.adminA },
          (tx) =>
            tx.query(`DELETE FROM public.quotes WHERE id = $1`, [
              targetQuote.id,
            ]),
        ),
      '42501',
    );
    await expectPgError(
      () =>
        db.runAsRole(
          { role: 'authenticated', userId: fixtures.adminA },
          (tx) =>
            tx.query(`DELETE FROM public.quote_items WHERE quote_id = $1`, [
              targetQuote.id,
            ]),
        ),
      '42501',
    );
  });

  it('5. Executes the documented T-10 individual rollback in supabase/README.md cleanly in an isolated PGlite (PG 17) instance and re-applies cleanly', async () => {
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
        (f) => f <= '202612130001_quotes_rls.sql',
      )) {
        await isolatedDb.exec(readMigrationSql(filename));
      }

      // Extract rollback SQL block by migration filename without relying on section letters
      const readmePath = path.resolve(process.cwd(), 'supabase', 'README.md');
      const readme = readFileSync(readmePath, 'utf8');
      const sectionHeaderRegex =
        /### [A-Z]\) Revertir únicamente `202612130001_quotes_rls\.sql`[^\r\n]*/;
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

      // Verify all T-10 tables, constraints, and functions were removed cleanly
      const tblCheck = await isolatedDb.query<{
        quotes_tbl: string | null;
        quote_items_tbl: string | null;
        seq_tbl: string | null;
        quote_trans_tbl: string | null;
        item_trans_tbl: string | null;
        clinics_tbl: string | null;
        treatments_tbl: string | null;
        appointments_tbl: string | null;
      }>(
        `SELECT
           to_regclass('public.quotes')::text AS quotes_tbl,
           to_regclass('public.quote_items')::text AS quote_items_tbl,
           to_regclass('private.clinic_quote_sequences')::text AS seq_tbl,
           to_regclass('private.quote_archive_transitions')::text AS quote_trans_tbl,
           to_regclass('private.quote_item_archive_transitions')::text AS item_trans_tbl,
           to_regclass('public.clinics')::text AS clinics_tbl,
           to_regclass('public.treatments_catalog')::text AS treatments_tbl,
           to_regclass('public.appointments')::text AS appointments_tbl`,
      );
      expect(tblCheck.rows[0]).toEqual({
        quotes_tbl: null,
        quote_items_tbl: null,
        seq_tbl: null,
        quote_trans_tbl: null,
        item_trans_tbl: null,
        clinics_tbl: 'clinics',
        treatments_tbl: 'treatments_catalog',
        appointments_tbl: 'appointments',
      });

      const constraintCheck = await isolatedDb.query<{ conname: string }>(
        `SELECT conname FROM pg_constraint
         WHERE conname = 'treatments_catalog_clinic_id_id_unique'`,
      );
      expect(constraintCheck.rows).toHaveLength(0);

      const fnCheck = await isolatedDb.query<{ proname: string }>(
        `SELECT p.proname
         FROM pg_proc AS p
         JOIN pg_namespace AS n ON n.oid = p.pronamespace
         WHERE n.nspname = 'private'
           AND p.proname LIKE '%quote%'`,
      );
      expect(fnCheck.rows).toHaveLength(0);

      // Re-apply T-10 migration cleanly to confirm forward recovery
      await isolatedDb.exec(readMigrationSql('202612130001_quotes_rls.sql'));
      const afterReapply = await isolatedDb.query<{
        quotes_tbl: string | null;
        items_tbl: string | null;
      }>(
        `SELECT
           to_regclass('public.quotes')::text AS quotes_tbl,
           to_regclass('public.quote_items')::text AS items_tbl`,
      );
      expect(afterReapply.rows[0]).toEqual({
        quotes_tbl: 'quotes',
        items_tbl: 'quote_items',
      });
    } finally {
      await isolatedDb.close();
    }
  });

  it('6. Executes the documented full schema rollback in supabase/README.md cleanly in an isolated PGlite (PG 17) instance and re-applies all migrations cleanly (B-01 / R-12)', async () => {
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

      const migrationFiles = listMigrationFiles();
      for (const filename of migrationFiles) {
        await isolatedDb.exec(readMigrationSql(filename));
      }

      // Extract full schema rollback SQL block independently of section letter
      const readmePath = path.resolve(process.cwd(), 'supabase', 'README.md');
      const readme = readFileSync(readmePath, 'utf8');
      const sectionHeaderRegex =
        /### [A-Z]\) Revertir el esquema completo[^\r\n]*/;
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

      // Verify core tables and private schema were completely removed
      const cleanupCheck = await isolatedDb.query<{
        clinics_tbl: string | null;
        quotes_tbl: string | null;
        quote_items_tbl: string | null;
        seq_tbl: string | null;
        private_schema: string | null;
      }>(
        `SELECT
           to_regclass('public.clinics')::text AS clinics_tbl,
           to_regclass('public.quotes')::text AS quotes_tbl,
           to_regclass('public.quote_items')::text AS quote_items_tbl,
           to_regclass('private.clinic_quote_sequences')::text AS seq_tbl,
           (SELECT nspname FROM pg_namespace WHERE nspname = 'private') AS private_schema`,
      );
      expect(cleanupCheck.rows[0]).toEqual({
        clinics_tbl: null,
        quotes_tbl: null,
        quote_items_tbl: null,
        seq_tbl: null,
        private_schema: null,
      });

      // Re-apply ALL migrations from scratch to confirm clean full reconstruction
      for (const filename of migrationFiles) {
        await isolatedDb.exec(readMigrationSql(filename));
      }

      const rebuiltCheck = await isolatedDb.query<{
        clinics_tbl: string | null;
        quotes_tbl: string | null;
        quote_items_tbl: string | null;
        seq_tbl: string | null;
        private_schema: string | null;
      }>(
        `SELECT
           to_regclass('public.clinics')::text AS clinics_tbl,
           to_regclass('public.quotes')::text AS quotes_tbl,
           to_regclass('public.quote_items')::text AS quote_items_tbl,
           to_regclass('private.clinic_quote_sequences')::text AS seq_tbl,
           (SELECT nspname FROM pg_namespace WHERE nspname = 'private') AS private_schema`,
      );
      expect(rebuiltCheck.rows[0]).toEqual({
        clinics_tbl: 'clinics',
        quotes_tbl: 'quotes',
        quote_items_tbl: 'quote_items',
        seq_tbl: 'private.clinic_quote_sequences',
        private_schema: 'private',
      });
    } finally {
      await isolatedDb.close();
    }
  });
});
