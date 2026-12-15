import assert from 'node:assert/strict'
import test from 'node:test'
import { fixture } from './series-fixture.mjs'
import { runWeeklyAlerts } from '../src/weekly/deliver.ts'
import { alertWindow, matchEvents } from '../src/weekly/match.ts'
import { migrations } from '../src/migrations/index.ts'

test('Indianapolis Mondays keep the next local boundary across DST', () => {
  assert.equal(alertWindow(new Date('2027-03-08T14:00Z')), null)
  assert.deepEqual(alertWindow(new Date('2027-03-08T15:00Z')), {
    week: '2027-03-08',
    through: '2027-03-15T14:00:00.000Z',
  })
  assert.equal(alertWindow(new Date('2027-11-01T14:00Z')).through, '2027-11-08T15:00:00.000Z')
  assert.equal(alertWindow(new Date('2027-03-09T15:00Z')), null)
  assert.equal(alertWindow(new Date('2027-03-15T18:00Z')), null)
})
test('exact, normalized category and topic matches are distinct from substring matches', () => {
  const past = [{ eventType: 'Open Lab', tags: [' Live   Music '] }]
  const candidates = ['open-lab', 'lab', 'talk', 'concert'].map((eventType, id) => ({
    eventType,
    id,
    tags: id === 3 ? ['live-music'] : [],
    start: '2027-02-02',
  }))
  assert.deepEqual(
    matchEvents({ useHistory: true }, past, candidates, new Set()).map((r) => r.id),
    [0, 3],
  )
  assert.equal(matchEvents({}, past, candidates, new Set()).length, 0)
})

test('weekly event alerts', async (t) => {
  const { payload, apiKey, serve, emails, event, close } = await fixture()
  t.after(close)
  const db = payload.db.drizzle.$client
  const api = async (body, path = 'preferences', key = apiKey) => {
    const r = await serve(
      new Request('http://localhost/api/weekly-alerts/' + path, {
        method: 'POST',
        headers: {
          Authorization: 'service-accounts API-Key ' + key,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      }),
    )
    return { status: r.status, data: await r.json() }
  }
  const request = async (email) => {
    const response = await api({ action: 'request', email })
    assert.deepEqual(response, { status: 200, data: { ok: true } })
    const message = emails.at(-1)
    assert.equal(message.to, email.trim().toLowerCase())
    const token = message.text.match(/#settings\/([0-9a-f]{64})/)[1]
    assert.ok(message.html.includes('#settings/' + token))
    return token
  }
  const save = async (token, options = {}) =>
    api({ action: 'save', token, useHistory: true, workshops: false, shows: false, ...options })
  const direct = 'direct@example.org'
  const never = 'unconfirmed@example.org'
  const one = 'one@example.org'
  const blocked = 'blocked@example.org'
  const auto = 'automatic@example.org'
  const none = 'none@example.org'
  const monday = new Date('2030-01-07T15:00:00Z')
  const send = (date = monday) => runWeeklyAlerts(payload, date)
  const make = async (n, name, eventType, day, options = {}) =>
    event(n, {
      name,
      slug: 'event-' + n,
      eventType,
      start: new Date(+monday + day * 86400000).toISOString(),
      end: new Date(+monday + day * 86400000 + 3600000).toISOString(),
      ...options,
    })
  const signup = (e, email, flags = {}) =>
    db.execute({
      sql: 'INSERT INTO rsvps (event_id,email,cancelled,unsubscribed,auto_subscription_id) VALUES (?,?,?,?,?)',
      args: [e.id, email, Number(!!flags.cancelled), Number(!!flags.optout), flags.auto ?? null],
    })
  const past = await make(1, 'Workshop one', 'workshop', -40, { tags: ['Hardware'] })
  const cancelled = await make(2, 'Concert', 'show', -8)
  const recommended = await make(3, 'Build a keyboard', 'workshop', 1, { tags: ['Hardware'] })
  const tagged = await make(4, 'Open studio', 'demo', 2, { tags: ['hardware'] })
  const show = await make(5, 'Performance', 'show', 3)
  const booked = await make(6, 'Already booked', 'workshop', 4)
  const skipped = await make(7, 'Already skipped', 'workshop', 5)
  await make(8, 'Later workshop', 'workshop', 8)
  await make(9, 'Secret workshop', 'workshop', 1, { published: false })
  await signup(past, ' Direct@EXAMPLE.org ')
  await signup(cancelled, direct, { cancelled: true })
  await signup(booked, direct)
  await signup(skipped, direct, { cancelled: true })
  await signup(past, blocked, { optout: true })
  await signup(past, never)
  await signup(past, none)
  const { lastInsertRowid } = await db.execute({
    sql: "INSERT INTO series_subscriptions (email,series_id,starts_at,token) VALUES (?,1,'2026-01-01','dummy')",
    args: [auto],
  })
  await signup(past, auto, { auto: Number(lastInsertRowid) })

  await t.test(
    'only authenticated service calls and confirmed mailbox owners can subscribe',
    async () => {
      assert.equal((await api({ action: 'request', email: one }, 'preferences', 'bad')).status, 401)
      assert.equal((await api({}, 'deliver', 'bad')).status, 401)
      assert.equal(
        (await api({ action: 'request', email: 'a@example.org,b@example.org' })).status,
        400,
      )
      assert.equal(emails.length, 0)
      const token = await request(' Direct@EXAMPLE.org ')
      await api({ action: 'request', email: direct })
      assert.equal(emails.length, 1)
      assert.equal((await api({ action: 'status', token })).data.active, false)
      await request(never)
      assert.equal(
        (await db.execute('SELECT count(*) n FROM weekly_alerts WHERE confirmed_at IS NOT NULL'))
          .rows[0].n,
        0,
      )
      assert.equal((await save(token, { useHistory: false })).status, 400)
      assert.equal((await save(token)).status, 200)
      assert.equal((await save(token)).status, 400)
      assert.equal((await save(await request(one), { useHistory: false, shows: true })).status, 200)
      assert.equal((await save(await request(auto))).status, 200)
      assert.equal((await save(await request(blocked), { workshops: true })).status, 200)
      const stale = await request('old@example.org')
      await db.execute(
        "UPDATE weekly_alerts SET requested_at='2020-01-01' WHERE email='old@example.org'",
      )
      assert.equal((await save(stale)).status, 400)
      emails.length = 0
    },
  )
  await t.test(
    'one private email per week and only relevant dates, even on overlapping runs',
    async () => {
      await Promise.all([send(), send()])
      assert.equal(emails.length, 2)
      const personal = emails.find((m) => m.to === direct)
      const onlyShow = emails.find((m) => m.to === one)
      assert.ok(personal && !personal.bcc && !personal.cc)
      for (const message of [personal.text, personal.html]) {
        assert.ok(message.includes('/events/workshop/' + recommended.slug))
        assert.ok(message.includes('/events/demo/' + tagged.slug))
        assert.ok(
          !message.includes('Performance') &&
            !message.includes('Already') &&
            !message.includes('Later workshop') &&
            !message.includes('Secret workshop'),
        )
      }
      assert.equal(personal.text.split('Build a keyboard').length, 2)
      assert.ok(onlyShow.text.includes('/events/show/' + show.slug))
      assert.ok(!onlyShow.text.includes('Build a keyboard'))
      assert.equal((await send()).sent, 0)
      assert.equal((await send(new Date('2030-01-08T15:00Z'))).sent, 0)
      assert.equal(personal.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click')
      assert.equal((await db.execute('SELECT count(*) n FROM rsvps')).rows[0].n, 8)
    },
  )
  await t.test(
    'unsubscribe is isolated, invalidates old links and requires fresh consent to rejoin',
    async () => {
      const msg = emails.find((m) => m.to === direct)
      const stop = msg.text.match(/#stop\/([a-f0-9]{64})/)[1]
      assert.ok(msg.headers['List-Unsubscribe'].includes(stop))
      const link = await request(direct)
      assert.equal((await api({ action: 'status', token: link })).data.active, true)
      await api({ action: 'stop', token: stop })
      assert.equal((await save(link)).status, 400)
      assert.equal((await save(await request(direct))).status, 200)
      await api({ action: 'stop', token: stop })
      assert.equal(
        (
          await db.execute(
            'SELECT count(*) n FROM weekly_alerts WHERE confirmed_at IS NOT NULL AND stopped_at IS NULL',
          )
        ).rows[0].n,
        4,
      )
      const k = await request(one)
      assert.equal((await api({ action: 'disable', token: k })).status, 200)
      assert.equal(
        (await db.execute('SELECT count(*) n FROM series_subscriptions WHERE stopped_at IS NULL'))
          .rows[0].n,
        1,
      )
      assert.equal((await db.execute('SELECT count(*) n FROM rsvps')).rows[0].n, 8)
    },
  )
  await t.test(
    'a past show matches a new show without opting into all shows, and empty weeks stay quiet',
    async () => {
      const attendee = 'previous-show@example.org'
      await signup(cancelled, attendee)
      await save(await request(attendee))
      emails.length = 0
      assert.deepEqual(await send(), { sent: 1, failed: 0 })
      assert.equal(emails.length, 1)
      assert.equal(emails[0].to, attendee)
      assert.ok(emails[0].text.includes('Performance'))
      assert.ok(!emails[0].text.includes('Build a keyboard'))
      assert.equal((await send(new Date('2030-02-04T15:00:00Z'))).sent, 0)
      assert.equal(emails.length, 1)
      assert.equal(
        (await db.execute('SELECT count(*) n FROM weekly_alerts WHERE confirmed_at IS NULL'))
          .rows[0].n,
        0,
      )
    },
  )
  await t.test('only failed deliveries retry after their lease expires', async () => {
    const orig = payload.sendEmail
    payload.sendEmail = async () => {
      throw Error('simulated failure')
    }
    const later = new Date('2030-01-14T15:00Z')
    assert.deepEqual(await send(later), { sent: 0, failed: 1 })
    payload.sendEmail = orig
    assert.equal((await send(later)).sent, 0)
    assert.equal((await send(new Date(+later + 3600000))).sent, 1)
    assert.equal((await send(new Date(+later + 7200000))).sent, 0)
  })
  await t.test('migration rollback preserves RSVP and recurring series records', async () => {
    const migration = migrations.find((m) => m.name.endsWith('weekly_alerts'))
    await migration.down({ db: payload.db.drizzle })
    await migration.up({ db: payload.db.drizzle })
    assert.deepEqual((await db.execute('PRAGMA foreign_key_check')).rows, [])
    assert.equal((await db.execute('SELECT count(*) n FROM rsvps')).rows[0].n, 9)
  })
})
