// Run with NODE_ENV=production node --import tsx --test tests/recurring-rsvps.integration.mjs
import assert from 'node:assert/strict'
import test from 'node:test'
import { fixture } from './series-fixture.mjs'
import { migrations } from '../src/migrations/index.ts'

test('events site subscriptions', async (t) => {
  const { event, post, payload, emails, serve, close } = await fixture()
  t.after(close)
  const email = 'guest@example.org'
  const signup = (date, address = email, series = date.series) =>
    post('?depth=0', { event: date.id, subscribeTo: series, email: address, name: 'Guest' })
  const manage = async (token, action = 'status') => {
    const response = await post('/series', { token, action })
    assert.equal(response.status, 200)
    return response.data
  }
  const update = (date, data) =>
    payload.update({ collection: 'events', id: date.id, data, depth: 0 })
  const active = async (date) =>
    (
      await payload.find({
        collection: 'rsvps',
        depth: 0,
        pagination: false,
        where: { event: { equals: date.id }, cancelled: { equals: false } },
      })
    ).docs

  const earlier = await event(1)
  const first = await event(2)
  const next = await event(3)
  const draft = await event(4, { published: false })
  const luma = await event(5, { luma_url: 'https://lu.ma/sample' })
  const past = await event(6, { start: '2025-01-01T00:00:00Z', end: '2025-01-01T02:00:00Z' })
  const series = await payload.create({
    collection: 'event-series',
    data: { name: 'Soldering Club' },
  })
  const workshop = await event(7, { eventType: 'workshop', series: series.id })
  const lab = await event(8, { eventType: 'show', series: series.id })
  const oneTime = await event(9, { eventType: 'workshop' })
  let token, clubToken, added

  await t.test('requires the matching series and an open, native registration', async () => {
    assert.equal(first.series, 1)
    for (const date of [draft, luma, past]) assert.equal((await signup(date)).status, 400)
    assert.equal((await signup(first, email, series.id)).status, 409)
    assert.equal((await signup(oneTime, email, 1)).status, 409)
    assert.equal(emails.length, 0)
  })

  await t.test(
    'fills later published dates, with one confirmation and separate credentials',
    async () => {
      const result = await signup(first, 'Guest@Example.ORG')
      assert.equal(result.status, 201)
      token = result.data.doc.seriesToken
      assert.match(token, /^[0-9a-f]{48}$/)
      assert.equal(emails.length, 1)
      assert.ok(emails[0].html.includes('/rsvp/series#' + token))
      assert.ok(emails[0].text.includes('/rsvp/cancel?token=' + result.data.doc.cancelToken))
      for (const date of [earlier, draft, luma, past, workshop, lab, oneTime]) {
        assert.equal((await active(date)).length, 0)
      }
      const [automatic] = await active(next)
      assert.equal(automatic.email, email)
      assert.equal(automatic.name, 'Guest')
      assert.notEqual(automatic.cancelToken, result.data.doc.cancelToken)
      assert.equal((await signup(next)).status, 400)
      assert.equal((await active(next)).length, 1)
      const list = await manage(token)
      assert.deepEqual(
        list.dates.map((date) => date.id),
        [first.id, next.id],
      )
      assert.ok(!JSON.stringify(list).includes(email))
    },
  )

  await t.test('handles publication, live creation, editing and repeated saves', async () => {
    await update(draft, { published: true })
    await update(draft, { published: true })
    assert.equal((await active(draft)).length, 1)
    added = await event(10)
    assert.equal((await active(added)).length, 1)
    await update(added, { luma_url: 'https://lu.ma/alternative' })
    assert.equal((await active(added)).length, 0)
    await update(added, { luma_url: null })
    assert.equal((await active(added)).length, 1)
    await update(added, { eventType: 'workshop', series: series.id })
    assert.equal((await active(added)).length, 0)
    assert.equal(emails.length, 1)
  })

  await t.test(
    'isolates another series, crosses categories and leaves one-time signups alone',
    async () => {
      clubToken = (await signup(workshop)).data.doc.seriesToken
      assert.notEqual(clubToken, token)
      assert.deepEqual(
        (await manage(clubToken)).dates.map((date) => date.id),
        [workshop.id, lab.id, added.id],
      )
      assert.equal((await signup(oneTime)).data.doc.seriesToken, undefined)
      assert.ok(!emails.at(-1).text.includes('/rsvp/series'))
    },
  )

  await t.test(
    'a skip survives republication and rejoining a date never reveals a prior token',
    async () => {
      const [auto] = await active(next)
      await post('/cancel', { token: auto.cancelToken })
      await update(next, { published: false })
      await update(next, { published: true })
      assert.equal((await active(next)).length, 0)
      const rejoin = await signup(next)
      assert.equal(rejoin.status, 201)
      assert.equal(rejoin.data.doc.seriesToken, undefined)
      assert.ok(emails.at(-1).text.includes('/rsvp/series#' + token))
      const [direct] = await active(first)
      await post('/cancel', { token: direct.cancelToken })
      assert.equal((await active(first)).length, 0)
      assert.equal((await active(draft)).length, 1)
      assert.equal((await active(await event(11))).length, 1)
    },
  )

  await t.test(
    'requires a credential and only stops automatic bookings for this enrollment',
    async () => {
      const noAuth = await serve(
        new Request('http://localhost/api/rsvps/series', {
          method: 'POST',
          body: JSON.stringify({ token, action: 'stop' }),
        }),
      )
      assert.equal(noAuth.status, 401)
      assert.equal((await post('/series', { token: 'invalid', action: 'stop' })).status, 400)
      assert.equal((await manage('0'.repeat(48))).active, false)
      assert.equal((await manage(token)).active, true)
      await manage(token, 'stop')
      await manage(token, 'stop')
      assert.equal((await manage(token)).active, false)
      assert.equal((await active(next)).length, 1)
      assert.equal((await active(draft)).length, 0)
      assert.equal((await active(lab)).length, 1)
      assert.equal((await active(oneTime)).length, 1)
      const future = await event(12)
      assert.equal((await active(future)).length, 0)
      const renewed = (await signup(draft)).data.doc.seriesToken
      assert.notEqual(renewed, token)
      await manage(token, 'stop')
      assert.equal((await active(future)).length, 1)
      assert.equal((await manage(renewed)).active, true)
    },
  )

  await t.test(
    'fills the gap when joining an earlier date without duplicating the series',
    async () => {
      const late = await event(16)
      const middle = await event(15)
      const early = await event(14)
      const firstSignup = await signup(late, 'later@example.org')
      const originalToken = firstSignup.data.doc.seriesToken
      assert.equal((await manage(originalToken)).dates.length, 1)
      const earlySignup = await signup(early, 'later@example.org')
      assert.equal(earlySignup.data.doc.seriesToken, undefined)
      assert.deepEqual(
        (await manage(originalToken)).dates.map((date) => date.id),
        [middle.id, late.id],
      )
      assert.equal(
        (await active(late)).filter((rsvp) => rsvp.email === 'later@example.org').length,
        1,
      )
      assert.equal(
        (
          await payload.find({
            collection: 'series-subscriptions',
            where: { email: { equals: 'later@example.org' } },
          })
        ).totalDocs,
        1,
      )
    },
  )

  await t.test(
    'rolls back without dropping direct signups and does not reenroll history',
    async () => {
      const migration = migrations.find((entry) => entry.name.endsWith('_recurring_rsvps'))
      const db = payload.db.drizzle
      await migration.down({ db })
      await migration.up({ db })
      assert.equal((await active(oneTime)).length, 1)
      assert.equal((await active(next)).length, 1)
      assert.equal((await active(lab)).length, 0)
      assert.equal((await active(await event(13))).length, 0)
      assert.equal(
        (await payload.findByID({ collection: 'events', id: next.id, depth: 0 })).series,
        1,
      )
      assert.deepEqual((await db.$client.execute('PRAGMA foreign_key_check')).rows, [])
    },
  )
})
