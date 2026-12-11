// Gift card balances on a real PostgreSQL (PGlite): partial use, till debit, refunds, no double spending.
const fs = require('node:fs'), assert = require('node:assert/strict'), { PGlite } = require('@electric-sql/pglite')
const migration = fs.readFileSync('database/migrations/2026-12-11_gift_card_balance.sql', 'utf8')
const checkoutMigration = fs.readFileSync('database/migrations/20261109031021_admin_checkout_appointment_atomic.sql', 'utf8')
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [salon, otherSalon, massage, otherService, client, staff] = [1, 2, 3, 4, 5, 6].map(id)
const version = '2026-01-01T00:00:00.000Z'
let db, nextBooking = 100

async function asServer(fn) { await db.exec('SET ROLE service_role'); try { return await fn() } finally { await db.exec('RESET ROLE') } }
const one = async (sql, params = []) => (await db.query(sql, params)).rows[0]
const card = code => one('SELECT * FROM public.gift_cards WHERE code=$1', [code])
const movements = code => db.query(`SELECT t.kind, t.amount_cents, t.balance_after_cents, t.source, t.appointment_id, t.salon_id, t.refunded_at IS NOT NULL AS refunded
  FROM public.gift_card_transactions t JOIN public.gift_cards g ON g.id=t.gift_card_id WHERE g.code=$1 ORDER BY t.created_at, t.kind`, [code]).then(r => r.rows)

async function booking({ service = massage, price = null, salonId = salon, paid = 0 } = {}) {
  const bookingId = id(nextBooking++)
  await db.query(`INSERT INTO public.appointments(id,salon_id,service_id,client_id,staff_id,start_time,end_time,status,payment_status,payment_method,amount_paid_cents,service_items,updated_at)
    VALUES($1,$2,$3,$4,$5,'2099-01-01T10:00:00Z','2099-01-01T11:00:00Z','confirmed',$6,$7,$8,$9,$10)`,
  [bookingId, salonId, service, client, staff, paid ? 'partial' : 'unpaid', paid ? 'gift_card' : 'on_site', paid, price === null ? null : JSON.stringify([{ id: service, name: 'Soin', price_cents: price }]), version])
  return bookingId
}
const checkout = (bookingId, payments) => asServer(() => one('SELECT public.admin_checkout_appointment_atomic($1,$2,$3) AS r', [bookingId, version, JSON.stringify(payments)]))
const debit = (code, amount, { service = null, partial = false, appointment = null, source = 'booking' } = {}) =>
  asServer(() => one('SELECT public.gift_card_debit($1,$2,$3,$4,$5,$6,$7) AS r', [code, amount, appointment, salon, service, source, partial])).then(row => row.r)

async function main() {
  db = new PGlite()
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
  CREATE FUNCTION public.uuid_generate_v4() RETURNS uuid LANGUAGE sql AS 'SELECT gen_random_uuid()';
  CREATE FUNCTION public.update_updated_at_column() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN NEW.updated_at = NOW(); RETURN NEW; END';
  CREATE TABLE public.salons(id uuid PRIMARY KEY,name text,city text,address text,email text);
  CREATE TABLE public.services(id uuid PRIMARY KEY,name text,price_cents integer);
  CREATE TABLE public.clients(id uuid PRIMARY KEY,first_name text,last_name text);
  CREATE TABLE public.staff(id uuid PRIMARY KEY,first_name text,last_name text,role text,phone text);
  CREATE TABLE public.appointments(id uuid PRIMARY KEY,salon_id uuid,service_id uuid,client_id uuid,staff_id uuid,start_time timestamptz,end_time timestamptz,status text,payment_status text,payment_method text,amount_paid_cents integer,paid_at timestamptz,service_items jsonb,updated_at timestamptz);
  CREATE TABLE public.appointment_assignments(appointment_id uuid REFERENCES public.appointments ON DELETE CASCADE,staff_id uuid REFERENCES public.staff,PRIMARY KEY(appointment_id,staff_id));
  CREATE TABLE public.payments(id serial PRIMARY KEY,appointment_id uuid REFERENCES public.appointments ON DELETE CASCADE,amount_cents integer CHECK(amount_cents>0),method text,reference text,notes text);
  -- gift_cards as in production before this migration (2026-04-12 + payment columns).
  CREATE TABLE public.gift_cards(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),code varchar(32) NOT NULL UNIQUE,service_id uuid NOT NULL REFERENCES public.services(id),
    buyer_email text NOT NULL DEFAULT 'buyer@example.test',recipient_email text,recipient_name text,personal_message text,amount_cents integer NOT NULL,
    status varchar(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active','used','cancelled')),purchased_at timestamptz NOT NULL DEFAULT NOW(),used_at timestamptz,
    redeemed_appointment_id uuid REFERENCES public.appointments(id) ON DELETE SET NULL,created_at timestamptz DEFAULT NOW(),updated_at timestamptz DEFAULT NOW(),
    payment_status text DEFAULT 'paid',buyer_name text);
  CREATE TABLE public.gift_card_addons(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name varchar(120) NOT NULL,description text,image_url text,price_cents integer NOT NULL DEFAULT 0,
    delivery_fee_cents integer NOT NULL DEFAULT 0,requires_shipping boolean NOT NULL DEFAULT TRUE,extra_fields jsonb NOT NULL DEFAULT '[]',is_active boolean NOT NULL DEFAULT TRUE,sort_order integer NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT NOW(),updated_at timestamptz NOT NULL DEFAULT NOW());
  CREATE TABLE public.gift_card_addon_orders(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),gift_card_id uuid NOT NULL REFERENCES public.gift_cards(id) ON DELETE CASCADE,addon_name text NOT NULL);
  GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO service_role;
  GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO service_role;`)
  await db.exec(checkoutMigration)
  await db.query(`INSERT INTO public.salons VALUES($1,'Temple Praya','Saint-Germain','','praya@example.test'),($2,'Temple Nuad','Aubervilliers','','nuad@example.test')`, [salon, otherSalon])
  await db.query(`INSERT INTO public.services VALUES($1,'Massage 1h',6500),($2,'Massage 1h30',9500)`, [massage, otherService])
  await db.query(`INSERT INTO public.clients VALUES($1,'Ada','Client')`, [client])
  await db.query(`INSERT INTO public.staff VALUES($1,'Meaw','Staff','staff','')`, [staff])
  await db.query(`INSERT INTO public.gift_cards(code,service_id,amount_cents,status) VALUES('ACTIVE000001',$1,6500,'active'),('USED00000001',$1,6500,'used'),('COFFRET00001',$1,8000,'active')
    ,('OTHERSVC0001',$2,9500,'active')`, [massage, otherService])
  const usedBooking = await booking()
  await db.query(`UPDATE public.gift_cards SET used_at='2026-11-01T10:00:00Z', redeemed_appointment_id=$1 WHERE code='USED00000001'`, [usedBooking])
  await db.query(`INSERT INTO public.gift_card_addons(name,price_cents,delivery_fee_cents) VALUES('Coffret Bien-être',3500,400)`)

  await db.exec(migration)
  await db.exec(migration) // replaying it changes nothing
  console.log('PASS: the migration runs on the production shape and can be replayed')

  assert.equal((await card('ACTIVE000001')).balance_cents, 6500)
  assert.equal((await card('USED00000001')).balance_cents, 0)
  assert.deepEqual((await movements('USED00000001')).map(m => [m.kind, m.amount_cents, m.balance_after_cents, m.salon_id]), [['debit', 6500, 0, salon]])
  assert.equal((await movements('ACTIVE000001')).length, 0)
  const addons = (await db.query('SELECT name, price_cents, delivery_fee_cents, sort_order FROM public.gift_card_addons ORDER BY sort_order')).rows
  assert.deepEqual(addons.map(a => [a.name, a.price_cents, a.delivery_fee_cents]), [['Carte cadeau physique avec enveloppe', 0, 400], ['Coffret Bien-être', 3500, 400]])
  console.log('PASS: existing cards keep their value (active = full balance, used = 0 with its history); the printed card format is added once')

  // Free amount, older code paths inserting without a balance.
  await db.query(`INSERT INTO public.gift_cards(code,service_id,amount_cents,kind) VALUES('AMOUNT000100',NULL,10000,'amount')`)
  assert.equal((await card('AMOUNT000100')).balance_cents, 10000)
  await assert.rejects(() => db.query(`INSERT INTO public.gift_cards(code,service_id,amount_cents,kind) VALUES('NOSERVICE001',NULL,5000,'service')`), e => e.code === '23514')
  console.log('PASS: a free-amount card needs no prestation and starts with its full balance; a prestation card still needs its prestation')

  // Till: 30 € of a 65 € massage with the card, the rest by bank card.
  const till = await booking()
  await checkout(till, [{ method: 'gift_card', amount_cents: 3000, gift_card_code: 'amount-0001-00' }, { method: 'card', amount_cents: 3500 }])
  let amountCard = await card('AMOUNT000100')
  assert.equal(amountCard.balance_cents, 7000); assert.equal(amountCard.status, 'active')
  const ledger = (await db.query('SELECT method, amount_cents, reference FROM public.payments WHERE appointment_id=$1 ORDER BY method', [till])).rows
  assert.deepEqual(ledger, [{ method: 'card', amount_cents: 3500, reference: null }, { method: 'gift_card', amount_cents: 3000, reference: 'AMOUNT000100' }])
  assert.deepEqual((await movements('AMOUNT000100')).map(m => [m.kind, m.amount_cents, m.balance_after_cents, m.source, m.appointment_id]), [['debit', 3000, 7000, 'checkout', till]])
  console.log('PASS: the till takes part of the balance, the rest is paid by bank card, the code is kept on the payment and in the history')

  // Till: more than the balance is refused and nothing is written.
  const tooMuch = await booking({ service: otherService })
  await assert.rejects(() => checkout(tooMuch, [{ method: 'gift_card', amount_cents: 9500, gift_card_code: 'AMOUNT000100' }]),
    e => e.code === 'PT409' && /Solde insuffisant.*70,00 €/.test(e.message))
  assert.equal((await card('AMOUNT000100')).balance_cents, 7000)
  assert.equal((await one('SELECT payment_status FROM public.appointments WHERE id=$1', [tooMuch])).payment_status, 'unpaid')
  assert.equal((await one('SELECT count(*)::int AS n FROM public.payments WHERE appointment_id=$1', [tooMuch])).n, 0)
  await assert.rejects(() => checkout(tooMuch, [{ method: 'gift_card', amount_cents: 9500 }]), e => e.code === '22023' && /code de la carte cadeau/.test(e.message))
  await assert.rejects(() => checkout(tooMuch, [{ method: 'gift_card', amount_cents: 9500, gift_card_code: 'NOPE00000000' }]), e => e.code === 'P0002')
  await assert.rejects(() => checkout(tooMuch, [{ method: 'gift_card', amount_cents: 9500, gift_card_code: 'USED00000001' }]), e => e.code === 'PT409' && /entièrement utilisée/.test(e.message))
  console.log('PASS: the till refuses an amount above the balance, a missing or unknown code and a spent card, without writing anything')

  // A prestation card used for its own prestation covers it even after a price rise.
  await db.query(`UPDATE public.services SET price_cents=7000 WHERE id=$1`, [massage])
  const covered = await booking()
  await checkout(covered, [{ method: 'gift_card', amount_cents: 7000, gift_card_code: 'ACTIVE000001' }])
  let serviceCard = await card('ACTIVE000001')
  assert.equal(serviceCard.balance_cents, 0); assert.equal(serviceCard.status, 'used'); assert.equal(serviceCard.redeemed_appointment_id, covered)
  // Used for another prestation, it is a value: 95 € card on a 70 € massage leaves 25 €.
  const elsewhere = await booking()
  await checkout(elsewhere, [{ method: 'gift_card', amount_cents: 7000, gift_card_code: 'OTHERSVC0001' }])
  assert.equal((await card('OTHERSVC0001')).balance_cents, 2500)
  console.log('PASS: a prestation card covers its own prestation in full; used for another one it is spent as a value and keeps the rest')

  // Online booking: the balance pays what it can, the rest is paid at the salon.
  const online = await booking()
  let r = await debit('OTHERSVC0001', 7000, { service: massage, partial: true })
  assert.deepEqual([r.debited_cents, r.covered_cents, r.balance_cents], [2500, 2500, 0])
  await asServer(() => db.query('SELECT public.gift_card_attach_appointment($1,$2)', [r.transaction_id, online]))
  assert.equal((await card('OTHERSVC0001')).status, 'used')
  assert.equal((await card('OTHERSVC0001')).redeemed_appointment_id, online)
  await assert.rejects(() => debit('OTHERSVC0001', 100, { partial: true }), e => e.code === 'PT409')
  console.log('PASS: an online booking takes what is left (25 € of 70 €); the card is used only at 0 € and cannot be spent again')

  // Cancelling the booking gives the amount back, once.
  await db.query(`UPDATE public.appointments SET status='cancelled' WHERE id=$1`, [online])
  let back = await card('OTHERSVC0001')
  assert.equal(back.balance_cents, 2500); assert.equal(back.status, 'active'); assert.equal(back.used_at, null); assert.equal(back.redeemed_appointment_id, null)
  await db.query(`UPDATE public.appointments SET status='confirmed' WHERE id=$1`, [online])
  await db.query(`UPDATE public.appointments SET status='cancelled' WHERE id=$1`, [online])
  assert.equal((await card('OTHERSVC0001')).balance_cents, 2500)
  const history = await movements('OTHERSVC0001')
  assert.deepEqual(history.map(m => [m.kind, m.amount_cents, m.source, m.refunded]), [['debit', 7000, 'checkout', false], ['debit', 2500, 'booking', true], ['refund', 2500, 'cancellation', false]])
  console.log('PASS: cancelling the booking refunds the card once, even if it is cancelled again later')

  // A debit undone after a failed booking.
  r = await debit('AMOUNT000100', 2000)
  await asServer(() => db.query(`SELECT public.gift_card_refund_debit($1,'correction')`, [r.transaction_id]))
  await asServer(() => db.query(`SELECT public.gift_card_refund_debit($1,'correction')`, [r.transaction_id]))
  amountCard = await card('AMOUNT000100')
  assert.equal(amountCard.balance_cents, 7000)
  assert.equal((await movements('AMOUNT000100')).filter(m => m.kind === 'refund' && m.source === 'correction').length, 1)
  console.log('PASS: a debit is given back exactly once when the booking it was for could not be created')

  // Two salons at the same time: the row lock lets only one spend the last euros.
  const results = await Promise.allSettled([debit('AMOUNT000100', 5000), debit('AMOUNT000100', 5000)])
  assert.equal(results.filter(x => x.status === 'fulfilled').length, 1)
  assert.equal((await card('AMOUNT000100')).balance_cents, 2000)
  console.log('PASS: two debits of 50 € on a 70 € balance: one passes, the other is refused, the balance never goes below 0')

  // Nobody but the server can spend a card.
  for (const role of ['anon', 'authenticated']) {
    await db.exec(`SET ROLE ${role}`)
    await assert.rejects(() => db.query(`SELECT public.gift_card_debit('AMOUNT000100',100,NULL,NULL,NULL,'booking')`), e => e.code === '42501')
    await assert.rejects(() => db.query(`SELECT public.gift_card_refund_debit($1,'correction')`, [r.transaction_id]), e => e.code === '42501')
    await assert.rejects(() => db.query('SELECT * FROM public.gift_card_transactions'), e => e.code === '42501')
    await db.exec('RESET ROLE')
  }
  console.log('PASS: only the server role can debit, refund or read the history')
}

main().catch(error => { console.error(error); process.exit(1) })
