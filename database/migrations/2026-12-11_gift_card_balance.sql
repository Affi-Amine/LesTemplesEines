-- Gift cards with a balance, free-amount cards, salon pickup of physical gifts
--
-- 1. gift_cards.balance_cents: what is left on the card. A card is fully used
--    only when it reaches 0 €. Existing cards start with their full value when
--    still active, 0 when already used.
-- 2. gift_cards.kind: 'service' (a prestation is offered, as before) or
--    'amount' (a free amount, 35 € minimum, spent on any prestation).
-- 3. gift_card_transactions: every debit and refund, with the salon and the
--    booking, so each salon sees the balance and the history.
-- 4. gift_card_debit(): the only way to spend a card. It locks the card row,
--    so two salons can never spend the same balance at the same time.
-- 5. Cancelling a booking gives the amount taken from a card back to it.
-- 6. The till (admin_checkout_appointment_atomic) now requires the card code
--    for a "Carte cadeau" payment and debits the card in the same transaction.
-- 7. gift_card_addon_orders.pickup_salon_id: a physical gift collected at the
--    salon the buyer chose, instead of being shipped.
--
-- The code checks for gift_card_transactions and keeps the previous behaviour
-- until this migration has run.

BEGIN;

-- 1-2. Balance and kind ------------------------------------------------------
ALTER TABLE public.gift_cards ALTER COLUMN service_id DROP NOT NULL;
ALTER TABLE public.gift_cards ADD COLUMN IF NOT EXISTS kind VARCHAR(10) NOT NULL DEFAULT 'service';
ALTER TABLE public.gift_cards ADD COLUMN IF NOT EXISTS balance_cents INTEGER;

UPDATE public.gift_cards
SET balance_cents = CASE WHEN status = 'active' AND used_at IS NULL THEN amount_cents ELSE 0 END
WHERE balance_cents IS NULL;

ALTER TABLE public.gift_cards ALTER COLUMN balance_cents SET NOT NULL;
ALTER TABLE public.gift_cards DROP CONSTRAINT IF EXISTS gift_cards_kind_check;
ALTER TABLE public.gift_cards ADD CONSTRAINT gift_cards_kind_check
  CHECK (kind IN ('service', 'amount') AND (kind = 'amount' OR service_id IS NOT NULL));
ALTER TABLE public.gift_cards DROP CONSTRAINT IF EXISTS gift_cards_balance_check;
ALTER TABLE public.gift_cards ADD CONSTRAINT gift_cards_balance_check
  CHECK (balance_cents >= 0 AND balance_cents <= amount_cents);

-- A card inserted without a balance (older code paths) starts full.
CREATE OR REPLACE FUNCTION public.gift_cards_default_balance() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.balance_cents IS NULL THEN
    NEW.balance_cents := CASE WHEN NEW.status = 'active' THEN NEW.amount_cents ELSE 0 END;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS gift_cards_default_balance ON public.gift_cards;
CREATE TRIGGER gift_cards_default_balance BEFORE INSERT ON public.gift_cards
  FOR EACH ROW EXECUTE FUNCTION public.gift_cards_default_balance();

-- 3. History -------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.gift_card_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gift_card_id UUID NOT NULL REFERENCES public.gift_cards(id) ON DELETE CASCADE,
  kind VARCHAR(10) NOT NULL CHECK (kind IN ('debit', 'refund')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  balance_after_cents INTEGER NOT NULL CHECK (balance_after_cents >= 0),
  appointment_id UUID REFERENCES public.appointments(id) ON DELETE SET NULL,
  salon_id UUID REFERENCES public.salons(id) ON DELETE SET NULL,
  staff_id UUID REFERENCES public.staff(id) ON DELETE SET NULL,
  -- booking: online or agenda booking with the code; checkout: paid at the till;
  -- cancellation: refunded because the booking was cancelled; correction: undone after a failed booking.
  source VARCHAR(20) NOT NULL CHECK (source IN ('booking', 'checkout', 'cancellation', 'correction')),
  -- Set on a debit once it has been given back, so it is never refunded twice.
  refunded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_gift_card_transactions_card ON public.gift_card_transactions (gift_card_id, created_at);
CREATE INDEX IF NOT EXISTS idx_gift_card_transactions_appointment ON public.gift_card_transactions (appointment_id) WHERE appointment_id IS NOT NULL;

-- Cards already used keep a trace of that use.
INSERT INTO public.gift_card_transactions (gift_card_id, kind, amount_cents, balance_after_cents, appointment_id, salon_id, source, created_at)
SELECT g.id, 'debit', g.amount_cents, 0, g.redeemed_appointment_id, a.salon_id, 'booking', COALESCE(g.used_at, g.updated_at, NOW())
FROM public.gift_cards g
LEFT JOIN public.appointments a ON a.id = g.redeemed_appointment_id
WHERE g.status = 'used' AND g.amount_cents > 0
  AND NOT EXISTS (SELECT 1 FROM public.gift_card_transactions t WHERE t.gift_card_id = g.id);

-- 4. Spending a card ---------------------------------------------------------------
-- p_allow_partial: take what is left when the amount is higher (online booking,
-- the rest is paid at the salon). Without it a too-high amount is refused (till).
-- A prestation card used for its own prestation, untouched, covers it entirely
-- even if the price has changed since it was bought.
CREATE OR REPLACE FUNCTION public.gift_card_debit(
  p_code TEXT,
  p_amount_cents INTEGER,
  p_appointment_id UUID,
  p_salon_id UUID,
  p_service_id UUID,
  p_source TEXT,
  p_allow_partial BOOLEAN DEFAULT FALSE,
  p_staff_id UUID DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  card public.gift_cards%ROWTYPE;
  debit INTEGER;
  covered INTEGER;
  movement UUID;
BEGIN
  IF current_user <> 'service_role' THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Réservé au serveur authentifié.';
  END IF;
  IF p_amount_cents IS NULL OR p_amount_cents <= 0 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Montant de carte cadeau invalide.';
  END IF;
  IF p_source NOT IN ('booking', 'checkout') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Origine de débit invalide.';
  END IF;

  SELECT * INTO card FROM public.gift_cards WHERE code = upper(regexp_replace(COALESCE(p_code, ''), '[^A-Za-z0-9]', '', 'g')) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'Carte cadeau introuvable.';
  END IF;
  IF card.status = 'cancelled' OR COALESCE(card.payment_status, 'paid') <> 'paid' THEN
    RAISE EXCEPTION USING ERRCODE = 'PT409', MESSAGE = 'Cette carte cadeau n''est pas valide.';
  END IF;
  IF card.balance_cents <= 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'PT409', MESSAGE = 'Cette carte cadeau a déjà été entièrement utilisée.';
  END IF;

  IF card.kind = 'service' AND p_service_id IS NOT NULL AND card.service_id = p_service_id AND card.balance_cents = card.amount_cents THEN
    debit := card.balance_cents;
    covered := p_amount_cents;
  ELSIF p_amount_cents <= card.balance_cents THEN
    debit := p_amount_cents;
    covered := p_amount_cents;
  ELSIF p_allow_partial THEN
    debit := card.balance_cents;
    covered := card.balance_cents;
  ELSE
    RAISE EXCEPTION USING ERRCODE = 'PT409', MESSAGE = format(
      'Solde insuffisant sur la carte cadeau : %s € disponibles.',
      replace(to_char(card.balance_cents / 100.0, 'FM999990.00'), '.', ',')
    );
  END IF;

  UPDATE public.gift_cards SET
    balance_cents = balance_cents - debit,
    status = CASE WHEN balance_cents - debit = 0 THEN 'used' ELSE status END,
    used_at = CASE WHEN balance_cents - debit = 0 THEN NOW() ELSE used_at END,
    redeemed_appointment_id = COALESCE(p_appointment_id, redeemed_appointment_id),
    updated_at = NOW()
  WHERE id = card.id
  RETURNING * INTO card;

  INSERT INTO public.gift_card_transactions (gift_card_id, kind, amount_cents, balance_after_cents, appointment_id, salon_id, staff_id, source)
  VALUES (card.id, 'debit', debit, card.balance_cents, p_appointment_id, p_salon_id, p_staff_id, p_source)
  RETURNING id INTO movement;

  RETURN jsonb_build_object(
    'transaction_id', movement,
    'gift_card_id', card.id,
    'code', card.code,
    'kind', card.kind,
    'debited_cents', debit,
    'covered_cents', covered,
    'balance_cents', card.balance_cents
  );
END $$;

-- Gives a debit back to its card (once). Used when a booking is cancelled or
-- could not be created after the card was debited.
CREATE OR REPLACE FUNCTION public.gift_card_refund_debit(p_transaction_id UUID, p_source TEXT)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  movement public.gift_card_transactions%ROWTYPE;
  card public.gift_cards%ROWTYPE;
BEGIN
  SELECT * INTO movement FROM public.gift_card_transactions
  WHERE id = p_transaction_id AND kind = 'debit' AND refunded_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  SELECT * INTO card FROM public.gift_cards WHERE id = movement.gift_card_id FOR UPDATE;
  UPDATE public.gift_cards SET
    balance_cents = LEAST(amount_cents, balance_cents + movement.amount_cents),
    status = CASE WHEN status = 'used' THEN 'active' ELSE status END,
    used_at = NULL,
    redeemed_appointment_id = CASE WHEN redeemed_appointment_id = movement.appointment_id THEN NULL ELSE redeemed_appointment_id END,
    updated_at = NOW()
  WHERE id = card.id
  RETURNING * INTO card;

  UPDATE public.gift_card_transactions SET refunded_at = NOW() WHERE id = movement.id;
  INSERT INTO public.gift_card_transactions (gift_card_id, kind, amount_cents, balance_after_cents, appointment_id, salon_id, source)
  VALUES (card.id, 'refund', movement.amount_cents, card.balance_cents, movement.appointment_id, movement.salon_id,
          CASE WHEN p_source = 'cancellation' THEN 'cancellation' ELSE 'correction' END);
END $$;

-- Links a booking debit to the booking created right after it.
CREATE OR REPLACE FUNCTION public.gift_card_attach_appointment(p_transaction_id UUID, p_appointment_id UUID)
RETURNS VOID
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF current_user <> 'service_role' THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Réservé au serveur authentifié.';
  END IF;
  UPDATE public.gift_card_transactions SET appointment_id = p_appointment_id WHERE id = p_transaction_id AND appointment_id IS NULL;
  UPDATE public.gift_cards g SET redeemed_appointment_id = p_appointment_id
  FROM public.gift_card_transactions t WHERE t.id = p_transaction_id AND g.id = t.gift_card_id;
END $$;

-- 5. Cancelled booking → the card gets its amount back --------------------------
CREATE OR REPLACE FUNCTION public.gift_card_refund_on_cancel() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  movement_id UUID;
BEGIN
  FOR movement_id IN
    SELECT id FROM public.gift_card_transactions
    WHERE appointment_id = NEW.id AND kind = 'debit' AND refunded_at IS NULL
  LOOP
    PERFORM public.gift_card_refund_debit(movement_id, 'cancellation');
  END LOOP;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS gift_card_refund_on_cancel ON public.appointments;
CREATE TRIGGER gift_card_refund_on_cancel AFTER UPDATE OF status ON public.appointments
  FOR EACH ROW WHEN (NEW.status = 'cancelled' AND OLD.status IS DISTINCT FROM 'cancelled')
  EXECUTE FUNCTION public.gift_card_refund_on_cancel();

-- 6. Till: a "Carte cadeau" payment needs the code and debits the card -------------
CREATE OR REPLACE FUNCTION public.admin_checkout_appointment_atomic(
  p_appointment_id uuid,
  p_expected_updated_at timestamptz,
  p_payments jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  booking public.appointments%ROWTYPE;
  line jsonb;
  amount numeric;
  price numeric := 0;
  already_paid bigint;
  due bigint;
  received numeric := 0;
  method_count integer;
  settlement_method text;
  result jsonb;
BEGIN
  IF current_user <> 'service_role' THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Encaissement réservé au serveur authentifié.';
  END IF;
  IF p_appointment_id IS NULL OR p_expected_updated_at IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Le rendez-vous et sa version sont obligatoires.';
  END IF;
  SELECT * INTO booking FROM public.appointments WHERE id=p_appointment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0002', MESSAGE='Rendez-vous introuvable.'; END IF;
  IF booking.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION USING ERRCODE='PT409', MESSAGE='Ce rendez-vous a été modifié. Actualisez le planning avant d’encaisser.';
  END IF;
  IF booking.status IN ('blocked','cancelled','no_show') OR booking.payment_status='paid' THEN
    RAISE EXCEPTION USING ERRCODE='PT409', MESSAGE='Ce rendez-vous ne peut pas être encaissé ou est déjà réglé.';
  END IF;
  IF booking.payment_status='pending' AND booking.payment_method='stripe' THEN
    RAISE EXCEPTION USING ERRCODE='PT409', MESSAGE='Un paiement en ligne est en cours. Attendez sa confirmation avant d’encaisser.';
  END IF;

  IF booking.service_items IS NOT NULL AND booking.service_items <> 'null'::jsonb THEN
    IF jsonb_typeof(booking.service_items) <> 'array' OR jsonb_array_length(booking.service_items)=0 THEN
      RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Le montant enregistré des prestations est invalide.';
    END IF;
    FOR line IN SELECT value FROM jsonb_array_elements(booking.service_items) LOOP
      IF jsonb_typeof(line) <> 'object' OR jsonb_typeof(line->'price_cents') IS DISTINCT FROM 'number' THEN
        RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Le montant enregistré des prestations est invalide.';
      END IF;
      amount := (line->>'price_cents')::numeric;
      IF amount < 0 OR amount <> trunc(amount) THEN
        RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Le montant enregistré des prestations est invalide.';
      END IF;
      price := price + amount;
    END LOOP;
  ELSE
    SELECT s.price_cents INTO price FROM public.services s WHERE s.id=booking.service_id;
  END IF;
  IF price IS NULL OR price < 0 OR price <> trunc(price) OR price > 2147483647 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Le prix du rendez-vous est indisponible ou invalide.';
  END IF;
  already_paid := COALESCE(booking.amount_paid_cents,0);
  IF already_paid < 0 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Le cumul déjà réglé est invalide.';
  END IF;
  due := price::bigint - already_paid;
  IF due <= 0 THEN
    RAISE EXCEPTION USING ERRCODE='PT409', MESSAGE='Aucun montant ne reste à encaisser sur ce rendez-vous.';
  END IF;
  IF p_payments IS NULL OR jsonb_typeof(p_payments) <> 'array' OR jsonb_array_length(p_payments) NOT BETWEEN 1 AND 20 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Renseignez un à vingt règlements valides.';
  END IF;
  FOR line IN SELECT value FROM jsonb_array_elements(p_payments) LOOP
    IF jsonb_typeof(line) <> 'object' OR line - ARRAY['amount_cents','method','gift_card_code'] <> '{}'::jsonb OR
       jsonb_typeof(line->'amount_cents') IS DISTINCT FROM 'number' OR jsonb_typeof(line->'method') IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Chaque règlement doit contenir un montant en centimes et un moyen de paiement.';
    END IF;
    amount := (line->>'amount_cents')::numeric;
    IF amount <= 0 OR amount <> trunc(amount) OR amount > 2147483647 OR
       line->>'method' NOT IN ('stripe','gift_card','pack','on_site','cash','card','check','other','treatwell','loyalty') THEN
      RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Montant ou moyen de paiement invalide.';
    END IF;
    IF line->>'method' = 'gift_card' AND COALESCE(btrim(line->>'gift_card_code'), '') = '' THEN
      RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Saisissez le code de la carte cadeau pour un règlement par carte cadeau.';
    END IF;
    received := received + amount;
  END LOOP;
  IF received <> due THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Le total encaissé doit correspondre exactement au montant restant.';
  END IF;

  -- Same transaction: if the card cannot pay, nothing is recorded.
  FOR line IN SELECT value FROM jsonb_array_elements(p_payments) WHERE value->>'method' = 'gift_card' LOOP
    PERFORM public.gift_card_debit(line->>'gift_card_code', (line->>'amount_cents')::integer, booking.id, booking.salon_id, booking.service_id, 'checkout', FALSE, NULL);
  END LOOP;

  SELECT count(DISTINCT method),min(method) INTO method_count,settlement_method FROM (
    SELECT value->>'method' AS method FROM jsonb_array_elements(p_payments)
    UNION ALL SELECT booking.payment_method WHERE already_paid > 0 AND booking.payment_method IS NOT NULL
  ) methods;
  IF method_count > 1 OR (already_paid > 0 AND booking.payment_method IS NULL) THEN settlement_method := 'mixed'; END IF;

  UPDATE public.appointments SET payment_status='paid', payment_method=settlement_method,
    amount_paid_cents=(already_paid+received)::integer, paid_at=COALESCE(paid_at,clock_timestamp()), updated_at=clock_timestamp()
    WHERE id=booking.id RETURNING * INTO booking;
  INSERT INTO public.payments(appointment_id,amount_cents,method,reference)
    SELECT booking.id,(value->>'amount_cents')::numeric::integer,value->>'method',
      CASE WHEN value->>'method'='gift_card' THEN upper(regexp_replace(value->>'gift_card_code','[^A-Za-z0-9]','','g')) END
    FROM jsonb_array_elements(p_payments);

  SELECT to_jsonb(booking) || jsonb_build_object(
    'assignments',COALESCE((SELECT jsonb_agg(jsonb_build_object('staff_id',a.staff_id,'staff',jsonb_build_object('id',s.id,'first_name',s.first_name,'last_name',s.last_name))) FROM public.appointment_assignments a JOIN public.staff s ON s.id=a.staff_id WHERE a.appointment_id=booking.id),'[]'::jsonb),
    'staff',(SELECT jsonb_build_object('id',s.id,'first_name',s.first_name,'last_name',s.last_name,'role',s.role,'phone',s.phone) FROM public.staff s WHERE s.id=booking.staff_id),
    'client',(SELECT to_jsonb(c) FROM public.clients c WHERE c.id=booking.client_id),
    'service',(SELECT to_jsonb(s) FROM public.services s WHERE s.id=booking.service_id),
    'salon',(SELECT jsonb_build_object('id',s.id,'name',s.name,'city',s.city,'address',s.address) FROM public.salons s WHERE s.id=booking.salon_id)
  ) INTO result;
  RETURN result;
END $$;

-- 7. Physical gift collected at a salon ----------------------------------------------
ALTER TABLE public.gift_card_addon_orders ADD COLUMN IF NOT EXISTS pickup_salon_id UUID REFERENCES public.salons(id) ON DELETE SET NULL;

-- The printed card in its envelope, offered as a format next to the gift box.
-- Its photo is added from Administration › Cartes cadeaux › Cadeaux physiques.
INSERT INTO public.gift_card_addons (name, description, price_cents, delivery_fee_cents, requires_shipping, sort_order)
SELECT 'Carte cadeau physique avec enveloppe', 'Notre carte cadeau imprimée, dans son enveloppe.', 0, 400, TRUE, 0
WHERE NOT EXISTS (SELECT 1 FROM public.gift_card_addons WHERE name = 'Carte cadeau physique avec enveloppe');
UPDATE public.gift_card_addons SET sort_order = 1 WHERE name ILIKE 'Coffret%' AND sort_order = 0;

-- Access: server only.
REVOKE ALL ON public.gift_card_transactions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.gift_card_transactions TO service_role;
REVOKE ALL ON FUNCTION public.gift_card_debit(TEXT, INTEGER, UUID, UUID, UUID, TEXT, BOOLEAN, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gift_card_debit(TEXT, INTEGER, UUID, UUID, UUID, TEXT, BOOLEAN, UUID) TO service_role;
REVOKE ALL ON FUNCTION public.gift_card_refund_debit(UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gift_card_refund_debit(UUID, TEXT) TO service_role;
REVOKE ALL ON FUNCTION public.gift_card_attach_appointment(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gift_card_attach_appointment(UUID, UUID) TO service_role;
REVOKE ALL ON FUNCTION public.admin_checkout_appointment_atomic(uuid,timestamptz,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_checkout_appointment_atomic(uuid,timestamptz,jsonb) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
