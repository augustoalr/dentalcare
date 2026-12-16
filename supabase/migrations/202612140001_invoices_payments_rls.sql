BEGIN;

-- ============================================================================
-- T-11: Invoices, Invoice Items & Immutable Payments with Authoritative Server
--       Snapshots, Exact Integer Totals, FOR UPDATE Concurrency Guard Against
--       Overpayment, Multi-Clinic Role-Based RLS, PG 17 Archive Transition
--       Guards, Void-Only Lifecycle on Issued Invoices, and PII-Free Audit Log
-- Target: PostgreSQL 17 / Supabase (idempotent migration)
-- ============================================================================

-- 1. Atomic per-clinic sequential invoice numbering (B-01 & M-01)
CREATE TABLE IF NOT EXISTS private.clinic_invoice_sequences (
  clinic_id uuid PRIMARY KEY REFERENCES public.clinics(id) ON DELETE RESTRICT,
  last_number integer NOT NULL DEFAULT 0 CHECK (last_number >= 0)
);

REVOKE ALL ON TABLE private.clinic_invoice_sequences
  FROM PUBLIC, anon, authenticated;

-- Authenticated-only sequence helper: unconditionally enforces trigger context,
-- current_clinic_id(), and billing role ('admin' | 'receptionist') without any
-- current_user branching inside SECURITY DEFINER.
CREATE OR REPLACE FUNCTION private.next_invoice_number(p_clinic_id uuid)
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_seq integer;
BEGIN
  IF pg_catalog.pg_trigger_depth() < 1 THEN
    RAISE EXCEPTION 'Invoice sequence helper can only be invoked from an active trigger'
      USING ERRCODE = '42501';
  END IF;

  IF p_clinic_id IS NULL OR p_clinic_id IS DISTINCT FROM private.current_clinic_id() THEN
    RAISE EXCEPTION 'Invoice sequence access denied for clinic'
      USING ERRCODE = '42501';
  END IF;

  IF COALESCE(private.current_user_role(), '') NOT IN ('admin', 'receptionist') THEN
    RAISE EXCEPTION 'Only clinic admin or receptionist can allocate invoice numbers'
      USING ERRCODE = '42501';
  END IF;

  INSERT INTO private.clinic_invoice_sequences (clinic_id, last_number)
  VALUES (p_clinic_id, 1)
  ON CONFLICT (clinic_id)
  DO UPDATE SET last_number = private.clinic_invoice_sequences.last_number + 1
  RETURNING last_number INTO v_seq;

  RETURN 'INV-' || pg_catalog.lpad(
    v_seq::text,
    GREATEST(5, pg_catalog.length(v_seq::text)),
    '0'
  );
END;
$$;

-- Owner / service_role sequence helper (NEVER granted to authenticated or anon)
CREATE OR REPLACE FUNCTION private.next_invoice_number_privileged(p_clinic_id uuid)
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_seq integer;
BEGIN
  IF pg_catalog.pg_trigger_depth() < 1 THEN
    RAISE EXCEPTION 'Privileged invoice sequence helper can only be invoked from an active trigger'
      USING ERRCODE = '42501';
  END IF;

  IF p_clinic_id IS NULL THEN
    RAISE EXCEPTION 'clinic_id is required to allocate an invoice number'
      USING ERRCODE = '42501';
  END IF;

  INSERT INTO private.clinic_invoice_sequences (clinic_id, last_number)
  VALUES (p_clinic_id, 1)
  ON CONFLICT (clinic_id)
  DO UPDATE SET last_number = private.clinic_invoice_sequences.last_number + 1
  RETURNING last_number INTO v_seq;

  RETURN 'INV-' || pg_catalog.lpad(
    v_seq::text,
    GREATEST(5, pg_catalog.length(v_seq::text)),
    '0'
  );
END;
$$;

REVOKE ALL ON FUNCTION
  private.next_invoice_number(uuid),
  private.next_invoice_number_privileged(uuid)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
  private.next_invoice_number(uuid)
  TO authenticated;

-- 2. Invoices table with frozen fiscal/dual-currency snapshot and exact balances
CREATE TABLE IF NOT EXISTS public.invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES public.clinics(id) ON DELETE RESTRICT,
  patient_id uuid NOT NULL,
  quote_id uuid,
  invoice_number text NOT NULL CHECK (
    length(trim(invoice_number)) > 0
    AND length(invoice_number) <= 32
    AND invoice_number ~ '^[A-Z0-9][A-Z0-9_-]*$'
  ),
  status text NOT NULL DEFAULT 'draft' CHECK (
    status IN ('draft', 'issued', 'partially_paid', 'paid', 'void')
  ),
  currency_code text NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  currency_symbol text NOT NULL CHECK (
    length(trim(currency_symbol)) > 0
    AND length(currency_symbol) <= 10
  ),
  tax_rate_bps integer NOT NULL CHECK (
    tax_rate_bps >= 0
    AND tax_rate_bps <= 10000
  ),
  tax_label text NOT NULL CHECK (
    length(trim(tax_label)) > 0
    AND length(tax_label) <= 20
  ),
  secondary_currency_code text,
  secondary_currency_symbol text,
  exchange_rate_micros bigint,
  subtotal_cents bigint NOT NULL DEFAULT 0 CHECK (
    subtotal_cents >= 0
    AND subtotal_cents <= 99999999999999
  ),
  tax_cents bigint NOT NULL DEFAULT 0 CHECK (
    tax_cents >= 0
    AND tax_cents <= 99999999999999
  ),
  total_cents bigint NOT NULL DEFAULT 0 CHECK (
    total_cents >= 0
    AND total_cents = subtotal_cents + tax_cents
  ),
  paid_cents bigint NOT NULL DEFAULT 0 CHECK (
    paid_cents >= 0
    AND paid_cents <= total_cents
  ),
  balance_cents bigint NOT NULL DEFAULT 0 CHECK (
    balance_cents >= 0
    AND balance_cents = total_cents - paid_cents
  ),
  issued_at timestamptz,
  due_date date CHECK (
    due_date IS NULL
    OR (due_date >= DATE '2000-01-01' AND due_date <= DATE '2100-01-01')
  ),
  notes text CHECK (
    notes IS NULL
    OR (length(trim(notes)) > 0 AND length(notes) <= 2000)
  ),
  voided_at timestamptz,
  voided_by uuid,
  void_reason text CHECK (
    void_reason IS NULL
    OR (length(trim(void_reason)) > 0 AND length(void_reason) <= 500)
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CONSTRAINT invoices_clinic_id_id_unique
    UNIQUE (clinic_id, id),
  CONSTRAINT invoices_clinic_number_unique
    UNIQUE (clinic_id, invoice_number),
  CONSTRAINT invoices_clinic_patient_fkey
    FOREIGN KEY (clinic_id, patient_id)
    REFERENCES public.patients (clinic_id, id)
    ON DELETE RESTRICT,
  CONSTRAINT invoices_clinic_quote_fkey
    FOREIGN KEY (clinic_id, quote_id)
    REFERENCES public.quotes (clinic_id, id)
    ON DELETE RESTRICT,
  CONSTRAINT invoices_clinic_voided_by_fkey
    FOREIGN KEY (clinic_id, voided_by)
    REFERENCES public.profiles (clinic_id, id)
    ON DELETE RESTRICT,
  CONSTRAINT invoices_dual_currency_consistency_check CHECK (
    (
      secondary_currency_code IS NULL
      AND secondary_currency_symbol IS NULL
      AND exchange_rate_micros IS NULL
    )
    OR (
      secondary_currency_code IS NOT NULL
      AND secondary_currency_symbol IS NOT NULL
      AND exchange_rate_micros IS NOT NULL
      AND secondary_currency_code ~ '^[A-Z]{3}$'
      AND secondary_currency_code <> currency_code
      AND length(trim(secondary_currency_symbol)) > 0
      AND length(secondary_currency_symbol) <= 10
      AND exchange_rate_micros >= 1
      AND exchange_rate_micros <= 999999999999999
    )
  ),
  CONSTRAINT invoices_status_consistency_check CHECK (
    (
      status = 'draft'
      AND issued_at IS NULL
      AND paid_cents = 0
      AND voided_at IS NULL
      AND voided_by IS NULL
      AND void_reason IS NULL
    )
    OR (
      status = 'issued'
      AND issued_at IS NOT NULL
      AND total_cents > 0
      AND paid_cents = 0
      AND balance_cents = total_cents
      AND voided_at IS NULL
      AND voided_by IS NULL
      AND void_reason IS NULL
      AND deleted_at IS NULL
    )
    OR (
      status = 'partially_paid'
      AND issued_at IS NOT NULL
      AND total_cents > 0
      AND paid_cents > 0
      AND paid_cents < total_cents
      AND balance_cents = total_cents - paid_cents
      AND voided_at IS NULL
      AND voided_by IS NULL
      AND void_reason IS NULL
      AND deleted_at IS NULL
    )
    OR (
      status = 'paid'
      AND issued_at IS NOT NULL
      AND total_cents > 0
      AND paid_cents = total_cents
      AND balance_cents = 0
      AND voided_at IS NULL
      AND voided_by IS NULL
      AND void_reason IS NULL
      AND deleted_at IS NULL
    )
    OR (
      status = 'void'
      AND issued_at IS NOT NULL
      AND voided_at IS NOT NULL
      AND deleted_at IS NULL
    )
  )
);

-- 3. Invoice items table with exact server-calculated line totals
CREATE TABLE IF NOT EXISTS public.invoice_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES public.clinics(id) ON DELETE RESTRICT,
  invoice_id uuid NOT NULL,
  treatment_id uuid,
  sort_order integer NOT NULL DEFAULT 0 CHECK (
    sort_order >= 0
    AND sort_order <= 1000
  ),
  treatment_code text CHECK (
    treatment_code IS NULL
    OR (length(trim(treatment_code)) > 0 AND length(treatment_code) <= 32)
  ),
  description text NOT NULL CHECK (
    length(trim(description)) > 0
    AND length(description) <= 200
  ),
  quantity integer NOT NULL CHECK (
    quantity >= 1
    AND quantity <= 1000
  ),
  unit_price_cents bigint NOT NULL CHECK (
    unit_price_cents >= 0
    AND unit_price_cents <= 99999999999
  ),
  line_total_cents bigint NOT NULL CHECK (
    line_total_cents >= 0
    AND line_total_cents = quantity::bigint * unit_price_cents
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CONSTRAINT invoice_items_clinic_invoice_fkey
    FOREIGN KEY (clinic_id, invoice_id)
    REFERENCES public.invoices (clinic_id, id)
    ON DELETE RESTRICT,
  CONSTRAINT invoice_items_clinic_treatment_fkey
    FOREIGN KEY (clinic_id, treatment_id)
    REFERENCES public.treatments_catalog (clinic_id, id)
    ON DELETE RESTRICT
);

-- 4. Immutable append-only payments table
CREATE TABLE IF NOT EXISTS public.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES public.clinics(id) ON DELETE RESTRICT,
  invoice_id uuid NOT NULL,
  amount_cents bigint NOT NULL CHECK (
    amount_cents >= 1
    AND amount_cents <= 99999999999999
  ),
  method text NOT NULL CHECK (
    method IN ('cash', 'card', 'bank_transfer', 'mobile_payment', 'other')
  ),
  paid_at timestamptz NOT NULL DEFAULT now(),
  reference text CHECK (
    reference IS NULL
    OR (length(trim(reference)) > 0 AND length(reference) <= 120)
  ),
  recorded_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz CHECK (deleted_at IS NULL),
  CONSTRAINT payments_clinic_invoice_fkey
    FOREIGN KEY (clinic_id, invoice_id)
    REFERENCES public.invoices (clinic_id, id)
    ON DELETE RESTRICT,
  CONSTRAINT payments_clinic_recorded_by_fkey
    FOREIGN KEY (clinic_id, recorded_by)
    REFERENCES public.profiles (clinic_id, id)
    ON DELETE RESTRICT
);

-- 5. Indexes covering 100% of FKs (non-partial) and primary query patterns
CREATE INDEX IF NOT EXISTS idx_invoices_clinic_id
  ON public.invoices (clinic_id);

CREATE INDEX IF NOT EXISTS idx_invoices_clinic_patient_created
  ON public.invoices (clinic_id, patient_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_invoices_clinic_quote
  ON public.invoices (clinic_id, quote_id);

CREATE INDEX IF NOT EXISTS idx_invoices_clinic_voided_by
  ON public.invoices (clinic_id, voided_by);

CREATE INDEX IF NOT EXISTS idx_invoices_clinic_active_status
  ON public.invoices (clinic_id, status, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_invoices_clinic_active_quote_unique
  ON public.invoices (clinic_id, quote_id)
  WHERE quote_id IS NOT NULL AND deleted_at IS NULL AND status <> 'void';

CREATE INDEX IF NOT EXISTS idx_invoice_items_clinic_id
  ON public.invoice_items (clinic_id);

CREATE INDEX IF NOT EXISTS idx_invoice_items_clinic_invoice_sort
  ON public.invoice_items (clinic_id, invoice_id, sort_order, created_at);

CREATE INDEX IF NOT EXISTS idx_invoice_items_clinic_treatment
  ON public.invoice_items (clinic_id, treatment_id);

CREATE INDEX IF NOT EXISTS idx_payments_clinic_id
  ON public.payments (clinic_id);

CREATE INDEX IF NOT EXISTS idx_payments_clinic_invoice_paid
  ON public.payments (clinic_id, invoice_id, paid_at DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_payments_clinic_recorded_by
  ON public.payments (clinic_id, recorded_by);

-- 6. Statement-scoped draft archive transition guards (PG 17 WCO_RLS_CONFLICT_CHECK)
CREATE TABLE IF NOT EXISTS private.invoice_archive_transitions (
  txid xid8 NOT NULL,
  invoice_id uuid NOT NULL,
  PRIMARY KEY (txid, invoice_id)
);

CREATE TABLE IF NOT EXISTS private.invoice_item_archive_transitions (
  txid xid8 NOT NULL,
  invoice_item_id uuid NOT NULL,
  PRIMARY KEY (txid, invoice_item_id)
);

REVOKE ALL ON TABLE
  private.invoice_archive_transitions,
  private.invoice_item_archive_transitions
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.begin_invoice_archive_transition(p_invoice_id uuid)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF pg_catalog.pg_trigger_depth() < 1 THEN
    RAISE EXCEPTION 'Archive transition helper can only be invoked from an active trigger'
      USING ERRCODE = '42501';
  END IF;

  IF COALESCE(private.current_user_role(), '') NOT IN ('admin', 'receptionist') THEN
    RAISE EXCEPTION 'Only clinic admin or receptionist can discard draft invoices'
      USING ERRCODE = '42501';
  END IF;

  IF p_invoice_id IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.invoices AS i
    JOIN public.patients AS p
      ON p.id = i.patient_id
      AND p.clinic_id = i.clinic_id
    WHERE i.id = p_invoice_id
      AND i.clinic_id = private.current_clinic_id()
      AND i.status = 'draft'
      AND i.deleted_at IS NULL
      AND p.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Archive transition denied for invoice record'
      USING ERRCODE = '42501';
  END IF;

  PERFORM pg_catalog.set_config('dentalcare.archiving_invoice_active', 'on', true);

  INSERT INTO private.invoice_archive_transitions (txid, invoice_id)
  VALUES (pg_catalog.pg_current_xact_id(), p_invoice_id)
  ON CONFLICT (txid, invoice_id) DO NOTHING;
END;
$$;

CREATE OR REPLACE FUNCTION private.end_invoice_archive_transition(p_invoice_id uuid)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_txid xid8;
BEGIN
  IF pg_catalog.pg_trigger_depth() < 1 THEN
    RAISE EXCEPTION 'Archive transition helper can only be invoked from an active trigger'
      USING ERRCODE = '42501';
  END IF;

  v_txid := pg_catalog.pg_current_xact_id_if_assigned();
  IF v_txid IS NOT NULL AND p_invoice_id IS NOT NULL THEN
    DELETE FROM private.invoice_archive_transitions
    WHERE txid = v_txid
      AND invoice_id = p_invoice_id;

    IF NOT EXISTS (
      SELECT 1
      FROM private.invoice_archive_transitions
      WHERE txid = v_txid
    ) THEN
      PERFORM pg_catalog.set_config('dentalcare.archiving_invoice_active', '', true);
    END IF;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION private.is_invoice_being_archived(p_invoice_id uuid)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_txid xid8;
BEGIN
  IF p_invoice_id IS NULL THEN
    RETURN false;
  END IF;

  IF pg_catalog.current_setting('dentalcare.archiving_invoice_active', true) IS DISTINCT FROM 'on' THEN
    RETURN false;
  END IF;

  v_txid := pg_catalog.pg_current_xact_id_if_assigned();
  IF v_txid IS NULL THEN
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM private.invoice_archive_transitions AS t
    WHERE t.txid = v_txid
      AND t.invoice_id = p_invoice_id
  );
END;
$$;

CREATE OR REPLACE FUNCTION private.begin_invoice_item_archive_transition(p_item_id uuid)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF pg_catalog.pg_trigger_depth() < 1 THEN
    RAISE EXCEPTION 'Archive transition helper can only be invoked from an active trigger'
      USING ERRCODE = '42501';
  END IF;

  IF COALESCE(private.current_user_role(), '') NOT IN ('admin', 'receptionist') THEN
    RAISE EXCEPTION 'Only clinic admin or receptionist can remove draft invoice items'
      USING ERRCODE = '42501';
  END IF;

  IF p_item_id IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.invoice_items AS ii
    JOIN public.invoices AS i
      ON i.id = ii.invoice_id
      AND i.clinic_id = ii.clinic_id
    JOIN public.patients AS p
      ON p.id = i.patient_id
      AND p.clinic_id = i.clinic_id
    WHERE ii.id = p_item_id
      AND ii.clinic_id = private.current_clinic_id()
      AND ii.deleted_at IS NULL
      AND i.deleted_at IS NULL
      AND i.status = 'draft'
      AND p.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Archive transition denied for invoice item record'
      USING ERRCODE = '42501';
  END IF;

  PERFORM pg_catalog.set_config('dentalcare.archiving_invoice_item_active', 'on', true);

  INSERT INTO private.invoice_item_archive_transitions (txid, invoice_item_id)
  VALUES (pg_catalog.pg_current_xact_id(), p_item_id)
  ON CONFLICT (txid, invoice_item_id) DO NOTHING;
END;
$$;

CREATE OR REPLACE FUNCTION private.end_invoice_item_archive_transition(p_item_id uuid)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_txid xid8;
BEGIN
  IF pg_catalog.pg_trigger_depth() < 1 THEN
    RAISE EXCEPTION 'Archive transition helper can only be invoked from an active trigger'
      USING ERRCODE = '42501';
  END IF;

  v_txid := pg_catalog.pg_current_xact_id_if_assigned();
  IF v_txid IS NOT NULL AND p_item_id IS NOT NULL THEN
    DELETE FROM private.invoice_item_archive_transitions
    WHERE txid = v_txid
      AND invoice_item_id = p_item_id;

    IF NOT EXISTS (
      SELECT 1
      FROM private.invoice_item_archive_transitions
      WHERE txid = v_txid
    ) THEN
      PERFORM pg_catalog.set_config('dentalcare.archiving_invoice_item_active', '', true);
    END IF;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION private.is_invoice_item_being_archived(p_item_id uuid)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_txid xid8;
BEGIN
  IF p_item_id IS NULL THEN
    RETURN false;
  END IF;

  IF pg_catalog.current_setting('dentalcare.archiving_invoice_item_active', true) IS DISTINCT FROM 'on' THEN
    RETURN false;
  END IF;

  v_txid := pg_catalog.pg_current_xact_id_if_assigned();
  IF v_txid IS NULL THEN
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM private.invoice_item_archive_transitions AS t
    WHERE t.txid = v_txid
      AND t.invoice_item_id = p_item_id
  );
END;
$$;

REVOKE ALL ON FUNCTION
  private.begin_invoice_archive_transition(uuid),
  private.end_invoice_archive_transition(uuid),
  private.is_invoice_being_archived(uuid),
  private.begin_invoice_item_archive_transition(uuid),
  private.end_invoice_item_archive_transition(uuid),
  private.is_invoice_item_being_archived(uuid)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
  private.begin_invoice_archive_transition(uuid),
  private.end_invoice_archive_transition(uuid),
  private.is_invoice_being_archived(uuid),
  private.begin_invoice_item_archive_transition(uuid),
  private.end_invoice_item_archive_transition(uuid),
  private.is_invoice_item_being_archived(uuid)
  TO authenticated;

-- 7. Triggers on public.invoices (SECURITY INVOKER, SET search_path = '')
CREATE OR REPLACE FUNCTION private.enforce_invoice_defaults()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_snapshot record;
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    IF COALESCE(private.current_user_role(), '') NOT IN ('admin', 'receptionist') THEN
      RAISE EXCEPTION 'Only clinic admin or receptionist can create invoices'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.clinic_id IS NULL OR NEW.clinic_id IS DISTINCT FROM private.current_clinic_id() THEN
      RAISE EXCEPTION 'Invoice clinic_id must match the active user clinic'
        USING ERRCODE = '42501';
    END IF;

    NEW.created_at := pg_catalog.now();
    NEW.updated_at := pg_catalog.now();
    NEW.status := 'draft';
    NEW.subtotal_cents := 0;
    NEW.tax_cents := 0;
    NEW.total_cents := 0;
    NEW.paid_cents := 0;
    NEW.balance_cents := 0;
    NEW.issued_at := NULL;
    NEW.voided_at := NULL;
    NEW.voided_by := NULL;
    NEW.void_reason := NULL;
    NEW.deleted_at := NULL;

    -- B-01: Validate active patient and source quote/clinic BEFORE touching sequence
    IF NOT EXISTS (
      SELECT 1
      FROM public.patients AS p
      WHERE p.id = NEW.patient_id
        AND p.clinic_id = NEW.clinic_id
        AND p.deleted_at IS NULL
    ) THEN
      RAISE EXCEPTION 'Active patient not found in clinic for invoice creation'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.quote_id IS NOT NULL THEN
      SELECT
        q.currency_code,
        q.currency_symbol,
        q.tax_rate_bps,
        q.tax_label,
        q.secondary_currency_code,
        q.secondary_currency_symbol,
        q.exchange_rate_micros
      INTO v_snapshot
      FROM public.quotes AS q
      WHERE q.id = NEW.quote_id
        AND q.clinic_id = NEW.clinic_id
        AND q.patient_id = NEW.patient_id
        AND q.status = 'accepted'
        AND q.deleted_at IS NULL;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Accepted active quote for the same clinic and patient not found'
          USING ERRCODE = '42501';
      END IF;
    ELSE
      SELECT
        c.currency_code,
        c.currency_symbol,
        c.tax_rate_bps,
        c.tax_label,
        c.secondary_currency_code,
        c.secondary_currency_symbol,
        c.exchange_rate_micros
      INTO v_snapshot
      FROM public.clinics AS c
      WHERE c.id = NEW.clinic_id
        AND c.deleted_at IS NULL;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Active clinic not found or access denied for invoice creation'
          USING ERRCODE = '42501';
      END IF;
    END IF;

    NEW.currency_code := v_snapshot.currency_code;
    NEW.currency_symbol := v_snapshot.currency_symbol;
    NEW.tax_rate_bps := v_snapshot.tax_rate_bps;
    NEW.tax_label := v_snapshot.tax_label;
    NEW.secondary_currency_code := v_snapshot.secondary_currency_code;
    NEW.secondary_currency_symbol := v_snapshot.secondary_currency_symbol;
    NEW.exchange_rate_micros := v_snapshot.exchange_rate_micros;

    NEW.invoice_number := private.next_invoice_number(NEW.clinic_id);
  ELSE
    -- Owner / service_role path: snapshot from quote or clinic when omitted
    IF NEW.currency_code IS NULL THEN
      IF NEW.quote_id IS NOT NULL THEN
        SELECT
          q.currency_code,
          q.currency_symbol,
          q.tax_rate_bps,
          q.tax_label,
          q.secondary_currency_code,
          q.secondary_currency_symbol,
          q.exchange_rate_micros
        INTO v_snapshot
        FROM public.quotes AS q
        WHERE q.id = NEW.quote_id
          AND q.clinic_id = NEW.clinic_id;
      ELSE
        SELECT
          c.currency_code,
          c.currency_symbol,
          c.tax_rate_bps,
          c.tax_label,
          c.secondary_currency_code,
          c.secondary_currency_symbol,
          c.exchange_rate_micros
        INTO v_snapshot
        FROM public.clinics AS c
        WHERE c.id = NEW.clinic_id;
      END IF;

      IF FOUND THEN
        NEW.currency_code := v_snapshot.currency_code;
        NEW.currency_symbol := v_snapshot.currency_symbol;
        NEW.tax_rate_bps := v_snapshot.tax_rate_bps;
        NEW.tax_label := v_snapshot.tax_label;
        NEW.secondary_currency_code := v_snapshot.secondary_currency_code;
        NEW.secondary_currency_symbol := v_snapshot.secondary_currency_symbol;
        NEW.exchange_rate_micros := v_snapshot.exchange_rate_micros;
      END IF;
    END IF;

    IF NEW.invoice_number IS NULL OR pg_catalog.length(pg_catalog.btrim(NEW.invoice_number)) = 0 THEN
      NEW.invoice_number := private.next_invoice_number_privileged(NEW.clinic_id);
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.guard_invoice_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  -- Always immutable across ALL roles (including owner / service_role)
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.clinic_id IS DISTINCT FROM OLD.clinic_id
    OR NEW.patient_id IS DISTINCT FROM OLD.patient_id
    OR NEW.quote_id IS DISTINCT FROM OLD.quote_id
    OR NEW.invoice_number IS DISTINCT FROM OLD.invoice_number
    OR NEW.currency_code IS DISTINCT FROM OLD.currency_code
    OR NEW.currency_symbol IS DISTINCT FROM OLD.currency_symbol
    OR NEW.tax_rate_bps IS DISTINCT FROM OLD.tax_rate_bps
    OR NEW.tax_label IS DISTINCT FROM OLD.tax_label
    OR NEW.secondary_currency_code IS DISTINCT FROM OLD.secondary_currency_code
    OR NEW.secondary_currency_symbol IS DISTINCT FROM OLD.secondary_currency_symbol
    OR NEW.exchange_rate_micros IS DISTINCT FROM OLD.exchange_rate_micros
    OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Immutable identity or fiscal snapshot columns cannot be modified on invoices'
      USING ERRCODE = '42501';
  END IF;

  IF OLD.issued_at IS NOT NULL AND NEW.issued_at IS DISTINCT FROM OLD.issued_at THEN
    RAISE EXCEPTION 'issued_at cannot be modified once an invoice has been issued'
      USING ERRCODE = '42501';
  END IF;

  IF OLD.voided_at IS NOT NULL
    AND (
      NEW.voided_at IS DISTINCT FROM OLD.voided_at
      OR NEW.voided_by IS DISTINCT FROM OLD.voided_by
      OR NEW.void_reason IS DISTINCT FROM OLD.void_reason
    ) THEN
    RAISE EXCEPTION 'Void audit metadata cannot be modified once an invoice is voided'
      USING ERRCODE = '42501';
  END IF;

  IF current_user IN ('authenticated', 'anon') THEN
    IF COALESCE(private.current_user_role(), '') NOT IN ('admin', 'receptionist') THEN
      RAISE EXCEPTION 'Only clinic admin or receptionist can modify invoices'
        USING ERRCODE = '42501';
    END IF;

    IF OLD.deleted_at IS NOT NULL THEN
      RAISE EXCEPTION 'Discarded draft invoices cannot be modified or reactivated'
        USING ERRCODE = '42501';
    END IF;

    IF OLD.status = 'draft' THEN
      IF pg_catalog.pg_trigger_depth() = 2 THEN
        -- Trigger-driven totals sync from public.invoice_items
        IF NOT (
          (pg_catalog.to_jsonb(NEW) - 'subtotal_cents' - 'tax_cents' - 'total_cents' - 'balance_cents' - 'updated_at')
            IS NOT DISTINCT FROM
          (pg_catalog.to_jsonb(OLD) - 'subtotal_cents' - 'tax_cents' - 'total_cents' - 'balance_cents' - 'updated_at')
          AND NEW.status = 'draft'
          AND NEW.deleted_at IS NULL
          AND NEW.paid_cents = 0
          AND NEW.balance_cents = NEW.total_cents
          AND NEW.issued_at IS NULL
          AND NEW.voided_at IS NULL
          AND NEW.voided_by IS NULL
          AND NEW.void_reason IS NULL
        ) THEN
          RAISE EXCEPTION 'Unauthorized trigger mutation on draft invoice'
            USING ERRCODE = '42501';
        END IF;
      ELSIF pg_catalog.pg_trigger_depth() = 1 THEN
        -- Block direct client tampering of authoritative server columns
        IF NEW.subtotal_cents IS DISTINCT FROM OLD.subtotal_cents
          OR NEW.tax_cents IS DISTINCT FROM OLD.tax_cents
          OR NEW.total_cents IS DISTINCT FROM OLD.total_cents
          OR NEW.paid_cents IS DISTINCT FROM OLD.paid_cents
          OR NEW.balance_cents IS DISTINCT FROM OLD.balance_cents
          OR NEW.issued_at IS DISTINCT FROM OLD.issued_at
          OR NEW.voided_at IS DISTINCT FROM OLD.voided_at
          OR NEW.voided_by IS DISTINCT FROM OLD.voided_by
          OR NEW.void_reason IS DISTINCT FROM OLD.void_reason THEN
          RAISE EXCEPTION 'Invoice totals, balances, and audit timestamps are managed authoritatively on the server'
            USING ERRCODE = '42501';
        END IF;

        IF NEW.deleted_at IS NOT NULL THEN
          -- Pure draft discard only
          IF (pg_catalog.to_jsonb(NEW) - 'deleted_at' - 'updated_at')
            IS DISTINCT FROM (pg_catalog.to_jsonb(OLD) - 'deleted_at' - 'updated_at') THEN
            RAISE EXCEPTION 'Draft invoices can only be discarded without modifying other columns'
              USING ERRCODE = '42501';
          END IF;

          PERFORM private.begin_invoice_archive_transition(NEW.id);
        ELSE
          IF NEW.status = 'draft' THEN
            IF (pg_catalog.to_jsonb(NEW) - 'due_date' - 'notes' - 'updated_at')
              IS DISTINCT FROM (pg_catalog.to_jsonb(OLD) - 'due_date' - 'notes' - 'updated_at') THEN
              RAISE EXCEPTION 'Draft invoices only allow updating due_date and notes directly'
                USING ERRCODE = '42501';
            END IF;
          ELSIF NEW.status = 'issued' THEN
            IF (pg_catalog.to_jsonb(NEW) - 'status' - 'updated_at')
              IS DISTINCT FROM (pg_catalog.to_jsonb(OLD) - 'status' - 'updated_at') THEN
              RAISE EXCEPTION 'Issuing an invoice must be a pure status transition'
                USING ERRCODE = '42501';
            END IF;

            IF OLD.total_cents <= 0 OR NOT EXISTS (
              SELECT 1
              FROM public.invoice_items AS ii
              WHERE ii.invoice_id = OLD.id
                AND ii.clinic_id = OLD.clinic_id
                AND ii.deleted_at IS NULL
            ) THEN
              RAISE EXCEPTION 'Invoices require at least one active item and a positive total before being issued'
                USING ERRCODE = '23514';
            END IF;

            NEW.issued_at := pg_catalog.now();
          ELSE
            RAISE EXCEPTION 'Draft invoices can only remain draft or transition to issued'
              USING ERRCODE = '42501';
          END IF;
        END IF;
      ELSE
        RAISE EXCEPTION 'Unsupported trigger depth on draft invoice update'
          USING ERRCODE = '42501';
      END IF;
    ELSIF OLD.status IN ('issued', 'partially_paid', 'paid') THEN
      IF NEW.deleted_at IS NOT NULL THEN
        RAISE EXCEPTION 'Issued invoices cannot be archived or deleted; void the invoice instead'
          USING ERRCODE = '42501';
      END IF;

      IF pg_catalog.pg_trigger_depth() = 2 THEN
        -- Trigger-driven payment balance & status sync from public.payments
        IF NOT (
          OLD.status IN ('issued', 'partially_paid')
          AND NEW.status IN ('partially_paid', 'paid')
          AND (pg_catalog.to_jsonb(NEW) - 'paid_cents' - 'balance_cents' - 'status' - 'updated_at')
            IS NOT DISTINCT FROM
          (pg_catalog.to_jsonb(OLD) - 'paid_cents' - 'balance_cents' - 'status' - 'updated_at')
        ) THEN
          RAISE EXCEPTION 'Unauthorized trigger payment sync on invoice'
            USING ERRCODE = '42501';
        END IF;
      ELSIF pg_catalog.pg_trigger_depth() = 1 THEN
        IF NEW.voided_at IS DISTINCT FROM OLD.voided_at
          OR NEW.voided_by IS DISTINCT FROM OLD.voided_by THEN
          RAISE EXCEPTION 'voided_at and voided_by are assigned authoritatively on the server'
            USING ERRCODE = '42501';
        END IF;

        IF NOT (
          NEW.status = 'void'
          AND (pg_catalog.to_jsonb(NEW) - 'status' - 'void_reason' - 'updated_at')
            IS NOT DISTINCT FROM
          (pg_catalog.to_jsonb(OLD) - 'status' - 'void_reason' - 'updated_at')
        ) THEN
          RAISE EXCEPTION 'Issued, partially paid, and paid invoices are frozen and can only be voided'
            USING ERRCODE = '42501';
        END IF;

        NEW.voided_at := pg_catalog.now();
        NEW.voided_by := (SELECT auth.uid());
      ELSE
        RAISE EXCEPTION 'Unsupported trigger depth on issued invoice update'
          USING ERRCODE = '42501';
      END IF;
    ELSE
      -- Terminal 'void' state: unconditionally reject ANY update (no no-op exception)
      RAISE EXCEPTION 'Voided invoices are permanently frozen and cannot be modified'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.log_invoice_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid;
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;

  v_actor_id := (SELECT auth.uid());

  IF TG_OP = 'INSERT' THEN
    IF v_actor_id IS NOT NULL THEN
      -- STRICT PRIVACY: zero PII, zero notes, zero patient names
      INSERT INTO public.audit_log (
        clinic_id,
        actor_id,
        action,
        entity_type,
        entity_id,
        metadata_json
      )
      VALUES (
        NEW.clinic_id,
        v_actor_id,
        'invoice.created',
        'invoice',
        NEW.id,
        pg_catalog.jsonb_build_object(
          'invoice_number', NEW.invoice_number,
          'status', NEW.status,
          'currency_code', NEW.currency_code,
          'tax_rate_bps', NEW.tax_rate_bps,
          'from_quote', (NEW.quote_id IS NOT NULL)
        )
      );
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN
      PERFORM private.end_invoice_archive_transition(NEW.id);

      IF v_actor_id IS NOT NULL THEN
        INSERT INTO public.audit_log (
          clinic_id,
          actor_id,
          action,
          entity_type,
          entity_id,
          metadata_json
        )
        VALUES (
          NEW.clinic_id,
          v_actor_id,
          'invoice.draft_discarded',
          'invoice',
          NEW.id,
          pg_catalog.jsonb_build_object('invoice_number', NEW.invoice_number)
        );
      END IF;
    ELSIF OLD.status = 'draft' AND NEW.status = 'issued' THEN
      IF v_actor_id IS NOT NULL THEN
        INSERT INTO public.audit_log (
          clinic_id,
          actor_id,
          action,
          entity_type,
          entity_id,
          metadata_json
        )
        VALUES (
          NEW.clinic_id,
          v_actor_id,
          'invoice.issued',
          'invoice',
          NEW.id,
          pg_catalog.jsonb_build_object(
            'invoice_number', NEW.invoice_number,
            'total_cents', NEW.total_cents,
            'currency_code', NEW.currency_code,
            'tax_rate_bps', NEW.tax_rate_bps
          )
        );
      END IF;
    ELSIF OLD.status <> 'void' AND NEW.status = 'void' THEN
      IF v_actor_id IS NOT NULL THEN
        -- STRICT PRIVACY: NEVER log void_reason free text in audit_log
        INSERT INTO public.audit_log (
          clinic_id,
          actor_id,
          action,
          entity_type,
          entity_id,
          metadata_json
        )
        VALUES (
          NEW.clinic_id,
          v_actor_id,
          'invoice.voided',
          'invoice',
          NEW.id,
          pg_catalog.jsonb_build_object(
            'invoice_number', NEW.invoice_number,
            'before', OLD.status,
            'after', 'void',
            'total_cents', NEW.total_cents,
            'paid_cents', NEW.paid_cents
          )
        );
      END IF;
    ELSIF OLD.status IN ('issued', 'partially_paid')
      AND NEW.status IN ('partially_paid', 'paid')
      AND NEW.status IS DISTINCT FROM OLD.status THEN
      IF v_actor_id IS NOT NULL THEN
        INSERT INTO public.audit_log (
          clinic_id,
          actor_id,
          action,
          entity_type,
          entity_id,
          metadata_json
        )
        VALUES (
          NEW.clinic_id,
          v_actor_id,
          'invoice.status_changed',
          'invoice',
          NEW.id,
          pg_catalog.jsonb_build_object(
            'invoice_number', NEW.invoice_number,
            'before', OLD.status,
            'after', NEW.status,
            'paid_cents', NEW.paid_cents,
            'balance_cents', NEW.balance_cents
          )
        );
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- 8. Triggers on public.invoice_items (SECURITY INVOKER, SET search_path = '')
CREATE OR REPLACE FUNCTION private.enforce_invoice_item_defaults()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    IF COALESCE(private.current_user_role(), '') NOT IN ('admin', 'receptionist') THEN
      RAISE EXCEPTION 'Only clinic admin or receptionist can add invoice items'
        USING ERRCODE = '42501';
    END IF;

    NEW.created_at := pg_catalog.now();
    NEW.updated_at := pg_catalog.now();
  END IF;

  IF NEW.quantity IS NOT NULL
    AND NEW.unit_price_cents IS NOT NULL
    AND NEW.quantity >= 1
    AND NEW.quantity <= 1000
    AND NEW.unit_price_cents >= 0
    AND NEW.unit_price_cents <= 99999999999 THEN
    NEW.line_total_cents := NEW.quantity::bigint * NEW.unit_price_cents;
  ELSE
    NEW.line_total_cents := 0;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.guard_invoice_item_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_parent record;
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.clinic_id IS DISTINCT FROM OLD.clinic_id
    OR NEW.invoice_id IS DISTINCT FROM OLD.invoice_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Immutable columns (id, clinic_id, invoice_id, created_at) cannot be modified on invoice_items'
      USING ERRCODE = '42501';
  END IF;

  IF current_user IN ('authenticated', 'anon') THEN
    IF COALESCE(private.current_user_role(), '') NOT IN ('admin', 'receptionist') THEN
      RAISE EXCEPTION 'Only clinic admin or receptionist can modify invoice items'
        USING ERRCODE = '42501';
    END IF;

    IF OLD.deleted_at IS NOT NULL THEN
      RAISE EXCEPTION 'Removed invoice items cannot be modified or reactivated'
        USING ERRCODE = '42501';
    END IF;

    SELECT i.quote_id, i.status, i.deleted_at
    INTO v_parent
    FROM public.invoices AS i
    WHERE i.id = OLD.invoice_id
      AND i.clinic_id = OLD.clinic_id;

    IF NOT FOUND OR v_parent.deleted_at IS NOT NULL OR v_parent.status <> 'draft' THEN
      RAISE EXCEPTION 'Invoice items can only be modified while the parent invoice is active and in draft status'
        USING ERRCODE = '42501';
    END IF;

    IF OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN
      -- Pure archive of draft line item
      IF (pg_catalog.to_jsonb(NEW) - 'deleted_at' - 'updated_at')
        IS DISTINCT FROM (pg_catalog.to_jsonb(OLD) - 'deleted_at' - 'updated_at') THEN
        RAISE EXCEPTION 'Invoice items can only be removed without modifying other columns'
          USING ERRCODE = '42501';
      END IF;

      PERFORM private.begin_invoice_item_archive_transition(NEW.id);
    ELSE
      IF NEW.treatment_id IS DISTINCT FROM OLD.treatment_id AND NEW.treatment_id IS NOT NULL THEN
        IF NOT (
          EXISTS (
            SELECT 1
            FROM public.treatments_catalog AS t
            WHERE t.id = NEW.treatment_id
              AND t.clinic_id = OLD.clinic_id
              AND t.deleted_at IS NULL
              AND t.is_active = true
          )
          OR (
            v_parent.quote_id IS NOT NULL
            AND EXISTS (
              SELECT 1
              FROM public.quote_items AS qi
              WHERE qi.quote_id = v_parent.quote_id
                AND qi.clinic_id = OLD.clinic_id
                AND qi.treatment_id = NEW.treatment_id
                AND qi.deleted_at IS NULL
            )
          )
        ) THEN
          RAISE EXCEPTION 'Assigned treatment must be an active catalog item or inherited from the parent quote'
            USING ERRCODE = '42501';
        END IF;
      END IF;

      IF NEW.quantity IS NOT NULL
        AND NEW.unit_price_cents IS NOT NULL
        AND NEW.quantity >= 1
        AND NEW.quantity <= 1000
        AND NEW.unit_price_cents >= 0
        AND NEW.unit_price_cents <= 99999999999 THEN
        NEW.line_total_cents := NEW.quantity::bigint * NEW.unit_price_cents;
      ELSE
        NEW.line_total_cents := 0;
      END IF;
    END IF;
  ELSE
    IF NEW.quantity IS NOT NULL
      AND NEW.unit_price_cents IS NOT NULL
      AND NEW.quantity >= 1
      AND NEW.quantity <= 1000
      AND NEW.unit_price_cents >= 0
      AND NEW.unit_price_cents <= 99999999999 THEN
      NEW.line_total_cents := NEW.quantity::bigint * NEW.unit_price_cents;
    ELSE
      NEW.line_total_cents := 0;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.sync_invoice_totals_from_items()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_invoice record;
  v_subtotal_cents bigint;
  v_tax_cents bigint;
BEGIN
  IF TG_OP = 'UPDATE'
    AND OLD.deleted_at IS NULL
    AND NEW.deleted_at IS NOT NULL
    AND current_user IN ('authenticated', 'anon') THEN
    PERFORM private.end_invoice_item_archive_transition(NEW.id);
  END IF;

  SELECT i.tax_rate_bps, i.status
  INTO v_invoice
  FROM public.invoices AS i
  WHERE i.id = NEW.invoice_id
    AND i.clinic_id = NEW.clinic_id;

  IF NOT FOUND OR v_invoice.status <> 'draft' THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(SUM(ii.line_total_cents), 0)::bigint
  INTO v_subtotal_cents
  FROM public.invoice_items AS ii
  WHERE ii.invoice_id = NEW.invoice_id
    AND ii.clinic_id = NEW.clinic_id
    AND ii.deleted_at IS NULL;

  -- Exact half-up rounding using numeric intermediate (100% parity with JS BigInt)
  v_tax_cents := pg_catalog.trunc(
    (v_subtotal_cents::numeric * v_invoice.tax_rate_bps::numeric + 5000) / 10000
  )::bigint;

  UPDATE public.invoices
  SET subtotal_cents = v_subtotal_cents,
      tax_cents = v_tax_cents,
      total_cents = v_subtotal_cents + v_tax_cents,
      balance_cents = v_subtotal_cents + v_tax_cents
  WHERE id = NEW.invoice_id
    AND clinic_id = NEW.clinic_id
    AND status = 'draft';

  RETURN NEW;
END;
$$;

-- 9. Triggers on public.payments (SECURITY INVOKER, SET search_path = '')
CREATE OR REPLACE FUNCTION private.enforce_payment_defaults()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_invoice record;
  v_current_paid bigint;
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    IF COALESCE(private.current_user_role(), '') NOT IN ('admin', 'receptionist') THEN
      RAISE EXCEPTION 'Only clinic admin or receptionist can record payments'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.clinic_id IS NULL OR NEW.clinic_id IS DISTINCT FROM private.current_clinic_id() THEN
      RAISE EXCEPTION 'Payment clinic_id must match the active user clinic'
        USING ERRCODE = '42501';
    END IF;

    NEW.recorded_by := (SELECT auth.uid());
    NEW.paid_at := pg_catalog.now();
    NEW.created_at := pg_catalog.now();
    NEW.updated_at := pg_catalog.now();
    NEW.deleted_at := NULL;
  ELSE
    IF NEW.paid_at IS NULL THEN
      NEW.paid_at := pg_catalog.now();
    END IF;
  END IF;

  -- Lock parent invoice row to serialize concurrent payments and prevent overpayment
  SELECT i.id, i.patient_id, i.status, i.total_cents, i.deleted_at
  INTO v_invoice
  FROM public.invoices AS i
  WHERE i.id = NEW.invoice_id
    AND i.clinic_id = NEW.clinic_id
  FOR UPDATE;

  IF NOT FOUND
    OR v_invoice.deleted_at IS NOT NULL
    OR v_invoice.status NOT IN ('issued', 'partially_paid')
    OR NOT EXISTS (
      SELECT 1
      FROM public.patients AS p
      WHERE p.id = v_invoice.patient_id
        AND p.clinic_id = NEW.clinic_id
        AND p.deleted_at IS NULL
    ) THEN
    RAISE EXCEPTION 'Payments can only be recorded on active issued or partially paid invoices'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.amount_cents IS NULL OR NEW.amount_cents < 1 THEN
    RAISE EXCEPTION 'Payment amount must be at least 1 cent'
      USING ERRCODE = '23514';
  END IF;

  SELECT COALESCE(SUM(p.amount_cents), 0)::bigint
  INTO v_current_paid
  FROM public.payments AS p
  WHERE p.invoice_id = NEW.invoice_id
    AND p.clinic_id = NEW.clinic_id
    AND p.deleted_at IS NULL;

  IF (v_current_paid::numeric + NEW.amount_cents::numeric) > v_invoice.total_cents::numeric THEN
    RAISE EXCEPTION 'Payment amount exceeds remaining invoice balance'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.prevent_payment_mutation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'Payments are immutable accounting records and cannot be updated or deleted'
    USING ERRCODE = '42501';
END;
$$;

CREATE OR REPLACE FUNCTION private.sync_invoice_payment_and_audit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_invoice record;
  v_paid_cents bigint;
  v_balance_cents bigint;
  v_next_status text;
  v_actor_id uuid;
BEGIN
  SELECT i.invoice_number, i.total_cents
  INTO v_invoice
  FROM public.invoices AS i
  WHERE i.id = NEW.invoice_id
    AND i.clinic_id = NEW.clinic_id;

  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(SUM(p.amount_cents), 0)::bigint
  INTO v_paid_cents
  FROM public.payments AS p
  WHERE p.invoice_id = NEW.invoice_id
    AND p.clinic_id = NEW.clinic_id
    AND p.deleted_at IS NULL;

  v_balance_cents := v_invoice.total_cents - v_paid_cents;
  v_next_status := CASE
    WHEN v_paid_cents >= v_invoice.total_cents THEN 'paid'
    ELSE 'partially_paid'
  END;

  UPDATE public.invoices
  SET paid_cents = v_paid_cents,
      balance_cents = v_balance_cents,
      status = v_next_status
  WHERE id = NEW.invoice_id
    AND clinic_id = NEW.clinic_id;

  IF current_user IN ('authenticated', 'anon') THEN
    v_actor_id := (SELECT auth.uid());
    IF v_actor_id IS NOT NULL THEN
      -- STRICT PRIVACY: NEVER log payment reference free text in audit_log
      INSERT INTO public.audit_log (
        clinic_id,
        actor_id,
        action,
        entity_type,
        entity_id,
        metadata_json
      )
      VALUES (
        NEW.clinic_id,
        v_actor_id,
        'payment.recorded',
        'payment',
        NEW.id,
        pg_catalog.jsonb_build_object(
          'invoice_id', NEW.invoice_id,
          'invoice_number', v_invoice.invoice_number,
          'amount_cents', NEW.amount_cents,
          'method', NEW.method
        )
      );
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION
  private.enforce_invoice_defaults(),
  private.guard_invoice_update(),
  private.log_invoice_change(),
  private.enforce_invoice_item_defaults(),
  private.guard_invoice_item_update(),
  private.sync_invoice_totals_from_items(),
  private.enforce_payment_defaults(),
  private.prevent_payment_mutation(),
  private.sync_invoice_payment_and_audit()
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER trg_invoices_05_enforce_defaults
  BEFORE INSERT ON public.invoices
  FOR EACH ROW
  EXECUTE FUNCTION private.enforce_invoice_defaults();

CREATE OR REPLACE TRIGGER trg_invoices_10_guard_update
  BEFORE UPDATE ON public.invoices
  FOR EACH ROW
  EXECUTE FUNCTION private.guard_invoice_update();

CREATE OR REPLACE TRIGGER trg_invoices_20_set_updated_at
  BEFORE UPDATE ON public.invoices
  FOR EACH ROW
  EXECUTE FUNCTION private.set_updated_at();

CREATE OR REPLACE TRIGGER trg_invoices_30_audit_changes
  AFTER INSERT OR UPDATE ON public.invoices
  FOR EACH ROW
  EXECUTE FUNCTION private.log_invoice_change();

CREATE OR REPLACE TRIGGER trg_invoice_items_05_enforce_defaults
  BEFORE INSERT ON public.invoice_items
  FOR EACH ROW
  EXECUTE FUNCTION private.enforce_invoice_item_defaults();

CREATE OR REPLACE TRIGGER trg_invoice_items_10_guard_update
  BEFORE UPDATE ON public.invoice_items
  FOR EACH ROW
  EXECUTE FUNCTION private.guard_invoice_item_update();

CREATE OR REPLACE TRIGGER trg_invoice_items_20_set_updated_at
  BEFORE UPDATE ON public.invoice_items
  FOR EACH ROW
  EXECUTE FUNCTION private.set_updated_at();

CREATE OR REPLACE TRIGGER trg_invoice_items_30_sync_totals
  AFTER INSERT OR UPDATE ON public.invoice_items
  FOR EACH ROW
  EXECUTE FUNCTION private.sync_invoice_totals_from_items();

CREATE OR REPLACE TRIGGER trg_payments_05_enforce_defaults
  BEFORE INSERT ON public.payments
  FOR EACH ROW
  EXECUTE FUNCTION private.enforce_payment_defaults();

CREATE OR REPLACE TRIGGER trg_payments_10_prevent_mutation
  BEFORE UPDATE OR DELETE ON public.payments
  FOR EACH ROW
  EXECUTE FUNCTION private.prevent_payment_mutation();

CREATE OR REPLACE TRIGGER trg_payments_30_sync_and_audit
  AFTER INSERT ON public.payments
  FOR EACH ROW
  EXECUTE FUNCTION private.sync_invoice_payment_and_audit();

-- 10. Row Level Security and explicit least-privilege GRANTs
ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoice_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.invoices, public.invoice_items, public.payments
  FROM PUBLIC, anon, authenticated;

-- NEVER GRANT DELETE on invoices or invoice_items
GRANT SELECT, INSERT, UPDATE ON public.invoices, public.invoice_items
  TO authenticated;

-- NEVER GRANT UPDATE or DELETE on payments (append-only accounting ledger)
GRANT SELECT, INSERT ON public.payments
  TO authenticated;

-- Policies on public.invoices
DROP POLICY IF EXISTS invoices_select_same_clinic ON public.invoices;
CREATE POLICY invoices_select_same_clinic
  ON public.invoices
  FOR SELECT
  TO authenticated
  USING (
    clinic_id = (SELECT private.current_clinic_id())
    AND EXISTS (
      SELECT 1
      FROM public.patients AS p
      WHERE p.id = invoices.patient_id
        AND p.clinic_id = (SELECT private.current_clinic_id())
        AND p.deleted_at IS NULL
    )
    AND (
      deleted_at IS NULL
      OR private.is_invoice_being_archived(id)
    )
  );

DROP POLICY IF EXISTS invoices_insert_authorized ON public.invoices;
CREATE POLICY invoices_insert_authorized
  ON public.invoices
  FOR INSERT
  TO authenticated
  WITH CHECK (
    clinic_id = (SELECT private.current_clinic_id())
    AND COALESCE((SELECT private.current_user_role()), '') IN ('admin', 'receptionist')
    AND deleted_at IS NULL
    AND status = 'draft'
    AND EXISTS (
      SELECT 1
      FROM public.patients AS p
      WHERE p.id = invoices.patient_id
        AND p.clinic_id = (SELECT private.current_clinic_id())
        AND p.deleted_at IS NULL
    )
    AND (
      quote_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.quotes AS q
        WHERE q.id = invoices.quote_id
          AND q.clinic_id = (SELECT private.current_clinic_id())
          AND q.patient_id = invoices.patient_id
          AND q.status = 'accepted'
          AND q.deleted_at IS NULL
      )
    )
  );

DROP POLICY IF EXISTS invoices_update_authorized ON public.invoices;
CREATE POLICY invoices_update_authorized
  ON public.invoices
  FOR UPDATE
  TO authenticated
  USING (
    clinic_id = (SELECT private.current_clinic_id())
    AND COALESCE((SELECT private.current_user_role()), '') IN ('admin', 'receptionist')
    AND deleted_at IS NULL
    AND EXISTS (
      SELECT 1
      FROM public.patients AS p
      WHERE p.id = invoices.patient_id
        AND p.clinic_id = (SELECT private.current_clinic_id())
        AND p.deleted_at IS NULL
    )
  )
  WITH CHECK (
    clinic_id = (SELECT private.current_clinic_id())
  );

-- Policies on public.invoice_items
DROP POLICY IF EXISTS invoice_items_select_same_clinic ON public.invoice_items;
CREATE POLICY invoice_items_select_same_clinic
  ON public.invoice_items
  FOR SELECT
  TO authenticated
  USING (
    clinic_id = (SELECT private.current_clinic_id())
    AND (
      deleted_at IS NULL
      OR private.is_invoice_item_being_archived(id)
    )
    AND EXISTS (
      SELECT 1
      FROM public.invoices AS i
      JOIN public.patients AS p
        ON p.id = i.patient_id
        AND p.clinic_id = i.clinic_id
      WHERE i.id = invoice_items.invoice_id
        AND i.clinic_id = (SELECT private.current_clinic_id())
        AND i.deleted_at IS NULL
        AND p.deleted_at IS NULL
    )
  );

DROP POLICY IF EXISTS invoice_items_insert_authorized ON public.invoice_items;
CREATE POLICY invoice_items_insert_authorized
  ON public.invoice_items
  FOR INSERT
  TO authenticated
  WITH CHECK (
    clinic_id = (SELECT private.current_clinic_id())
    AND COALESCE((SELECT private.current_user_role()), '') IN ('admin', 'receptionist')
    AND deleted_at IS NULL
    AND EXISTS (
      SELECT 1
      FROM public.invoices AS i
      JOIN public.patients AS p
        ON p.id = i.patient_id
        AND p.clinic_id = i.clinic_id
      WHERE i.id = invoice_items.invoice_id
        AND i.clinic_id = (SELECT private.current_clinic_id())
        AND i.deleted_at IS NULL
        AND i.status = 'draft'
        AND p.deleted_at IS NULL
    )
    AND (
      treatment_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.treatments_catalog AS t
        WHERE t.id = invoice_items.treatment_id
          AND t.clinic_id = (SELECT private.current_clinic_id())
          AND t.deleted_at IS NULL
          AND t.is_active = true
      )
      OR EXISTS (
        SELECT 1
        FROM public.invoices AS i
        JOIN public.quote_items AS qi
          ON qi.quote_id = i.quote_id
          AND qi.clinic_id = i.clinic_id
        WHERE i.id = invoice_items.invoice_id
          AND i.clinic_id = (SELECT private.current_clinic_id())
          AND i.quote_id IS NOT NULL
          AND qi.treatment_id = invoice_items.treatment_id
          AND qi.deleted_at IS NULL
      )
    )
  );

-- B-02: Intentionally do NOT filter `i.status = 'draft'` in USING so attempts to
-- edit/remove items on issued/paid/voided invoices reach `guard_invoice_item_update()`
-- and fail explicitly with PostgreSQL 42501 rather than silently returning rowCount = 0.
DROP POLICY IF EXISTS invoice_items_update_authorized ON public.invoice_items;
CREATE POLICY invoice_items_update_authorized
  ON public.invoice_items
  FOR UPDATE
  TO authenticated
  USING (
    clinic_id = (SELECT private.current_clinic_id())
    AND COALESCE((SELECT private.current_user_role()), '') IN ('admin', 'receptionist')
    AND deleted_at IS NULL
    AND EXISTS (
      SELECT 1
      FROM public.invoices AS i
      JOIN public.patients AS p
        ON p.id = i.patient_id
        AND p.clinic_id = i.clinic_id
      WHERE i.id = invoice_items.invoice_id
        AND i.clinic_id = (SELECT private.current_clinic_id())
        AND i.deleted_at IS NULL
        AND p.deleted_at IS NULL
    )
  )
  WITH CHECK (
    clinic_id = (SELECT private.current_clinic_id())
  );

-- Policies on public.payments (admin & receptionist only; dentist has zero access)
DROP POLICY IF EXISTS payments_select_authorized ON public.payments;
CREATE POLICY payments_select_authorized
  ON public.payments
  FOR SELECT
  TO authenticated
  USING (
    clinic_id = (SELECT private.current_clinic_id())
    AND COALESCE((SELECT private.current_user_role()), '') IN ('admin', 'receptionist')
    AND deleted_at IS NULL
    AND EXISTS (
      SELECT 1
      FROM public.invoices AS i
      JOIN public.patients AS p
        ON p.id = i.patient_id
        AND p.clinic_id = i.clinic_id
      WHERE i.id = payments.invoice_id
        AND i.clinic_id = (SELECT private.current_clinic_id())
        AND i.deleted_at IS NULL
        AND p.deleted_at IS NULL
    )
  );

DROP POLICY IF EXISTS payments_insert_authorized ON public.payments;
CREATE POLICY payments_insert_authorized
  ON public.payments
  FOR INSERT
  TO authenticated
  WITH CHECK (
    clinic_id = (SELECT private.current_clinic_id())
    AND COALESCE((SELECT private.current_user_role()), '') IN ('admin', 'receptionist')
    AND deleted_at IS NULL
    AND recorded_by = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1
      FROM public.invoices AS i
      JOIN public.patients AS p
        ON p.id = i.patient_id
        AND p.clinic_id = i.clinic_id
      WHERE i.id = payments.invoice_id
        AND i.clinic_id = (SELECT private.current_clinic_id())
        AND i.deleted_at IS NULL
        AND i.status IN ('issued', 'partially_paid')
        AND p.deleted_at IS NULL
    )
  );

COMMIT;
