-- Synchronisation Planity / Treatwell : placer un rendez-vous par-dessus un créneau bloqué du site.
--
-- Pourquoi : le garde-fou anti double réservation (guard_appointment_interval)
-- compte les créneaux bloqués comme des rendez-vous. Quand un salon déplace un
-- rendez-vous sur Planity vers un créneau qu'il a aussi bloqué à la main sur le
-- site, la synchronisation était refusée et le site gardait l'ancien horaire.
-- De même, une absence Planity ne pouvait pas être recopiée sur un créneau déjà
-- bloqué ou déjà réservé sur le site.
--
-- Cette fonction, réservée au serveur (service_role), place le rendez-vous ou
-- le blocage malgré les créneaux bloqués. Un vrai rendez-vous de la même
-- masseuse sur le même créneau refuse toujours un rendez-vous (pas un blocage).
-- Elle réutilise le passe-droit déjà prévu dans les déclencheurs pour le
-- glisser-déposer du planning (les_temples.salon_drag_appointment_id).
--
-- À exécuter une fois dans Supabase › SQL Editor. Sans elle, la synchronisation
-- garde son ancien comportement (refus + avertissement dans l'historique).
-- Sans risque : elle ne modifie aucune donnée et peut être relancée.

CREATE OR REPLACE FUNCTION public.sync_place_appointment(
  p_appointment_id uuid,
  p_start timestamptz,
  p_end timestamptz,
  p_staff_ids uuid[],
  p_status text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  overlapped_blocks integer;
  overlapped_bookings integer;
BEGIN
  IF current_user <> 'service_role' THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Réservé à la synchronisation des plateformes.';
  END IF;
  IF p_appointment_id IS NULL OR p_start IS NULL OR p_end IS NULL OR p_end <= p_start OR
     p_status NOT IN ('confirmed', 'blocked') OR
     p_staff_ids IS NULL OR pg_catalog.cardinality(p_staff_ids) = 0 OR pg_catalog.array_position(p_staff_ids, NULL) IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Rendez-vous, horaire, masseuses ou statut invalide.';
  END IF;

  -- Same lock as every other calendar write: no booking can slip in meanwhile.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('booking-calendar-write', 0));

  SELECT
    count(*) FILTER (WHERE a.status = 'blocked'),
    count(*) FILTER (WHERE a.status IN ('confirmed', 'pending', 'in_progress'))
  INTO overlapped_blocks, overlapped_bookings
  FROM public.appointments a
  WHERE a.id <> p_appointment_id
    AND a.status IN ('confirmed', 'pending', 'blocked', 'in_progress')
    AND a.start_time < p_end AND a.end_time > p_start
    AND (a.staff_id = ANY (p_staff_ids) OR EXISTS (
      SELECT 1 FROM public.appointment_assignments x WHERE x.appointment_id = a.id AND x.staff_id = ANY (p_staff_ids)
    ));

  -- A booking never goes over another booking of the same masseuse; a block may
  -- (an absence set on Planity over a booking already taken stays visible).
  IF p_status = 'confirmed' AND overlapped_bookings > 0 THEN
    RAISE EXCEPTION USING ERRCODE = '23P01', MESSAGE = 'Cette masseuse n’est plus disponible sur tout le créneau.';
  END IF;

  PERFORM pg_catalog.set_config('les_temples.salon_drag_appointment_id', p_appointment_id::text, true);

  UPDATE public.appointments
     SET start_time = p_start, end_time = p_end, staff_id = p_staff_ids[1], status = p_status
   WHERE id = p_appointment_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'Rendez-vous introuvable.';
  END IF;

  DELETE FROM public.appointment_assignments
   WHERE appointment_id = p_appointment_id AND NOT (staff_id = ANY (p_staff_ids));
  INSERT INTO public.appointment_assignments (appointment_id, staff_id)
  SELECT p_appointment_id, member FROM pg_catalog.unnest(p_staff_ids) AS member
  ON CONFLICT (appointment_id, staff_id) DO NOTHING;

  PERFORM pg_catalog.set_config('les_temples.salon_drag_appointment_id', '', true);

  RETURN jsonb_build_object('blocks', overlapped_blocks, 'bookings', overlapped_bookings);
END $$;

REVOKE ALL ON FUNCTION public.sync_place_appointment(uuid, timestamptz, timestamptz, uuid[], text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_place_appointment(uuid, timestamptz, timestamptz, uuid[], text) TO service_role;

-- PostgREST doit connaître la nouvelle fonction.
NOTIFY pgrst, 'reload schema';

-- Vérification : une ligne « sync_place_appointment » doit s'afficher.
SELECT p.proname, pg_catalog.pg_get_function_identity_arguments(p.oid) AS arguments
FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname = 'sync_place_appointment';
