BEGIN;

-- ============================================================================
-- T-09b: Optional dual-currency configuration per clinic (integer micros rate)
-- Target: PostgreSQL 17 / Supabase (idempotent migration)
-- ============================================================================

-- 1. Optional dual-currency columns on public.clinics (zero floating point)
ALTER TABLE public.clinics
  ADD COLUMN IF NOT EXISTS secondary_currency_code text,
  ADD COLUMN IF NOT EXISTS secondary_currency_symbol text,
  ADD COLUMN IF NOT EXISTS exchange_rate_micros bigint,
  ADD COLUMN IF NOT EXISTS exchange_rate_updated_at timestamptz;

-- 2. Strict all-or-nothing CHECK constraint (idempotent)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.clinics'::regclass
      AND conname = 'clinics_dual_currency_consistency_check'
  ) THEN
    ALTER TABLE public.clinics
      ADD CONSTRAINT clinics_dual_currency_consistency_check
      CHECK (
        (
          secondary_currency_code IS NULL
          AND secondary_currency_symbol IS NULL
          AND exchange_rate_micros IS NULL
          AND exchange_rate_updated_at IS NULL
        )
        OR (
          secondary_currency_code IS NOT NULL
          AND secondary_currency_symbol IS NOT NULL
          AND exchange_rate_micros IS NOT NULL
          AND exchange_rate_updated_at IS NOT NULL
          AND secondary_currency_code ~ '^[A-Z]{3}$'
          AND secondary_currency_code <> currency_code
          AND length(trim(secondary_currency_symbol)) > 0
          AND length(secondary_currency_symbol) <= 10
          AND exchange_rate_micros >= 1
          AND exchange_rate_micros <= 999999999999999
        )
      );
  END IF;
END
$$;

-- 3. Integrity, timestamp anti-spoofing, and dedicated atomic audit triggers
CREATE OR REPLACE FUNCTION private.enforce_clinic_dual_currency_defaults()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF NEW.secondary_currency_code IS NULL
    AND NEW.secondary_currency_symbol IS NULL
    AND NEW.exchange_rate_micros IS NULL THEN
    IF current_user IN ('authenticated', 'anon') THEN
      NEW.exchange_rate_updated_at := NULL;
    END IF;
  ELSE
    IF current_user IN ('authenticated', 'anon')
      OR NEW.exchange_rate_updated_at IS NULL THEN
      NEW.exchange_rate_updated_at := pg_catalog.now();
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.guard_clinic_dual_currency_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF NEW.secondary_currency_code IS NULL
    AND NEW.secondary_currency_symbol IS NULL
    AND NEW.exchange_rate_micros IS NULL THEN
    NEW.exchange_rate_updated_at := NULL;
  ELSIF NEW.secondary_currency_code IS DISTINCT FROM OLD.secondary_currency_code
    OR NEW.secondary_currency_symbol IS DISTINCT FROM OLD.secondary_currency_symbol
    OR NEW.exchange_rate_micros IS DISTINCT FROM OLD.exchange_rate_micros THEN
    IF current_user IN ('authenticated', 'anon') THEN
      NEW.exchange_rate_updated_at := pg_catalog.now();
    ELSIF NEW.exchange_rate_updated_at IS NULL
      OR NEW.exchange_rate_updated_at IS NOT DISTINCT FROM OLD.exchange_rate_updated_at THEN
      NEW.exchange_rate_updated_at := pg_catalog.now();
    END IF;
  ELSE
    IF current_user IN ('authenticated', 'anon') THEN
      NEW.exchange_rate_updated_at := OLD.exchange_rate_updated_at;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.log_clinic_dual_currency_change()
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
  IF v_actor_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.secondary_currency_code IS NOT DISTINCT FROM OLD.secondary_currency_code
    AND NEW.secondary_currency_symbol IS NOT DISTINCT FROM OLD.secondary_currency_symbol
    AND NEW.exchange_rate_micros IS NOT DISTINCT FROM OLD.exchange_rate_micros THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.audit_log (
    clinic_id,
    actor_id,
    action,
    entity_type,
    entity_id,
    metadata_json
  )
  VALUES (
    NEW.id,
    v_actor_id,
    'clinic.dual_currency_updated',
    'clinic',
    NEW.id,
    pg_catalog.jsonb_build_object(
      'before', pg_catalog.jsonb_build_object(
        'secondary_currency_code', OLD.secondary_currency_code,
        'secondary_currency_symbol', OLD.secondary_currency_symbol,
        'exchange_rate_micros', OLD.exchange_rate_micros
      ),
      'after', pg_catalog.jsonb_build_object(
        'secondary_currency_code', NEW.secondary_currency_code,
        'secondary_currency_symbol', NEW.secondary_currency_symbol,
        'exchange_rate_micros', NEW.exchange_rate_micros
      )
    )
  );

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION
  private.enforce_clinic_dual_currency_defaults(),
  private.guard_clinic_dual_currency_update(),
  private.log_clinic_dual_currency_change()
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER trg_clinics_05_enforce_dual_currency_defaults
  BEFORE INSERT ON public.clinics
  FOR EACH ROW
  EXECUTE FUNCTION private.enforce_clinic_dual_currency_defaults();

CREATE OR REPLACE TRIGGER trg_clinics_15_guard_dual_currency
  BEFORE UPDATE ON public.clinics
  FOR EACH ROW
  EXECUTE FUNCTION private.guard_clinic_dual_currency_update();

CREATE OR REPLACE TRIGGER trg_clinics_35_audit_dual_currency
  AFTER UPDATE ON public.clinics
  FOR EACH ROW
  EXECUTE FUNCTION private.log_clinic_dual_currency_change();

COMMIT;
