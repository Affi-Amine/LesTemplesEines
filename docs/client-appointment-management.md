# Gestion des rendez-vous par les clients

## Activation

1. Exécuter intégralement `database/migrations/2026-10-25_client_appointment_management.sql` dans le SQL Editor Supabase, avant de publier cette version.
2. Exécuter `database/migrations/20261213132632_appointment_stripe_refunds.sql` avant de publier le remboursement automatique.
3. Déployer avec les variables Supabase serveur, Stripe, email/SMS et `CRON_SECRET`. Vérifier l’URL publique et l’exécution du cron `/api/cron/appointment-refunds` toutes les dix minutes.
4. En mode test Stripe, payer un rendez-vous puis l’annuler depuis le lien client. Vérifier la libération du créneau, l’état du remboursement sur les deux fiches et le montant remboursé dans Stripe.

Les nouveaux messages de confirmation contiennent le lien personnel. Pour les rendez-vous existants, le bouton « Envoyer le lien de gestion au client » dans les détails permet de l’envoyer aux coordonnées enregistrées. L’accès à cet envoi est réservé aux administrateurs, responsables et réceptionnistes.

## Règles

- Modification et annulation jusqu’à la veille à 23 h 59, heure de Paris. Le serveur et la base contrôlent cette règle, même si la page reste ouverte après minuit.
- Le report conserve le salon, les prestations, la durée réelle, toute l’équipe et le paiement. Seuls les créneaux couvrant toute la prestation sont proposés.
- Une annulation libère le créneau et conserve le paiement d’origine dans l’historique. Une annulation faite par le client dans le délai déclenche le remboursement de la somme encaissée en ligne, déduction faite de ce que Stripe a déjà remboursé. Les annulations effectuées par le salon et celles antérieures à la migration ne déclenchent pas ce remboursement.
- La fiche affiche le montant et l’état du remboursement. Le cron reprend les demandes interrompues et vérifie les remboursements en attente. Quand la fiche indique qu’une vérification est nécessaire, ouvrez le paiement d’origine dans Stripe.
- Un conflit de planning conserve l’ancien rendez-vous. Les mutations sont transactionnelles et les répétitions d’une même demande sont identifiées.

## Accès et suivi

Le secret aléatoire du lien est échangé contre un cookie HttpOnly de 30 minutes, puis retiré de l’adresse. Seule son empreinte est stockée dans la base. Le lien est personnel : ne pas le partager. Les tables et la fonction de mutation sont réservées au serveur.

`appointment_client_changes` conserve les changements et leur état de notification (`pending`, `sent`, `failed`). Une erreur d’envoi n’annule jamais un changement déjà confirmé. Contrôler les notifications `pending` ou `failed` et contacter le client si nécessaire ; aucune relance automatique n’est programmée.

Pour révoquer tous les liens d’un rendez-vous, remplacer l’UUID dans cette requête exécutée côté administration :

```sql
UPDATE public.appointment_management_links
SET revoked_at = now()
WHERE appointment_id = 'UUID_DU_RENDEZ_VOUS'::uuid;
```

La migration ne réécrit pas les rendez-vous existants. Elle ajoute aussi des gardes de conflits aux écritures de planning et d’affectations. Les conflits historiques éventuels ne sont pas corrigés automatiquement.

## Vérification locale

`npm run test:management` vérifie les routes avec fournisseurs simulés et exécute réellement la migration dans PostgreSQL embarqué (PGlite), sans toucher à la production. Compléter avec `npm run test:booking`, `npm run test:ui`, la vérification TypeScript et le build Next.js.
