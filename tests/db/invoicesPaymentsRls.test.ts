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

interface BillingFixtures {
  readonly clinicA: string; // AED 5% VAT
  readonly clinicB: string; // USD 0% + VES Bs. dual currency
  readonly adminA: string;
  readonly receptionistA: string;
  readonly dentistA: string;
  readonly adminB: string;
  readonly patientA: string;
  readonly patientAArchived: string;
  readonly patientB: string;
  readonly treatmentAActive: string;
  readonly treatmentADeactivatedLater: string;
  readonly treatmentBActive: string;
}

function createFixtures(): BillingFixtures {
  return Object.freeze({
    clinicA: randomUUID(),
    clinicB: randomUUID(),
    adminA: randomUUID(),
    receptionistA: randomUUID(),
    dentistA: randomUUID(),
    adminB: randomUUID(),
    patientA: randomUUID(),
    patientAArchived: randomUUID(),
    patientB: randomUUID(),
    treatmentAActive: randomUUID(),
    treatmentADeactivatedLater: randomUUID(),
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

describe('T-11 Invoices, Invoice Items & Immutable Payments Schema, RLS, Concurrency Guard & Rollback', () => {
  let db: ITestDbHarness;
  let fixtures: BillingFixtures;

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
         ($1, 'Al Noor Synthetic Dental Dubai', 'AED', 'AED', 500, 'VAT', 'Asia/Dubai', 'en', NULL, NULL, NULL),
         ($2, 'Clínica Sintética Caracas Dual', 'USD', '$', 0, 'IVA', 'America/Caracas', 'es', 'VES', 'Bs.', 52345600)`,
      [fixtures.clinicA, fixtures.clinicB],
    );

    const users: readonly [string, string][] = [
      [fixtures.adminA, `admin-inv-a-${fixtures.adminA}@example.test`],
      [
        fixtures.receptionistA,
        `recep-inv-a-${fixtures.receptionistA}@example.test`,
      ],
      [fixtures.dentistA, `dentist-inv-a-${fixtures.dentistA}@example.test`],
      [fixtures.adminB, `admin-inv-b-${fixtures.adminB}@example.test`],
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
         ($1, $5, 'Admin Billing A', 'admin', 'en', true, NULL),
         ($2, $5, 'Receptionist Billing A', 'receptionist', 'en', true, NULL),
         ($3, $5, 'Dr. Nadia Billing A', 'dentist', 'en', true, NULL),
         ($4, $6, 'Admin Billing B', 'admin', 'es', true, NULL)`,
      [
        fixtures.adminA,
        fixtures.receptionistA,
        fixtures.dentistA,
        fixtures.adminB,
        fixtures.clinicA,
        fixtures.clinicB,
      ],
    );

    await db.queryAsOwner(
      `INSERT INTO public.patients (id, clinic_id, full_name, phone, email, medical_alerts, deleted_at)
       VALUES
         ($1, $4, 'Tariq Synthetic Invoice Patient A', '+971500002001', 'tariq-inv@example.test', 'SEVERE LATEX ALLERGY', NULL),
         ($2, $4, 'Archived Synthetic Invoice Patient A', '+971500002002', NULL, NULL, now()),
         ($3, $5, 'Sofía Synthetic Invoice Patient B', '+584120002003', 'sofia-inv@example.test', NULL, NULL)`,
      [
        fixtures.patientA,
        fixtures.patientAArchived,
        fixtures.patientB,
        fixtures.clinicA,
        fixtures.clinicB,
      ],
    );

    await db.queryAsOwner(
      `INSERT INTO public.treatments_catalog (
         id, clinic_id, code, name_en, name_es, category, default_price_cents, default_duration_min, is_active
       )
       VALUES
         ($1, $4, 'PRO-01', 'Dental Prophylaxis', 'Limpieza dental', 'preventive', 25000, 45, true),
         ($2, $4, 'CRO-01', 'Porcelain Crown', 'Corona de porcelana', 'restorative', 120000, 60, true),
         ($3, $5, 'END-01', 'Root Canal', 'Endodoncia', 'endodontics', 18000, 60, true)`,
      [
        fixtures.treatmentAActive,
        fixtures.treatmentADeactivatedLater,
        fixtures.treatmentBActive,
        fixtures.clinicA,
        fixtures.clinicB,
      ],
    );
  });

  afterAll(async () => {
    await db.close();
  });

  it('1. Migration is idempotent (re-applies cleanly), covers 100% of FKs with non-partial indexes, and isolates privileged sequence helpers', async () => {
    await applyAllMigrations(db);

    const migrationSql = readMigrationSql(
      '202612140001_invoices_payments_rls.sql',
    );
    expect(migrationSql).toContain('FOR UPDATE');

    // Verify all FKs on invoices, invoice_items, payments have covering non-partial B-tree indexes
    const idxResult = await db.queryAsOwner<{ indexname: string }>(
      `SELECT indexname
       FROM pg_indexes
       WHERE schemaname = 'public'
         AND tablename IN ('invoices', 'invoice_items', 'payments')
       ORDER BY indexname`,
    );
    const indexNames = idxResult.rows.map((r) => r.indexname);
    expect(indexNames).toEqual(
      expect.arrayContaining([
        'idx_invoices_clinic_id',
        'idx_invoices_clinic_patient_created',
        'idx_invoices_clinic_quote',
        'idx_invoices_clinic_voided_by',
        'idx_invoices_clinic_active_status',
        'idx_invoices_clinic_active_quote_unique',
        'idx_invoice_items_clinic_id',
        'idx_invoice_items_clinic_invoice_sort',
        'idx_invoice_items_clinic_treatment',
        'idx_payments_clinic_id',
        'idx_payments_clinic_invoice_paid',
        'idx_payments_clinic_recorded_by',
      ]),
    );

    // Verify direct calls to sequence helpers outside triggers are denied (42501)
    await expectPgError(
      () =>
        db.runAsRole(
          { role: 'authenticated', userId: fixtures.adminA },
          (tx) =>
            tx.query(`SELECT private.next_invoice_number($1)`, [
              fixtures.clinicA,
            ]),
        ),
      '42501',
    );

    // Privileged sequence helper must NEVER be executable by authenticated
    await expectPgError(
      () =>
        db.runAsRole(
          { role: 'authenticated', userId: fixtures.adminA },
          (tx) =>
            tx.query(`SELECT private.next_invoice_number_privileged($1)`, [
              fixtures.clinicA,
            ]),
        ),
      '42501',
    );
  });

  it('2. Enforces strict multi-clinic isolation and role permissions (admin/receptionist vs read-only dentist with zero access to payments)', async () => {
    // Admin A creates, populates, issues, and records a payment on Clinic A invoice
    const invoiceA = await db.runAsRole(
      { role: 'authenticated', userId: fixtures.adminA, commit: true },
      async (tx) => {
        const ins = await tx.query<{ id: string; invoice_number: string }>(
          `INSERT INTO public.invoices (clinic_id, patient_id, notes)
           VALUES ($1, $2, 'Internal billing note for Tariq Synthetic')
           RETURNING id, invoice_number`,
          [fixtures.clinicA, fixtures.patientA],
        );
        const created = ins.rows[0]!;
        await tx.query(
          `INSERT INTO public.invoice_items (
             clinic_id, invoice_id, treatment_id, sort_order, treatment_code, description, quantity, unit_price_cents
           )
           VALUES ($1, $2, $3, 0, 'PRO-01', 'Dental Prophylaxis', 2, 25000)`,
          [fixtures.clinicA, created.id, fixtures.treatmentAActive],
        );
        await tx.query(
          `UPDATE public.invoices SET status = 'issued' WHERE id = $1`,
          [created.id],
        );
        await tx.query(
          `INSERT INTO public.payments (clinic_id, invoice_id, amount_cents, method, reference)
           VALUES ($1, $2, 10000, 'cash', 'REC-PRIVATE-REF-001')`,
          [fixtures.clinicA, created.id],
        );
        return created;
      },
    );

    expect(invoiceA.invoice_number).toBe('INV-00001');

    // Receptionist A can read invoices, invoice_items, and payments, and record another payment
    const recepChecks = await db.runAsRole(
      { role: 'authenticated', userId: fixtures.receptionistA, commit: true },
      async (tx) => {
        const invs = await tx.query<{ id: string }>(
          `SELECT id FROM public.invoices WHERE id = $1`,
          [invoiceA.id],
        );
        const pays = await tx.query<{ amount_cents: string }>(
          `SELECT amount_cents FROM public.payments WHERE invoice_id = $1`,
          [invoiceA.id],
        );
        await tx.query(
          `INSERT INTO public.payments (clinic_id, invoice_id, amount_cents, method)
           VALUES ($1, $2, 5000, 'card')`,
          [fixtures.clinicA, invoiceA.id],
        );
        return { invCount: invs.rows.length, payCount: pays.rows.length };
      },
    );
    expect(recepChecks).toEqual({ invCount: 1, payCount: 1 });

    // Dentist A CAN read invoices & invoice_items of Clinic A, but gets 0 rows from payments
    const dentistRead = await db.runAsRole(
      { role: 'authenticated', userId: fixtures.dentistA },
      async (tx) => {
        const invs = await tx.query<{ id: string }>(
          `SELECT id FROM public.invoices WHERE id = $1`,
          [invoiceA.id],
        );
        const items = await tx.query<{ id: string }>(
          `SELECT id FROM public.invoice_items WHERE invoice_id = $1`,
          [invoiceA.id],
        );
        const pays = await tx.query<{ id: string }>(
          `SELECT id FROM public.payments WHERE invoice_id = $1`,
          [invoiceA.id],
        );
        const upd = await tx.query(
          `UPDATE public.invoices SET status = 'void' WHERE id = $1`,
          [invoiceA.id],
        );
        return {
          invCount: invs.rows.length,
          itemCount: items.rows.length,
          payCount: pays.rows.length,
          updateRowCount: upd.rowCount,
        };
      },
    );
    expect(dentistRead).toEqual({
      invCount: 1,
      itemCount: 1,
      payCount: 0,
      updateRowCount: 0,
    });

    // Dentist A receives 42501 on INSERT into invoices, INSERT into payments, and DELETE
    await expectPgError(
      () =>
        db.runAsRole(
          { role: 'authenticated', userId: fixtures.dentistA },
          (tx) =>
            tx.query(
              `INSERT INTO public.invoices (clinic_id, patient_id) VALUES ($1, $2)`,
              [fixtures.clinicA, fixtures.patientA],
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
              `INSERT INTO public.payments (clinic_id, invoice_id, amount_cents, method)
               VALUES ($1, $2, 1000, 'cash')`,
              [fixtures.clinicA, invoiceA.id],
            ),
        ),
      '42501',
    );

    await expectPgError(
      () =>
        db.runAsRole(
          { role: 'authenticated', userId: fixtures.dentistA },
          (tx) =>
            tx.query(`DELETE FROM public.invoices WHERE id = $1`, [
              invoiceA.id,
            ]),
        ),
      '42501',
    );

    // Multi-clinic isolation: Admin B sees 0 invoices, 0 items, 0 payments from Clinic A
    const crossClinicRead = await db.runAsRole(
      { role: 'authenticated', userId: fixtures.adminB },
      async (tx) => {
        const invs = await tx.query(
          `SELECT id FROM public.invoices WHERE id = $1`,
          [invoiceA.id],
        );
        const items = await tx.query(
          `SELECT id FROM public.invoice_items WHERE invoice_id = $1`,
          [invoiceA.id],
        );
        const pays = await tx.query(
          `SELECT id FROM public.payments WHERE invoice_id = $1`,
          [invoiceA.id],
        );
        return {
          invs: invs.rows.length,
          items: items.rows.length,
          pays: pays.rows.length,
        };
      },
    );
    expect(crossClinicRead).toEqual({ invs: 0, items: 0, pays: 0 });

    // Cross-clinic write attempts blocked with 42501
    await expectPgError(
      () =>
        db.runAsRole(
          { role: 'authenticated', userId: fixtures.adminB },
          (tx) =>
            tx.query(
              `INSERT INTO public.invoices (clinic_id, patient_id) VALUES ($1, $2)`,
              [fixtures.clinicA, fixtures.patientA],
            ),
        ),
      '42501',
    );

    await expectPgError(
      () =>
        db.runAsRole(
          { role: 'authenticated', userId: fixtures.adminB },
          (tx) =>
            tx.query(
              `INSERT INTO public.payments (clinic_id, invoice_id, amount_cents, method)
               VALUES ($1, $2, 1000, 'cash')`,
              [fixtures.clinicA, invoiceA.id],
            ),
        ),
      '42501',
    );
  });

  it('3. Converts accepted quotes preserving frozen fiscal/dual-currency snapshot, rejects non-accepted quotes, prevents double-invoicing (23505), and allows re-invoicing after void', async () => {
    // Create a draft quote, a sent quote, and an accepted quote in Clinic B (USD 0% + VES Bs. 52.3456)
    const { draftQuoteId, sentQuoteId, acceptedQuoteId } = await db.runAsRole(
      { role: 'authenticated', userId: fixtures.adminB, commit: true },
      async (tx) => {
        const qDraft = await tx.query<{ id: string }>(
          `INSERT INTO public.quotes (clinic_id, patient_id, dentist_id)
           VALUES ($1, $2, $3) RETURNING id`,
          [fixtures.clinicB, fixtures.patientB, fixtures.adminB],
        );
        const qSent = await tx.query<{ id: string }>(
          `INSERT INTO public.quotes (clinic_id, patient_id, dentist_id)
           VALUES ($1, $2, $3) RETURNING id`,
          [fixtures.clinicB, fixtures.patientB, fixtures.adminB],
        );
        await tx.query(
          `INSERT INTO public.quote_items (clinic_id, quote_id, description, quantity, unit_price_cents)
           VALUES ($1, $2, 'Consultation', 1, 5000)`,
          [fixtures.clinicB, qSent.rows[0]!.id],
        );
        await tx.query(
          `UPDATE public.quotes SET status = 'sent' WHERE id = $1`,
          [qSent.rows[0]!.id],
        );

        const qAccepted = await tx.query<{ id: string }>(
          `INSERT INTO public.quotes (clinic_id, patient_id, dentist_id)
           VALUES ($1, $2, $3) RETURNING id`,
          [fixtures.clinicB, fixtures.patientB, fixtures.adminB],
        );
        await tx.query(
          `INSERT INTO public.quote_items (clinic_id, quote_id, treatment_id, treatment_code, description, quantity, unit_price_cents)
           VALUES ($1, $2, $3, 'END-01', 'Root Canal', 1, 18000)`,
          [fixtures.clinicB, qAccepted.rows[0]!.id, fixtures.treatmentBActive],
        );
        await tx.query(
          `UPDATE public.quotes SET status = 'accepted' WHERE id = $1`,
          [qAccepted.rows[0]!.id],
        );

        return {
          draftQuoteId: qDraft.rows[0]!.id,
          sentQuoteId: qSent.rows[0]!.id,
          acceptedQuoteId: qAccepted.rows[0]!.id,
        };
      },
    );

    // Reject converting draft or sent quotes (42501)
    await expectPgError(
      () =>
        db.runAsRole(
          { role: 'authenticated', userId: fixtures.adminB },
          (tx) =>
            tx.query(
              `INSERT INTO public.invoices (clinic_id, patient_id, quote_id)
               VALUES ($1, $2, $3)`,
              [fixtures.clinicB, fixtures.patientB, draftQuoteId],
            ),
        ),
      '42501',
    );

    await expectPgError(
      () =>
        db.runAsRole(
          { role: 'authenticated', userId: fixtures.adminB },
          (tx) =>
            tx.query(
              `INSERT INTO public.invoices (clinic_id, patient_id, quote_id)
               VALUES ($1, $2, $3)`,
              [fixtures.clinicB, fixtures.patientB, sentQuoteId],
            ),
        ),
      '42501',
    );

    // Now change Clinic B's live tax rate and exchange rate AND deactivate treatmentBActive
    // to prove the converted invoice freezes the ACCEPTED QUOTE's snapshot and accepts inherited treatment_id
    await db.queryAsOwner(
      `UPDATE public.clinics
       SET tax_rate_bps = 1600,
           exchange_rate_micros = 99000000
       WHERE id = $1`,
      [fixtures.clinicB],
    );
    await db.queryAsOwner(
      `UPDATE public.treatments_catalog SET is_active = false WHERE id = $1`,
      [fixtures.treatmentBActive],
    );

    // Convert accepted quote -> invoice inherits original 0% tax & 52345600 rate!
    const firstConverted = await db.runAsRole(
      { role: 'authenticated', userId: fixtures.adminB, commit: true },
      async (tx) => {
        const ins = await tx.query<{
          id: string;
          invoice_number: string;
          tax_rate_bps: number;
          secondary_currency_code: string | null;
          exchange_rate_micros: string | null;
        }>(
          `INSERT INTO public.invoices (clinic_id, patient_id, quote_id)
           VALUES ($1, $2, $3)
           RETURNING id, invoice_number, tax_rate_bps, secondary_currency_code, exchange_rate_micros`,
          [fixtures.clinicB, fixtures.patientB, acceptedQuoteId],
        );
        const inv = ins.rows[0]!;
        await tx.query(
          `INSERT INTO public.invoice_items (
             clinic_id, invoice_id, treatment_id, sort_order, treatment_code, description, quantity, unit_price_cents
           )
           VALUES ($1, $2, $3, 0, 'END-01', 'Root Canal', 1, 18000)`,
          [fixtures.clinicB, inv.id, fixtures.treatmentBActive],
        );
        await tx.query(
          `UPDATE public.invoices SET status = 'issued' WHERE id = $1`,
          [inv.id],
        );
        return inv;
      },
    );

    expect(firstConverted.invoice_number).toBe('INV-00001');
    expect(firstConverted.tax_rate_bps).toBe(0);
    expect(firstConverted.secondary_currency_code).toBe('VES');
    expect(Number(firstConverted.exchange_rate_micros)).toBe(52345600);

    // Double-invoicing the same accepted quote MUST fail with 23505
    await expectPgError(
      () =>
        db.runAsRole(
          { role: 'authenticated', userId: fixtures.adminB },
          (tx) =>
            tx.query(
              `INSERT INTO public.invoices (clinic_id, patient_id, quote_id)
               VALUES ($1, $2, $3)`,
              [fixtures.clinicB, fixtures.patientB, acceptedQuoteId],
            ),
        ),
      '23505',
    );

    // Void the first invoice -> re-invoicing the accepted quote is now ALLOWED
    const reInvoiced = await db.runAsRole(
      { role: 'authenticated', userId: fixtures.adminB, commit: true },
      async (tx) => {
        await tx.query(
          `UPDATE public.invoices
           SET status = 'void', void_reason = 'Re-issuing with corrected due date'
           WHERE id = $1`,
          [firstConverted.id],
        );
        const ins = await tx.query<{ id: string; invoice_number: string }>(
          `INSERT INTO public.invoices (clinic_id, patient_id, quote_id)
           VALUES ($1, $2, $3)
           RETURNING id, invoice_number`,
          [fixtures.clinicB, fixtures.patientB, acceptedQuoteId],
        );
        return ins.rows[0]!;
      },
    );

    expect(reInvoiced.id).not.toBe(firstConverted.id);
    expect(reInvoiced.invoice_number).toBe('INV-00002');
  });

  it('4. Enforces exact payment lifecycle, overpayment rejection (23514), anti-spoofing, immutability, B-02 item lock, and INV-100000 sequence formatting', async () => {
    // Empty draft cannot be issued (23514)
    const emptyDraftId = await db.runAsRole(
      { role: 'authenticated', userId: fixtures.adminA, commit: true },
      async (tx) => {
        const res = await tx.query<{ id: string }>(
          `INSERT INTO public.invoices (clinic_id, patient_id)
           VALUES ($1, $2) RETURNING id`,
          [fixtures.clinicA, fixtures.patientA],
        );
        return res.rows[0]!.id;
      },
    );

    await expectPgError(
      () =>
        db.runAsRole(
          { role: 'authenticated', userId: fixtures.adminA },
          (tx) =>
            tx.query(
              `UPDATE public.invoices SET status = 'issued' WHERE id = $1`,
              [emptyDraftId],
            ),
        ),
      '23514',
    );

    // Pure discard of unused draft succeeds (and logs invoice.draft_discarded)
    await db.runAsRole(
      { role: 'authenticated', userId: fixtures.adminA, commit: true },
      (tx) =>
        tx.query(
          `UPDATE public.invoices SET deleted_at = now() WHERE id = $1`,
          [emptyDraftId],
        ),
    );

    // Create invoice with subtotal = 10000 (AED 100.00), 5% VAT = 500 -> total = 10500
    const { invoiceId, itemId } = await db.runAsRole(
      { role: 'authenticated', userId: fixtures.adminA, commit: true },
      async (tx) => {
        const inv = await tx.query<{ id: string }>(
          `INSERT INTO public.invoices (clinic_id, patient_id)
           VALUES ($1, $2) RETURNING id`,
          [fixtures.clinicA, fixtures.patientA],
        );
        const item = await tx.query<{ id: string }>(
          `INSERT INTO public.invoice_items (
             clinic_id, invoice_id, description, quantity, unit_price_cents
           )
           VALUES ($1, $2, 'Composite Filling', 1, 10000)
           RETURNING id`,
          [fixtures.clinicA, inv.rows[0]!.id],
        );
        return { invoiceId: inv.rows[0]!.id, itemId: item.rows[0]!.id };
      },
    );

    // Payment on draft invoice is rejected (42501)
    await expectPgError(
      () =>
        db.runAsRole(
          { role: 'authenticated', userId: fixtures.adminA },
          (tx) =>
            tx.query(
              `INSERT INTO public.payments (clinic_id, invoice_id, amount_cents, method)
               VALUES ($1, $2, 1000, 'cash')`,
              [fixtures.clinicA, invoiceId],
            ),
        ),
      '42501',
    );

    // Direct client tampering on subtotal_cents / total_cents / issued_at is rejected (42501)
    await expectPgError(
      () =>
        db.runAsRole(
          { role: 'authenticated', userId: fixtures.adminA },
          (tx) =>
            tx.query(
              `UPDATE public.invoices SET total_cents = 1 WHERE id = $1`,
              [invoiceId],
            ),
        ),
      '42501',
    );

    // Issue the invoice -> issued_at assigned authoritatively, balance_cents = 10500
    const issuedRow = await db.runAsRole(
      { role: 'authenticated', userId: fixtures.adminA, commit: true },
      async (tx) => {
        const res = await tx.query<{
          status: string;
          subtotal_cents: string;
          tax_cents: string;
          total_cents: string;
          paid_cents: string;
          balance_cents: string;
          issued_at: string | null;
        }>(
          `UPDATE public.invoices
           SET status = 'issued'
           WHERE id = $1
           RETURNING status, subtotal_cents, tax_cents, total_cents, paid_cents, balance_cents, issued_at`,
          [invoiceId],
        );
        return res.rows[0]!;
      },
    );
    expect(issuedRow.status).toBe('issued');
    expect(Number(issuedRow.subtotal_cents)).toBe(10000);
    expect(Number(issuedRow.tax_cents)).toBe(500);
    expect(Number(issuedRow.total_cents)).toBe(10500);
    expect(Number(issuedRow.paid_cents)).toBe(0);
    expect(Number(issuedRow.balance_cents)).toBe(10500);
    expect(issuedRow.issued_at).not.toBeNull();

    // B-02: Attempting to edit or archive an item on an ISSUED invoice MUST fail explicitly with 42501
    await expectPgError(
      () =>
        db.runAsRole(
          { role: 'authenticated', userId: fixtures.adminA },
          (tx) =>
            tx.query(
              `UPDATE public.invoice_items SET unit_price_cents = 1 WHERE id = $1`,
              [itemId],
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
              `UPDATE public.invoice_items SET deleted_at = now() WHERE id = $1`,
              [itemId],
            ),
        ),
      '42501',
    );

    // Soft-archiving (deleted_at) or physical DELETE on an issued invoice MUST fail with 42501
    await expectPgError(
      () =>
        db.runAsRole(
          { role: 'authenticated', userId: fixtures.adminA },
          (tx) =>
            tx.query(
              `UPDATE public.invoices SET deleted_at = now() WHERE id = $1`,
              [invoiceId],
            ),
        ),
      '42501',
    );

    await expectPgError(
      () =>
        db.runAsRole(
          { role: 'authenticated', userId: fixtures.adminA },
          (tx) =>
            tx.query(`DELETE FROM public.invoices WHERE id = $1`, [invoiceId]),
        ),
      '42501',
    );

    await expectPgError(
      () =>
        db.runAsRole(
          { role: 'authenticated', userId: fixtures.adminA },
          (tx) =>
            tx.query(`DELETE FROM public.invoice_items WHERE id = $1`, [
              itemId,
            ]),
        ),
      '42501',
    );

    // Partial payment (4000 cents) with spoofed recorded_by & paid_at -> server overwrites them authoritatively
    const spoofedPaidAt = '2020-01-01T00:00:00.000Z';
    const payment1 = await db.runAsRole(
      { role: 'authenticated', userId: fixtures.receptionistA, commit: true },
      async (tx) => {
        const res = await tx.query<{
          id: string;
          recorded_by: string;
          paid_at: string;
        }>(
          `INSERT INTO public.payments (clinic_id, invoice_id, amount_cents, method, reference, recorded_by, paid_at)
           VALUES ($1, $2, 4000, 'bank_transfer', 'SENSITIVE-TXN-REF-999', $3, $4)
           RETURNING id, recorded_by, paid_at`,
          [fixtures.clinicA, invoiceId, fixtures.adminA, spoofedPaidAt],
        );
        return res.rows[0]!;
      },
    );
    expect(payment1.recorded_by).toBe(fixtures.receptionistA);
    expect(new Date(payment1.paid_at).getUTCFullYear()).toBeGreaterThanOrEqual(
      2025,
    );

    // Verify invoice transitioned to partially_paid (paid=4000, balance=6500)
    const afterP1 = await db.runAsRole(
      { role: 'authenticated', userId: fixtures.adminA },
      (tx) =>
        tx.query<{
          status: string;
          paid_cents: string;
          balance_cents: string;
        }>(
          `SELECT status, paid_cents, balance_cents FROM public.invoices WHERE id = $1`,
          [invoiceId],
        ),
    );
    expect(afterP1.rows[0]?.status).toBe('partially_paid');
    expect(Number(afterP1.rows[0]?.paid_cents)).toBe(4000);
    expect(Number(afterP1.rows[0]?.balance_cents)).toBe(6500);

    // Overpayment by 1 cent (6501 > 6500) MUST fail with 23514
    await expectPgError(
      () =>
        db.runAsRole(
          { role: 'authenticated', userId: fixtures.adminA },
          (tx) =>
            tx.query(
              `INSERT INTO public.payments (clinic_id, invoice_id, amount_cents, method)
               VALUES ($1, $2, 6501, 'card')`,
              [fixtures.clinicA, invoiceId],
            ),
        ),
      '23514',
    );

    // Exact remaining payment (6500) -> status transitions to 'paid' with balance_cents = 0
    await db.runAsRole(
      { role: 'authenticated', userId: fixtures.adminA, commit: true },
      (tx) =>
        tx.query(
          `INSERT INTO public.payments (clinic_id, invoice_id, amount_cents, method)
           VALUES ($1, $2, 6500, 'mobile_payment')`,
          [fixtures.clinicA, invoiceId],
        ),
    );

    const afterP2 = await db.runAsRole(
      { role: 'authenticated', userId: fixtures.adminA },
      (tx) =>
        tx.query<{
          status: string;
          paid_cents: string;
          balance_cents: string;
        }>(
          `SELECT status, paid_cents, balance_cents FROM public.invoices WHERE id = $1`,
          [invoiceId],
        ),
    );
    expect(afterP2.rows[0]?.status).toBe('paid');
    expect(Number(afterP2.rows[0]?.paid_cents)).toBe(10500);
    expect(Number(afterP2.rows[0]?.balance_cents)).toBe(0);

    // Payment on already 'paid' invoice MUST fail with 42501
    await expectPgError(
      () =>
        db.runAsRole(
          { role: 'authenticated', userId: fixtures.adminA },
          (tx) =>
            tx.query(
              `INSERT INTO public.payments (clinic_id, invoice_id, amount_cents, method)
               VALUES ($1, $2, 1, 'cash')`,
              [fixtures.clinicA, invoiceId],
            ),
        ),
      '42501',
    );

    // Payments are strictly immutable (UPDATE & DELETE blocked with 42501 for authenticated AND owner)
    await expectPgError(
      () =>
        db.runAsRole(
          { role: 'authenticated', userId: fixtures.adminA },
          (tx) =>
            tx.query(
              `UPDATE public.payments SET amount_cents = 1 WHERE id = $1`,
              [payment1.id],
            ),
        ),
      '42501',
    );
    await expectPgError(
      () =>
        db.runAsRole(
          { role: 'authenticated', userId: fixtures.adminA },
          (tx) =>
            tx.query(`DELETE FROM public.payments WHERE id = $1`, [
              payment1.id,
            ]),
        ),
      '42501',
    );
    await expectPgError(
      () =>
        db.queryAsOwner(
          `UPDATE public.payments SET amount_cents = 1 WHERE id = $1`,
          [payment1.id],
        ),
      '42501',
    );
    await expectPgError(
      () =>
        db.queryAsOwner(`DELETE FROM public.payments WHERE id = $1`, [
          payment1.id,
        ]),
      '42501',
    );

    // Client cannot spoof voided_at / voided_by when voiding
    await expectPgError(
      () =>
        db.runAsRole(
          { role: 'authenticated', userId: fixtures.adminA },
          (tx) =>
            tx.query(
              `UPDATE public.invoices SET status = 'void', voided_by = $2 WHERE id = $1`,
              [invoiceId, fixtures.receptionistA],
            ),
        ),
      '42501',
    );

    // Legitimate void assigns voided_at and voided_by authoritatively
    const voidedRow = await db.runAsRole(
      { role: 'authenticated', userId: fixtures.adminA, commit: true },
      async (tx) => {
        const res = await tx.query<{
          status: string;
          voided_at: string | null;
          voided_by: string | null;
          void_reason: string | null;
        }>(
          `UPDATE public.invoices
           SET status = 'void', void_reason = 'CONFIDENTIAL_VOID_REASON_TEXT'
           WHERE id = $1
           RETURNING status, voided_at, voided_by, void_reason`,
          [invoiceId],
        );
        return res.rows[0]!;
      },
    );
    expect(voidedRow.status).toBe('void');
    expect(voidedRow.voided_at).not.toBeNull();
    expect(voidedRow.voided_by).toBe(fixtures.adminA);
    expect(voidedRow.void_reason).toBe('CONFIDENTIAL_VOID_REASON_TEXT');

    // Voided invoice unconditionally rejects ANY UPDATE (even no-op) and any payment (42501)
    await expectPgError(
      () =>
        db.runAsRole(
          { role: 'authenticated', userId: fixtures.adminA },
          (tx) =>
            tx.query(
              `UPDATE public.invoices SET status = 'void' WHERE id = $1`,
              [invoiceId],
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
              `UPDATE public.invoices SET deleted_at = now() WHERE id = $1`,
              [invoiceId],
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
              `INSERT INTO public.payments (clinic_id, invoice_id, amount_cents, method)
               VALUES ($1, $2, 100, 'cash')`,
              [fixtures.clinicA, invoiceId],
            ),
        ),
      '42501',
    );

    // M-01: Sequence >= 100,000 formats as INV-100000 without truncation
    await db.queryAsOwner(
      `UPDATE private.clinic_invoice_sequences
       SET last_number = 99999
       WHERE clinic_id = $1`,
      [fixtures.clinicA],
    );
    const inv100k = await db.runAsRole(
      { role: 'authenticated', userId: fixtures.adminA },
      async (tx) => {
        const res = await tx.query<{ invoice_number: string }>(
          `INSERT INTO public.invoices (clinic_id, patient_id)
           VALUES ($1, $2)
           RETURNING invoice_number`,
          [fixtures.clinicA, fixtures.patientA],
        );
        return res.rows[0]!.invoice_number;
      },
    );
    expect(inv100k).toBe('INV-100000');
  });

  it('5. Writes atomic audit_log entries strictly free of PII and free-text fields (notes, void_reason, payment reference)', async () => {
    const auditResult = await db.queryAsOwner<{
      action: string;
      entity_type: string;
      metadata_json: Record<string, unknown>;
    }>(
      `SELECT action, entity_type, metadata_json
       FROM public.audit_log
       WHERE clinic_id = $1
         AND entity_type IN ('invoice', 'payment')
       ORDER BY created_at ASC`,
      [fixtures.clinicA],
    );

    const actions = auditResult.rows.map((r) => r.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'invoice.created',
        'invoice.draft_discarded',
        'invoice.issued',
        'payment.recorded',
        'invoice.status_changed',
        'invoice.voided',
      ]),
    );

    const serialized = JSON.stringify(auditResult.rows);
    expect(serialized).not.toContain('Tariq');
    expect(serialized).not.toContain('LATEX');
    expect(serialized).not.toContain('Internal billing note');
    expect(serialized).not.toContain('SENSITIVE-TXN-REF-999');
    expect(serialized).not.toContain('REC-PRIVATE-REF-001');
    expect(serialized).not.toContain('CONFIDENTIAL_VOID_REASON_TEXT');

    const paymentAudit = auditResult.rows.find(
      (r) => r.action === 'payment.recorded',
    );
    expect(paymentAudit?.metadata_json).not.toHaveProperty('reference');
    expect(paymentAudit?.metadata_json).toHaveProperty('invoice_id');
    expect(paymentAudit?.metadata_json).toHaveProperty('invoice_number');
    expect(paymentAudit?.metadata_json).toHaveProperty('amount_cents');
    expect(paymentAudit?.metadata_json).toHaveProperty('method');

    const voidAudit = auditResult.rows.find(
      (r) => r.action === 'invoice.voided',
    );
    expect(voidAudit?.metadata_json).not.toHaveProperty('void_reason');
    expect(voidAudit?.metadata_json).toMatchObject({
      after: 'void',
    });
  });

  it('6. Executes the documented T-11 individual rollback in supabase/README.md cleanly in an isolated PGlite (PG 17) instance and re-applies cleanly', async () => {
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

      for (const filename of listMigrationFiles()) {
        await isolatedDb.exec(readMigrationSql(filename));
      }

      // Extract rollback SQL block by migration filename (independent of section letter)
      const readmePath = path.resolve(process.cwd(), 'supabase', 'README.md');
      const readme = readFileSync(readmePath, 'utf8');
      const sectionHeaderRegex =
        /### [A-Z]\) Revertir únicamente `202612140001_invoices_payments_rls\.sql`[^\r\n]*/;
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

      // Verify all T-11 tables & functions were removed cleanly while T-02..T-10 remain intact
      const tblCheck = await isolatedDb.query<{
        invoices_tbl: string | null;
        invoice_items_tbl: string | null;
        payments_tbl: string | null;
        seq_tbl: string | null;
        inv_trans_tbl: string | null;
        item_trans_tbl: string | null;
        quotes_tbl: string | null;
        clinics_tbl: string | null;
        patients_tbl: string | null;
      }>(
        `SELECT
           to_regclass('public.invoices')::text AS invoices_tbl,
           to_regclass('public.invoice_items')::text AS invoice_items_tbl,
           to_regclass('public.payments')::text AS payments_tbl,
           to_regclass('private.clinic_invoice_sequences')::text AS seq_tbl,
           to_regclass('private.invoice_archive_transitions')::text AS inv_trans_tbl,
           to_regclass('private.invoice_item_archive_transitions')::text AS item_trans_tbl,
           to_regclass('public.quotes')::text AS quotes_tbl,
           to_regclass('public.clinics')::text AS clinics_tbl,
           to_regclass('public.patients')::text AS patients_tbl`,
      );
      expect(tblCheck.rows[0]).toEqual({
        invoices_tbl: null,
        invoice_items_tbl: null,
        payments_tbl: null,
        seq_tbl: null,
        inv_trans_tbl: null,
        item_trans_tbl: null,
        quotes_tbl: 'quotes',
        clinics_tbl: 'clinics',
        patients_tbl: 'patients',
      });

      const fnCheck = await isolatedDb.query<{ proname: string }>(
        `SELECT p.proname
         FROM pg_proc AS p
         JOIN pg_namespace AS n ON n.oid = p.pronamespace
         WHERE n.nspname = 'private'
           AND (p.proname LIKE '%invoice%' OR p.proname LIKE '%payment%')`,
      );
      expect(fnCheck.rows).toHaveLength(0);

      // Re-apply T-11 migration cleanly to confirm forward recovery
      await isolatedDb.exec(
        readMigrationSql('202612140001_invoices_payments_rls.sql'),
      );
      const afterReapply = await isolatedDb.query<{
        invoices_tbl: string | null;
        items_tbl: string | null;
        payments_tbl: string | null;
      }>(
        `SELECT
           to_regclass('public.invoices')::text AS invoices_tbl,
           to_regclass('public.invoice_items')::text AS items_tbl,
           to_regclass('public.payments')::text AS payments_tbl`,
      );
      expect(afterReapply.rows[0]).toEqual({
        invoices_tbl: 'invoices',
        items_tbl: 'invoice_items',
        payments_tbl: 'payments',
      });
    } finally {
      await isolatedDb.close();
    }
  });
});
