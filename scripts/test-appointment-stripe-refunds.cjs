const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const root = path.resolve(__dirname, '..')
const jobId = '00000000-0000-4000-8000-000000000001'
const appointmentId = '00000000-0000-4000-8000-000000000002'
const processRefundsFile = 'lib/appointments/stripe-refunds.ts'
const storedRefund = { id: 're_test', status: 'succeeded', amount: 10000, created: 1800000000, metadata: { appointment_refund_id: jobId } }
let stripe

function load(file, mocks = {}) {
  const exports = {}
  const filename = path.join(root, file)
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  vm.runInNewContext(code, { exports, process, console: { error() {} }, require(name) {
    if (name in mocks) return mocks[name]
    if (name === '@/lib/stripe') return { getStripeClient: () => stripe }
    if (name.startsWith('.')) return load(path.relative(root, path.resolve(path.dirname(filename), `${name}.ts`)))
    return require(name)
  } }, { filename })
  return exports
}

function setup({ startWith = [], checkout = {}, useIntent = false, intent = {}, acceptThenTimeout = false, loseWrite = false, initialStatus = 'succeeded' } = {}) {
  let canClaim = true
  let loseNextWrite = loseWrite
  const job = {
    id: jobId, appointment_id: appointmentId, checkout_session_id: useIntent ? null : 'cs_test', payment_intent_id: 'pi_test',
    lease_id: 'lease_test', amount_cents: 10000, refunded_cents: 0, refunded_at: null, status: 'queued',
  }
  const refunds = [...startWith]
  const creates = []
  stripe = {
    checkout: { sessions: { retrieve: async id => {
      assert.equal(id, 'cs_test')
      return { metadata: { type: 'appointment' }, mode: 'payment', payment_status: 'paid', currency: 'eur', payment_intent: 'pi_test', amount_total: 10000, ...checkout }
    } } },
    paymentIntents: { retrieve: async id => {
      assert.equal(id, 'pi_test')
      return { metadata: { type: 'appointment', appointment_id: appointmentId }, status: 'succeeded', currency: 'eur', amount_received: 10000, ...intent }
    } },
    refunds: {
      async *list({ payment_intent }) {
        assert.equal(payment_intent, 'pi_test')
        yield* refunds
      },
      async create(params, options) {
        creates.push({ params, key: options.idempotencyKey })
        assert.equal(params.payment_intent, 'pi_test')
        assert.equal(params.reason, 'requested_by_customer')
        const refund = { ...storedRefund, status: initialStatus, amount: params.amount, metadata: params.metadata }
        refunds.push(refund)
        if (acceptThenTimeout) throw Object.assign(new Error('timeout after Stripe accepted'), { type: 'StripeConnectionError' })
        return refund
      },
    },
  }
  const db = {
    async rpc(name, params) {
      assert.equal(name, 'claim_appointment_stripe_refunds')
      assert.ok(params.p_appointment_id === null || params.p_appointment_id === appointmentId)
      if (!canClaim) return { data: [], error: null }
      canClaim = false
      return { data: [{ ...job }], error: null }
    },
    from(table) {
      assert.equal(table, 'appointment_stripe_refunds')
      let updates
      const filters = []
      const query = {
        update(values) { updates = values; return query },
        eq(field, value) { filters.push([field, value]); return query },
        select() { return query },
        async maybeSingle() {
          assert.equal(JSON.stringify(filters), JSON.stringify([['id', job.id], ['lease_id', job.lease_id]]))
          if (loseNextWrite && updates.status === 'succeeded') {
            loseNextWrite = false
            return { data: null, error: { code: 'db_unavailable' } }
          }
          Object.assign(job, updates)
          return { data: { id: job.id }, error: null }
        },
      }
      return query
    },
  }
  const { runAppointmentRefunds } = load(processRefundsFile)
  return { job, refunds, creates, run: () => runAppointmentRefunds(db, appointmentId), retry: () => { canClaim = true } }
}

async function main() {
  let fixture = setup()
  await Promise.all([fixture.run(), fixture.run()])
  assert.equal(fixture.creates.length, 1)
  assert.equal(fixture.creates[0].key, `appointment-refund:${jobId}:10000`)
  assert.equal(fixture.job.status, 'succeeded')
  assert.equal(fixture.job.refunded_cents, 10000)
  assert.equal(fixture.job.next_attempt_at, null)
  console.log('PASS: competing runs submit one refund and store the confirmed amount')

  for (const options of [{ acceptThenTimeout: true }, { loseWrite: true }]) {
    fixture = setup(options)
    assert.equal((await fixture.run()).errors, 1)
    fixture.retry()
    await fixture.run()
    assert.equal(fixture.creates.length, 1)
    assert.equal(fixture.refunds.length, 1)
    assert.equal(fixture.job.status, 'succeeded')
  }
  console.log('PASS: a lost Stripe response or database write never issues a second refund')

  fixture = setup({ startWith: [{ ...storedRefund, metadata: {}, amount: 2500 }] })
  await fixture.run()
  assert.equal(fixture.creates[0].params.amount, 7500)
  assert.equal(fixture.job.refunded_cents, 10000)
  assert.equal(fixture.job.status, 'succeeded')

  fixture = setup({ startWith: [{ ...storedRefund, metadata: {}, amount: 10000 }] })
  await fixture.run()
  assert.equal(fixture.creates.length, 0)
  assert.equal(fixture.job.status, 'succeeded')
  console.log('PASS: prior partial or full refunds are reconciled against the original charge')

  for (const [initial, final, expected] of [['pending', 'succeeded', 'succeeded'], ['requires_action', 'failed', 'failed']]) {
    fixture = setup({ initialStatus: initial })
    await fixture.run()
    assert.equal(fixture.job.status, initial)
    assert.equal(fixture.job.refunded_cents, 0)
    assert.ok(fixture.job.next_attempt_at)
    fixture.refunds[0].status = final
    fixture.retry()
    await fixture.run()
    assert.equal(fixture.job.status, expected)
    assert.equal(fixture.creates.length, 1)
    assert.equal(fixture.job.next_attempt_at, null)
  }
  console.log('PASS: pending and action-required refunds are checked again and never shown as refunded early')

  fixture = setup({ useIntent: true })
  await fixture.run()
  assert.equal(fixture.job.status, 'succeeded')
  for (const options of [{ checkout: { payment_intent: 'pi_other' } }, { checkout: { metadata: { type: 'gift_card' } } }, { useIntent: true, intent: { metadata: { type: 'appointment', appointment_id: 'other' } } }]) {
    fixture = setup(options)
    await fixture.run()
    assert.equal(fixture.creates.length, 0)
    assert.equal(fixture.job.status, 'failed')
  }
  console.log('PASS: a legacy intent must belong to this appointment, and unrelated Stripe payments cannot be refunded')

  const { runAppointmentRefunds } = load(processRefundsFile)
  const missing = await runAppointmentRefunds({ rpc: async () => ({ error: { code: 'PGRST202' } }) })
  assert.equal(missing.processed, 0)
  console.log('PASS: the refund worker tolerates an environment where the migration has not yet been applied')
}

main().catch(error => { console.error(error); process.exitCode = 1 })
