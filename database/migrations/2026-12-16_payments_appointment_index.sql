-- ============================================================================
-- 2026-12-16 — Index des paiements par rendez-vous
-- ----------------------------------------------------------------------------
-- Les analytiques, la feuille de caisse et la fiche rendez-vous lisent les
-- paiements d'un rendez-vous. Sans index sur payments.appointment_id, chaque
-- lecture parcourt toute la table : lire les paiements de 4 500 rendez-vous
-- prenait plus de 5 secondes.
--
-- Sans risque : IF NOT EXISTS ne fait rien si l'index existe déjà, la table est
-- petite (quelques milliers de lignes), la création prend moins d'une seconde.
-- À exécuter dans Supabase > SQL Editor.
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_payments_appointment_id ON public.payments (appointment_id);

-- Met à jour les statistiques pour que le planificateur utilise l'index tout de suite.
ANALYZE public.payments;

-- Vérification : doit afficher une ligne « idx_payments_appointment_id ».
SELECT indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public' AND tablename = 'payments'
ORDER BY indexname;
