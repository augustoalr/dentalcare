BEGIN;

-- ============================================================================
-- T-10: Quotes & Quote Items with Authoritative Server Snapshots, Exact Integer
--       Totals Recalculation, Multi-Clinic RLS, PG 17 Archive Transition Guards,
--       Controlled Status Lifecycle, and Strictly PII-Free Atomic Audit Log
-- Target: PostgreSQL 17 / Supabase (idempotent migration)
-- ============================================================================

-- 1. Multi-clinic relational integrity on public.treatments_catalog
-- Guarantees a quote item cannot pair a Clinic A clinic_id with a Clinic B treatment_id.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint
    WHERE conname = 'treatments_catalog_clinic_id_id_unique'
      AND conrelid = 'public.treatments_catalog'::regclass
  ) THEN
    ALTER TABLE public.treatments_catalog
      ADD CONSTRAINT treatments_catalog_clinic_id_id_unique UNIQUE (clinic_id, id);
  END IF;
END
$$;

-- 2. Atomic per-clinic sequential quote numbering (B-01 & M-01)
CREATE TABLE IF NOT EXISTS private.clinic_quote_sequences (
  clinic_id uuid PRIMARY KEY REFERENCES public.clinics(id) ON DELETE RESTRICT,
  last_number integer NOT NULL DEFAULT 0 CHECK (last_number >= 0)
);

REVOKE ALL ON TABLE private.clinic_quote_sequences
  FROM PUBLIC, anon, authenticated;

-- Authenticated-only sequence helper: unconditionally enforces trigger context
-- and current_clinic_id() without any current_user branching inside SECURITY DEFINER.
CREATE OR REPLACE FUNCTION private.next_quote_number(p_clinic_id uuid)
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
    RAISE EXCEPTION 'Quote sequence helper can only be invoked from an active trigger'
      USING ERRCODE = '42501';
  END IF;

  IF p_clinic_id IS NULL OR p_clinic_id IS DISTINCT FROM private.current_clinic_id() THEN
    RAISE EXCEPTION 'Quote sequence access denied for clinic'
      USING ERRCODE = '42501';
  END IF;

  INSERT INTO private.clinic_quote_sequences (clinic_id, last_number)
  VALUES (p_clinic_id, 1)
  ON CONFLICT (clinic_id)
  DO UPDATE SET last_number = private.clinic_quote_sequences.last_number + 1
  RETURNING last_number INTO v_seq;

  RETURN 'Q-' || pg_catalog.lpad(
    v_seq::text,
    GREATEST(5, pg_catalog.length(v_seq::text)),
    '0'
  );
END;
$$;

-- Owner / service_role sequence helper (NEVER granted to authenticated or anon)
CREATE OR REPLACE FUNCTION private.next_quote_number_privileged(p_clinic_id uuid)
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
    RAISE EXCEPTION 'Privileged quote sequence helper can only be invoked from an active trigger'
      USING ERRCODE = '42501';
  END IF;

  IF p_clinic_id IS NULL THEN
    RAISE EXCEPTION 'clinic_id is required to allocate a quote number'
      USING ERRCODE = '42501';
  END IF;

  INSERT INTO private.clinic_quote_sequences (clinic_id, last_number)
  VALUES (p_clinic_id, 1)
  ON CONFLICT (clinic_id)
  DO UPDATE SET last_number = private.clinic_quote_sequences.last_number + 1
  RETURNING last_number INTO v_seq;

  RETURN 'Q-' || pg_catalog.lpad(
    v_seq::text,
    GREATEST(5, pg_catalog.length(v_seq::text)),
    '0'
  );
END;
$$;

REVOKE ALL ON FUNCTION
  private.next_quote_number(uuid),
  private.next_quote_number_privileged(uuid)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
  private.next_quote_number(uuid)
  TO authenticated;

-- 3. Quotes table with frozen currency, tax, and optional dual-currency snapshot
CREATE TABLE IF NOT EXISTS public.quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES public.clinics(id) ON DELETE RESTRICT,
  patient_id uuid NOT NULL,
  dentist_id uuid NOT NULL,
  quote_number text NOT NULL CHECK (
    length(trim(quote_number)) > 0
    AND length(quote_number) <= 32
    AND quote_number ~ '^[A-Z0-9][A-Z0-9_-]*$'
  ),
  status text NOT NULL DEFAULT 'draft' CHECK (
    status IN ('draft', 'sent', 'accepted', 'rejected', 'expired')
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
  valid_until date CHECK (
    valid_until IS NULL
    OR (valid_until >= DATE '2000-01-01' AND valid_until <= DATE '2100-01-01')
  ),
  notes text CHECK (
    notes IS NULL
    OR (length(trim(notes)) > 0 AND length(notes) <= 2000)
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CONSTRAINT quotes_clinic_id_id_unique
    UNIQUE (clinic_id, id),
  CONSTRAINT quotes_clinic_number_unique
    UNIQUE (clinic_id, quote_number),
  CONSTRAINT quotes_clinic_patient_fkey
    FOREIGN KEY (clinic_id, patient_id)
    REFERENCES public.patients (clinic_id, id)
    ON DELETE RESTRICT,
  CONSTRAINT quotes_clinic_dentist_fkey
    FOREIGN KEY (clinic_id, dentist_id)
    REFERENCES public.profiles (clinic_id, id)
    ON DELETE RESTRICT,
  CONSTRAINT quotes_dual_currency_consistency_check CHECK (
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
  )
);

-- 4. Quote items table with frozen unit prices and exact server-calculated line totals
CREATE TABLE IF NOT EXISTS public.quote_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES public.clinics(id) ON DELETE RESTRICT,
  quote_id uuid NOT NULL,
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
  CONSTRAINT quote_items_clinic_quote_fkey
    FOREIGN KEY (clinic_id, quote_id)
    REFERENCES public.quotes (clinic_id, id)
    ON DELETE RESTRICT,
  CONSTRAINT quote_items_clinic_treatment_fkey
    FOREIGN KEY (clinic_id, treatment_id)
    REFERENCES public.treatments_catalog (clinic_id, id)
    ON DELETE RESTRICT
);

-- 5. Indexes covering 100% of FKs and primary query patterns
CREATE INDEX IF NOT EXISTS idx_quotes_clinic_id
  ON public.quotes (clinic_id);

CREATE INDEX IF NOT EXISTS idx_quotes_clinic_patient_created
  ON public.quotes (clinic_id, patient_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_quotes_clinic_dentist_created
  ON public.quotes (clinic_id, dentist_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_quotes_clinic_active_status
  ON public.quotes (clinic_id, status, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_quotes_clinic_archived
  ON public.quotes (clinic_id, deleted_at DESC)
  WHERE deleted_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_quote_items_clinic_id
  ON public.quote_items (clinic_id);

CREATE INDEX IF NOT EXISTS idx_quote_items_clinic_quote_sort
  ON public.quote_items (clinic_id, quote_id, sort_order, created_at);

CREATE INDEX IF NOT EXISTS idx_quote_items_clinic_treatment
  ON public.quote_items (clinic_id, treatment_id);

-- 6. Statement-scoped archive transition guards (PG 17 WCO_RLS_CONFLICT_CHECK)
CREATE TABLE IF NOT EXISTS private.quote_archive_transitions (
  txid xid8 NOT NULL,
  quote_id uuid NOT NULL,
  PRIMARY KEY (txid, quote_id)
);

CREATE TABLE IF NOT EXISTS private.quote_item_archive_transitions (
  txid xid8 NOT NULL,
  quote_item_id uuid NOT NULL,
  PRIMARY KEY (txid, quote_item_id)
);

REVOKE ALL ON TABLE
  private.quote_archive_transitions,
  private.quote_item_archive_transitions
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.begin_quote_archive_transition(p_quote_id uuid)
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

  IF p_quote_id IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.quotes AS q
    JOIN public.patients AS p
      ON p.id = q.patient_id
      AND p.clinic_id = q.clinic_id
    WHERE q.id = p_quote_id
      AND q.clinic_id = private.current_clinic_id()
      AND q.deleted_at IS NULL
      AND p.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Archive transition denied for quote record'
      USING ERRCODE = '42501';
  END IF;

  PERFORM pg_catalog.set_config('dentalcare.archiving_quote_active', 'on', true);

  INSERT INTO private.quote_archive_transitions (txid, quote_id)
  VALUES (pg_catalog.pg_current_xact_id(), p_quote_id)
  ON CONFLICT (txid, quote_id) DO NOTHING;
END;
$$;

CREATE OR REPLACE FUNCTION private.end_quote_archive_transition(p_quote_id uuid)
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
  IF v_txid IS NOT NULL AND p_quote_id IS NOT NULL THEN
    DELETE FROM private.quote_archive_transitions
    WHERE txid = v_txid
      AND quote_id = p_quote_id;

    IF NOT EXISTS (
      SELECT 1
      FROM private.quote_archive_transitions
      WHERE txid = v_txid
    ) THEN
      PERFORM pg_catalog.set_config('dentalcare.archiving_quote_active', '', true);
    END IF;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION private.is_quote_being_archived(p_quote_id uuid)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_txid xid8;
BEGIN
  IF p_quote_id IS NULL THEN
    RETURN false;
  END IF;

  IF pg_catalog.current_setting('dentalcare.archiving_quote_active', true) IS DISTINCT FROM 'on' THEN
    RETURN false;
  END IF;

  v_txid := pg_catalog.pg_current_xact_id_if_assigned();
  IF v_txid IS NULL THEN
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM private.quote_archive_transitions AS t
    WHERE t.txid = v_txid
      AND t.quote_id = p_quote_id
  );
END;
$$;

CREATE OR REPLACE FUNCTION private.begin_quote_item_archive_transition(p_item_id uuid)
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

  IF p_item_id IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.quote_items AS qi
    JOIN public.quotes AS q
      ON q.id = qi.quote_id
      AND q.clinic_id = qi.clinic_id
    JOIN public.patients AS p
      ON p.id = q.patient_id
      AND p.clinic_id = q.clinic_id
    WHERE qi.id = p_item_id
      AND qi.clinic_id = private.current_clinic_id()
      AND qi.deleted_at IS NULL
      AND q.deleted_at IS NULL
      AND q.status = 'draft'
      AND p.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Archive transition denied for quote item record'
      USING ERRCODE = '42501';
  END IF;

  PERFORM pg_catalog.set_config('dentalcare.archiving_quote_item_active', 'on', true);

  INSERT INTO private.quote_item_archive_transitions (txid, quote_item_id)
  VALUES (pg_catalog.pg_current_xact_id(), p_item_id)
  ON CONFLICT (txid, quote_item_id) DO NOTHING;
END;
$$;

CREATE OR REPLACE FUNCTION private.end_quote_item_archive_transition(p_item_id uuid)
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
    DELETE FROM private.quote_item_archive_transitions
    WHERE txid = v_txid
      AND quote_item_id = p_item_id;

    IF NOT EXISTS (
      SELECT 1
      FROM private.quote_item_archive_transitions
      WHERE txid = v_txid
    ) THEN
      PERFORM pg_catalog.set_config('dentalcare.archiving_quote_item_active', '', true);
    END IF;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION private.is_quote_item_being_archived(p_item_id uuid)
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

  IF pg_catalog.current_setting('dentalcare.archiving_quote_item_active', true) IS DISTINCT FROM 'on' THEN
    RETURN false;
  END IF;

  v_txid := pg_catalog.pg_current_xact_id_if_assigned();
  IF v_txid IS NULL THEN
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM private.quote_item_archive_transitions AS t
    WHERE t.txid = v_txid
      AND t.quote_item_id = p_item_id
  );
END;
$$;

REVOKE ALL ON FUNCTION
  private.begin_quote_archive_transition(uuid),
  private.end_quote_archive_transition(uuid),
  private.is_quote_being_archived(uuid),
  private.begin_quote_item_archive_transition(uuid),
  private.end_quote_item_archive_transition(uuid),
  private.is_quote_item_being_archived(uuid)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
  private.begin_quote_archive_transition(uuid),
  private.end_quote_archive_transition(uuid),
  private.is_quote_being_archived(uuid),
  private.begin_quote_item_archive_transition(uuid),
  private.end_quote_item_archive_transition(uuid),
  private.is_quote_item_being_archived(uuid)
  TO authenticated;

-- 7. Triggers on public.quotes (SECURITY INVOKER, SET search_path = '')
CREATE OR REPLACE FUNCTION private.enforce_quote_defaults()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_clinic record;
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    NEW.created_at := pg_catalog.now();
    NEW.updated_at := pg_catalog.now();
    NEW.status := 'draft';
    NEW.subtotal_cents := 0;
    NEW.tax_cents := 0;
    NEW.total_cents := 0;

    -- B-01: Read and validate active clinic FIRST (under RLS) before touching sequence
    SELECT
      c.currency_code,
      c.currency_symbol,
      c.tax_rate_bps,
      c.tax_label,
      c.secondary_currency_code,
      c.secondary_currency_symbol,
      c.exchange_rate_micros
    INTO v_clinic
    FROM public.clinics AS c
    WHERE c.id = NEW.clinic_id
      AND c.deleted_at IS NULL;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Active clinic not found or access denied for quote creation'
        USING ERRCODE = '42501';
    END IF;

    NEW.currency_code := v_clinic.currency_code;
    NEW.currency_symbol := v_clinic.currency_symbol;
    NEW.tax_rate_bps := v_clinic.tax_rate_bps;
    NEW.tax_label := v_clinic.tax_label;
    NEW.secondary_currency_code := v_clinic.secondary_currency_code;
    NEW.secondary_currency_symbol := v_clinic.secondary_currency_symbol;
    NEW.exchange_rate_micros := v_clinic.exchange_rate_micros;

    NEW.quote_number := private.next_quote_number(NEW.clinic_id);
  ELSE
    -- Owner / service_role path: snapshot from public.clinics when omitted, then sequence
    IF NEW.currency_code IS NULL THEN
      SELECT
        c.currency_code,
        c.currency_symbol,
        c.tax_rate_bps,
        c.tax_label,
        c.secondary_currency_code,
        c.secondary_currency_symbol,
        c.exchange_rate_micros
      INTO v_clinic
      FROM public.clinics AS c
      WHERE c.id = NEW.clinic_id;

      IF FOUND THEN
        NEW.currency_code := v_clinic.currency_code;
        NEW.currency_symbol := v_clinic.currency_symbol;
        NEW.tax_rate_bps := v_clinic.tax_rate_bps;
        NEW.tax_label := v_clinic.tax_label;
        NEW.secondary_currency_code := v_clinic.secondary_currency_code;
        NEW.secondary_currency_symbol := v_clinic.secondary_currency_symbol;
        NEW.exchange_rate_micros := v_clinic.exchange_rate_micros;
      END IF;
    END IF;

    IF NEW.quote_number IS NULL OR pg_catalog.length(pg_catalog.btrim(NEW.quote_number)) = 0 THEN
      NEW.quote_number := private.next_quote_number_privileged(NEW.clinic_id);
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.guard_quote_update()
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
    OR NEW.quote_number IS DISTINCT FROM OLD.quote_number
    OR NEW.currency_code IS DISTINCT FROM OLD.currency_code
    OR NEW.currency_symbol IS DISTINCT FROM OLD.currency_symbol
    OR NEW.tax_rate_bps IS DISTINCT FROM OLD.tax_rate_bps
    OR NEW.tax_label IS DISTINCT FROM OLD.tax_label
    OR NEW.secondary_currency_code IS DISTINCT FROM OLD.secondary_currency_code
    OR NEW.secondary_currency_symbol IS DISTINCT FROM OLD.secondary_currency_symbol
    OR NEW.exchange_rate_micros IS DISTINCT FROM OLD.exchange_rate_micros
    OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Immutable snapshot or identity columns cannot be modified on quotes'
      USING ERRCODE = '42501';
  END IF;

  IF current_user IN ('authenticated', 'anon') THEN
    -- Authoritative totals protection: block direct client tampering (depth = 1)
    IF pg_catalog.pg_trigger_depth() = 1
      AND (
        NEW.subtotal_cents IS DISTINCT FROM OLD.subtotal_cents
        OR NEW.tax_cents IS DISTINCT FROM OLD.tax_cents
        OR NEW.total_cents IS DISTINCT FROM OLD.total_cents
      ) THEN
      RAISE EXCEPTION 'Quote totals are calculated authoritatively on the server and cannot be edited directly'
        USING ERRCODE = '42501';
    END IF;

    IF OLD.deleted_at IS NOT NULL THEN
      -- Pure admin-only restoration while parent patient is active
      IF NOT (
        private.is_clinic_admin()
        AND NEW.deleted_at IS NULL
        AND (pg_catalog.to_jsonb(NEW) - 'deleted_at' - 'updated_at')
          IS NOT DISTINCT FROM (pg_catalog.to_jsonb(OLD) - 'deleted_at' - 'updated_at')
        AND EXISTS (
          SELECT 1
          FROM public.patients AS p
          WHERE p.id = OLD.patient_id
            AND p.clinic_id = OLD.clinic_id
            AND p.deleted_at IS NULL
        )
      ) THEN
        RAISE EXCEPTION 'Archived quotes can only be restored by a clinic admin without modifying other columns while the patient is active'
          USING ERRCODE = '42501';
      END IF;
    ELSIF OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN
      -- Pure archive only: block simultaneous mutation of any other column
      IF (pg_catalog.to_jsonb(NEW) - 'deleted_at' - 'updated_at')
        IS DISTINCT FROM (pg_catalog.to_jsonb(OLD) - 'deleted_at' - 'updated_at') THEN
        RAISE EXCEPTION 'Quotes can only be archived without modifying other columns'
          USING ERRCODE = '42501';
      END IF;

      PERFORM private.begin_quote_archive_transition(NEW.id);
    ELSE
      -- Active quote UPDATE (OLD.deleted_at IS NULL AND NEW.deleted_at IS NULL)
      IF OLD.status = 'draft' THEN
        IF NEW.dentist_id IS DISTINCT FROM OLD.dentist_id THEN
          IF NOT EXISTS (
            SELECT 1
            FROM public.profiles AS d
            WHERE d.id = NEW.dentist_id
              AND d.clinic_id = OLD.clinic_id
              AND d.role IN ('dentist', 'admin')
              AND d.is_active = true
              AND d.deleted_at IS NULL
          ) THEN
            RAISE EXCEPTION 'Assigned dentist must be an active dentist or admin profile in the same clinic'
              USING ERRCODE = '42501';
          END IF;
        END IF;

        IF NEW.status IN ('sent', 'accepted') THEN
          IF NOT EXISTS (
            SELECT 1
            FROM public.quote_items AS qi
            WHERE qi.quote_id = OLD.id
              AND qi.clinic_id = OLD.clinic_id
              AND qi.deleted_at IS NULL
          ) THEN
            RAISE EXCEPTION 'Quotes require at least one active item before transitioning to sent or accepted'
              USING ERRCODE = '23514';
          END IF;
        END IF;
      ELSIF OLD.status = 'sent' THEN
        IF NOT (
          NEW.status IN ('accepted', 'rejected', 'expired')
          AND (pg_catalog.to_jsonb(NEW) - 'status' - 'updated_at')
            IS NOT DISTINCT FROM (pg_catalog.to_jsonb(OLD) - 'status' - 'updated_at')
        ) THEN
          RAISE EXCEPTION 'Sent quotes only allow pure status transitions to accepted, rejected, or expired'
            USING ERRCODE = '42501';
        END IF;
      ELSE
        -- M-03: Terminal frozen states ('accepted', 'rejected', 'expired')
        -- Unconditionally block any active UPDATE (no no-op exception).
        RAISE EXCEPTION 'Terminal quotes (accepted, rejected, expired) are frozen and cannot be modified'
          USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.log_quote_change()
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
        'quote.created',
        'quote',
        NEW.id,
        pg_catalog.jsonb_build_object(
          'quote_number', NEW.quote_number,
          'status', NEW.status,
          'currency_code', NEW.currency_code,
          'tax_rate_bps', NEW.tax_rate_bps
        )
      );
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN
      PERFORM private.end_quote_archive_transition(NEW.id);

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
          'quote.archived',
          'quote',
          NEW.id,
          pg_catalog.jsonb_build_object('quote_number', NEW.quote_number)
        );
      END IF;
    ELSIF OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL THEN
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
          'quote.restored',
          'quote',
          NEW.id,
          pg_catalog.jsonb_build_object('quote_number', NEW.quote_number)
        );
      END IF;
    ELSIF OLD.deleted_at IS NULL AND NEW.deleted_at IS NULL THEN
      IF v_actor_id IS NOT NULL AND NEW.status IS DISTINCT FROM OLD.status THEN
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
          'quote.status_changed',
          'quote',
          NEW.id,
          pg_catalog.jsonb_build_object(
            'quote_number', NEW.quote_number,
            'before', OLD.status,
            'after', NEW.status,
            'total_cents', NEW.total_cents
          )
        );
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- 8. Triggers on public.quote_items (SECURITY INVOKER, SET search_path = '')
CREATE OR REPLACE FUNCTION private.enforce_quote_item_defaults()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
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

  IF current_user IN ('authenticated', 'anon') THEN
    NEW.created_at := pg_catalog.now();
    NEW.updated_at := pg_catalog.now();
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.guard_quote_item_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.clinic_id IS DISTINCT FROM OLD.clinic_id
    OR NEW.quote_id IS DISTINCT FROM OLD.quote_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Immutable columns (id, clinic_id, quote_id, created_at) cannot be modified on quote_items'
      USING ERRCODE = '42501';
  END IF;

  IF current_user IN ('authenticated', 'anon') THEN
    IF OLD.deleted_at IS NOT NULL THEN
      RAISE EXCEPTION 'Removed quote items cannot be modified or reactivated'
        USING ERRCODE = '42501';
    END IF;

    -- Parent quote must still be active and in draft status
    IF NOT EXISTS (
      SELECT 1
      FROM public.quotes AS q
      WHERE q.id = OLD.quote_id
        AND q.clinic_id = OLD.clinic_id
        AND q.deleted_at IS NULL
        AND q.status = 'draft'
    ) THEN
      RAISE EXCEPTION 'Quote items can only be modified while the parent quote is active and in draft status'
        USING ERRCODE = '42501';
    END IF;

    IF OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN
      -- Pure archive of draft line item
      IF (pg_catalog.to_jsonb(NEW) - 'deleted_at' - 'updated_at')
        IS DISTINCT FROM (pg_catalog.to_jsonb(OLD) - 'deleted_at' - 'updated_at') THEN
        RAISE EXCEPTION 'Quote items can only be removed without modifying other columns'
          USING ERRCODE = '42501';
      END IF;

      PERFORM private.begin_quote_item_archive_transition(NEW.id);
    ELSE
      -- Active line item edit: validate new treatment_id against active catalog (M-02)
      IF NEW.treatment_id IS DISTINCT FROM OLD.treatment_id AND NEW.treatment_id IS NOT NULL THEN
        IF NOT EXISTS (
          SELECT 1
          FROM public.treatments_catalog AS t
          WHERE t.id = NEW.treatment_id
            AND t.clinic_id = OLD.clinic_id
            AND t.deleted_at IS NULL
            AND t.is_active = true
        ) THEN
          RAISE EXCEPTION 'Assigned treatment must be an active treatment in the same clinic catalog'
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

CREATE OR REPLACE FUNCTION private.sync_quote_totals_from_items()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_tax_rate_bps integer;
  v_subtotal_cents bigint;
  v_tax_cents bigint;
BEGIN
  IF TG_OP = 'UPDATE'
    AND OLD.deleted_at IS NULL
    AND NEW.deleted_at IS NOT NULL
    AND current_user IN ('authenticated', 'anon') THEN
    PERFORM private.end_quote_item_archive_transition(NEW.id);
  END IF;

  SELECT q.tax_rate_bps
  INTO v_tax_rate_bps
  FROM public.quotes AS q
  WHERE q.id = NEW.quote_id
    AND q.clinic_id = NEW.clinic_id;

  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(SUM(qi.line_total_cents), 0)::bigint
  INTO v_subtotal_cents
  FROM public.quote_items AS qi
  WHERE qi.quote_id = NEW.quote_id
    AND qi.clinic_id = NEW.clinic_id
    AND qi.deleted_at IS NULL;

  -- Exact half-up rounding using numeric intermediate (100% parity with JS BigInt)
  v_tax_cents := pg_catalog.trunc(
    (v_subtotal_cents::numeric * v_tax_rate_bps::numeric + 5000) / 10000
  )::bigint;

  UPDATE public.quotes
  SET subtotal_cents = v_subtotal_cents,
      tax_cents = v_tax_cents,
      total_cents = v_subtotal_cents + v_tax_cents
  WHERE id = NEW.quote_id
    AND clinic_id = NEW.clinic_id;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION
  private.enforce_quote_defaults(),
  private.guard_quote_update(),
  private.log_quote_change(),
  private.enforce_quote_item_defaults(),
  private.guard_quote_item_update(),
  private.sync_quote_totals_from_items()
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER trg_quotes_05_enforce_defaults
  BEFORE INSERT ON public.quotes
  FOR EACH ROW
  EXECUTE FUNCTION private.enforce_quote_defaults();

CREATE OR REPLACE TRIGGER trg_quotes_10_guard_update
  BEFORE UPDATE ON public.quotes
  FOR EACH ROW
  EXECUTE FUNCTION private.guard_quote_update();

CREATE OR REPLACE TRIGGER trg_quotes_20_set_updated_at
  BEFORE UPDATE ON public.quotes
  FOR EACH ROW
  EXECUTE FUNCTION private.set_updated_at();

CREATE OR REPLACE TRIGGER trg_quotes_30_audit_changes
  AFTER INSERT OR UPDATE ON public.quotes
  FOR EACH ROW
  EXECUTE FUNCTION private.log_quote_change();

CREATE OR REPLACE TRIGGER trg_quote_items_05_enforce_defaults
  BEFORE INSERT ON public.quote_items
  FOR EACH ROW
  EXECUTE FUNCTION private.enforce_quote_item_defaults();

CREATE OR REPLACE TRIGGER trg_quote_items_10_guard_update
  BEFORE UPDATE ON public.quote_items
  FOR EACH ROW
  EXECUTE FUNCTION private.guard_quote_item_update();

CREATE OR REPLACE TRIGGER trg_quote_items_20_set_updated_at
  BEFORE UPDATE ON public.quote_items
  FOR EACH ROW
  EXECUTE FUNCTION private.set_updated_at();

CREATE OR REPLACE TRIGGER trg_quote_items_30_sync_totals
  AFTER INSERT OR UPDATE ON public.quote_items
  FOR EACH ROW
  EXECUTE FUNCTION private.sync_quote_totals_from_items();

-- 9. Row Level Security and explicit least-privilege GRANTs (NEVER GRANT DELETE)
ALTER TABLE public.quotes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quote_items ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.quotes, public.quote_items
  FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE ON public.quotes, public.quote_items
  TO authenticated;

DROP POLICY IF EXISTS quotes_select_same_clinic ON public.quotes;
CREATE POLICY quotes_select_same_clinic
  ON public.quotes
  FOR SELECT
  TO authenticated
  USING (
    clinic_id = (SELECT private.current_clinic_id())
    AND EXISTS (
      SELECT 1
      FROM public.patients AS p
      WHERE p.id = quotes.patient_id
        AND p.clinic_id = (SELECT private.current_clinic_id())
        AND p.deleted_at IS NULL
    )
    AND (
      deleted_at IS NULL
      OR (SELECT private.is_clinic_admin())
      OR private.is_quote_being_archived(id)
    )
  );

DROP POLICY IF EXISTS quotes_insert_same_clinic ON public.quotes;
CREATE POLICY quotes_insert_same_clinic
  ON public.quotes
  FOR INSERT
  TO authenticated
  WITH CHECK (
    clinic_id = (SELECT private.current_clinic_id())
    AND deleted_at IS NULL
    AND status = 'draft'
    AND EXISTS (
      SELECT 1
      FROM public.patients AS p
      WHERE p.id = quotes.patient_id
        AND p.clinic_id = (SELECT private.current_clinic_id())
        AND p.deleted_at IS NULL
    )
    AND EXISTS (
      SELECT 1
      FROM public.profiles AS d
      WHERE d.id = quotes.dentist_id
        AND d.clinic_id = (SELECT private.current_clinic_id())
        AND d.role IN ('dentist', 'admin')
        AND d.is_active = true
        AND d.deleted_at IS NULL
    )
  );

DROP POLICY IF EXISTS quotes_update_same_clinic ON public.quotes;
CREATE POLICY quotes_update_same_clinic
  ON public.quotes
  FOR UPDATE
  TO authenticated
  USING (
    clinic_id = (SELECT private.current_clinic_id())
    AND EXISTS (
      SELECT 1
      FROM public.patients AS p
      WHERE p.id = quotes.patient_id
        AND p.clinic_id = (SELECT private.current_clinic_id())
        AND p.deleted_at IS NULL
    )
    AND (
      deleted_at IS NULL
      OR (SELECT private.is_clinic_admin())
    )
  )
  WITH CHECK (
    clinic_id = (SELECT private.current_clinic_id())
  );

DROP POLICY IF EXISTS quote_items_select_same_clinic ON public.quote_items;
CREATE POLICY quote_items_select_same_clinic
  ON public.quote_items
  FOR SELECT
  TO authenticated
  USING (
    clinic_id = (SELECT private.current_clinic_id())
    AND (
      deleted_at IS NULL
      OR private.is_quote_item_being_archived(id)
    )
    AND EXISTS (
      SELECT 1
      FROM public.quotes AS q
      JOIN public.patients AS p
        ON p.id = q.patient_id
        AND p.clinic_id = q.clinic_id
      WHERE q.id = quote_items.quote_id
        AND q.clinic_id = (SELECT private.current_clinic_id())
        AND p.deleted_at IS NULL
        AND (
          q.deleted_at IS NULL
          OR (SELECT private.is_clinic_admin())
        )
    )
  );

DROP POLICY IF EXISTS quote_items_insert_same_clinic ON public.quote_items;
CREATE POLICY quote_items_insert_same_clinic
  ON public.quote_items
  FOR INSERT
  TO authenticated
  WITH CHECK (
    clinic_id = (SELECT private.current_clinic_id())
    AND deleted_at IS NULL
    AND EXISTS (
      SELECT 1
      FROM public.quotes AS q
      JOIN public.patients AS p
        ON p.id = q.patient_id
        AND p.clinic_id = q.clinic_id
      WHERE q.id = quote_items.quote_id
        AND q.clinic_id = (SELECT private.current_clinic_id())
        AND q.deleted_at IS NULL
        AND q.status = 'draft'
        AND p.deleted_at IS NULL
    )
    AND (
      treatment_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.treatments_catalog AS t
        WHERE t.id = quote_items.treatment_id
          AND t.clinic_id = (SELECT private.current_clinic_id())
          AND t.deleted_at IS NULL
          AND t.is_active = true
      )
    )
  );

-- B-02: Intentionally do NOT filter `q.status = 'draft'` in USING so attempts to
-- edit/remove items on non-draft visible quotes reach `guard_quote_item_update()`
-- and fail explicitly with PostgreSQL 42501 rather than silently returning rowCount = 0.
DROP POLICY IF EXISTS quote_items_update_same_clinic ON public.quote_items;
CREATE POLICY quote_items_update_same_clinic
  ON public.quote_items
  FOR UPDATE
  TO authenticated
  USING (
    clinic_id = (SELECT private.current_clinic_id())
    AND deleted_at IS NULL
    AND EXISTS (
      SELECT 1
      FROM public.quotes AS q
      JOIN public.patients AS p
        ON p.id = q.patient_id
        AND p.clinic_id = q.clinic_id
      WHERE q.id = quote_items.quote_id
        AND q.clinic_id = (SELECT private.current_clinic_id())
        AND q.deleted_at IS NULL
        AND p.deleted_at IS NULL
    )
  )
  WITH CHECK (
    clinic_id = (SELECT private.current_clinic_id())
  );

COMMIT;
