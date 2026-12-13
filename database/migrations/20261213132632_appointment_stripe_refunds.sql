BEGIN;

CREATE SCHEMA IF NOT EXISTS private;

-- Checkout records establish which payment belongs to a booking. All readers
-- and writers of this table go through server routes.
ALTER TABLE public.stripe_checkout_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.stripe_checkout_sessions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.stripe_checkout_sessions TO service_role;

CREATE TABLE IF NOT EXISTS public.appointment_stripe_refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  appointment_id uuid NOT NULL UNIQUE REFERENCES public.appointments(id) ON DELETE RESTRICT,
  checkout_session_id text UNIQUE,
  payment_intent_id text UNIQUE,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'pending', 'succeeded', 'failed', 'requires_action')),
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  refunded_cents integer NOT NULL DEFAULT 0 CHECK (refunded_cents BETWEEN 0 AND amount_cents),
  created_at timestamptz NOT NULL DEFAULT now(),
  refunded_at timestamptz,
  next_attempt_at timestamptz DEFAULT now(),
  lease_id uuid,
  last_error text,
  CHECK (status <> 'succeeded' OR (refunded_cents = amount_cents AND refunded_at IS NOT NULL))
);

ALTER TABLE public.appointment_stripe_refunds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.appointment_stripe_refunds FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE ON public.appointment_stripe_refunds TO service_role;

CREATE INDEX IF NOT EXISTS appointment_stripe_refunds_due_idx
  ON public.appointment_stripe_refunds (next_attempt_at, id) WHERE next_attempt_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS stripe_checkout_sessions_appointment_idx
  ON public.stripe_checkout_sessions (appointment_id) WHERE appointment_id IS NOT NULL;

-- The guest RPC is the only writer of cancellation audit entries. This runs
-- in the same transaction, so a saved cancellation cannot lose its refund.
CREATE OR REPLACE FUNCTION private.queue_appointment_stripe_refund() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.appointment_stripe_refunds (appointment_id, checkout_session_id, payment_intent_id, amount_cents)
  SELECT a.id, c.stripe_checkout_session_id,
    CASE WHEN c.stripe_checkout_session_id IS NOT NULL THEN c.stripe_payment_intent_id ELSE a.stripe_payment_intent_id END,
    coalesce(c.amount_cents, a.amount_paid_cents)
  FROM public.appointments a
  LEFT JOIN LATERAL (
    SELECT stripe_checkout_session_id, stripe_payment_intent_id, amount_cents
    FROM public.stripe_checkout_sessions
    WHERE appointment_id = a.id AND checkout_type = 'appointment' AND status = 'completed' AND currency = 'eur'
      AND (a.stripe_checkout_session_id IS NULL OR stripe_checkout_session_id = a.stripe_checkout_session_id)
    ORDER BY completed_at DESC NULLS LAST, id
    LIMIT 1
  ) c ON true
  WHERE a.id = NEW.appointment_id AND a.status = 'cancelled'
    AND a.payment_status IN ('paid', 'partial')
    AND (c.stripe_checkout_session_id IS NOT NULL OR (a.payment_method = 'stripe' AND a.stripe_payment_intent_id IS NOT NULL))
    AND coalesce(c.amount_cents, a.amount_paid_cents) > 0
  ON CONFLICT (appointment_id) DO NOTHING;
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION private.queue_appointment_stripe_refund() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS queue_appointment_stripe_refund ON public.appointment_client_changes;
CREATE TRIGGER queue_appointment_stripe_refund AFTER INSERT ON public.appointment_client_changes
  FOR EACH ROW WHEN (NEW.action = 'cancel') EXECUTE FUNCTION private.queue_appointment_stripe_refund();

CREATE OR REPLACE FUNCTION public.claim_appointment_stripe_refunds(p_appointment_id uuid DEFAULT NULL, p_limit integer DEFAULT 10)
RETURNS SETOF public.appointment_stripe_refunds LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  WITH due AS (
    SELECT id FROM public.appointment_stripe_refunds
    WHERE next_attempt_at <= now() AND (p_appointment_id IS NULL OR appointment_id = p_appointment_id)
    ORDER BY next_attempt_at, id
    LIMIT greatest(1, least(coalesce(p_limit, 10), 20))
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.appointment_stripe_refunds r
  SET lease_id = gen_random_uuid(), next_attempt_at = now() + interval '3 minutes'
  FROM due WHERE r.id = due.id RETURNING r.*;
$$;

REVOKE ALL ON FUNCTION public.claim_appointment_stripe_refunds(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_appointment_stripe_refunds(uuid, integer) TO service_role;

-- A reactivated or deleted booking would hide the refund or reuse a payment
-- already being returned. Keep the cancelled booking as the financial record.
CREATE OR REPLACE FUNCTION private.keep_refunded_appointment_cancelled() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.appointment_stripe_refunds WHERE appointment_id = NEW.id) THEN
    RAISE EXCEPTION USING ERRCODE = '23514',
      MESSAGE = 'Ce rendez-vous fait l’objet d’un remboursement Stripe. Créez un nouveau rendez-vous.';
  END IF;
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION private.keep_refunded_appointment_cancelled() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS keep_refunded_appointment_cancelled ON public.appointments;
CREATE TRIGGER keep_refunded_appointment_cancelled BEFORE UPDATE OF status ON public.appointments
  FOR EACH ROW WHEN (OLD.status = 'cancelled' AND NEW.status IS DISTINCT FROM OLD.status)
  EXECUTE FUNCTION private.keep_refunded_appointment_cancelled();

NOTIFY pgrst, 'reload schema';
COMMIT;
