// NODE_ENV=production node --import tsx --test tests/series-reminders.integration.mjs
import assert from 'node:assert/strict'
import test from 'node:test'
import { fixture } from './series-fixture.mjs'

test('recurring reminders are private, resumable and scoped to active subscriptions', async (t) => {
  const { payload, apiKey, event, emails, serve, post, close } = await fixture()
  t.after(close)
  const db = payload.db.drizzle.$client
  const tick = (key = apiKey) =>
    serve(
      new Request('http://localhost/api/events/send-reminders?scope=series', {
        method: 'POST',
        headers: { Authorization: 'service-accounts API-Key ' + key },
      }),
    )
  const due = { start: new Date(Date.now() + 23.5 * 3600000).toISOString() }
  const first = await event(1, due)
  await event(2, { ...due, published: false })
  await event(3, { ...due, eventType: 'workshop' })
  await event(4, { ...due, luma_url: 'https://lu.ma/sample' })
  await event(5)
  const direct = await post('?depth=0', {
    email: 'first@example.org',
    subscribeTo: 1,
    event: first.id,
  })
  assert.equal(direct.status, 201)
  emails.length = 0
  // Same insert path as a one-time import, with no signup confirmation.
  await db.execute(`WITH RECURSIVE people(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM people WHERE n<81)
    INSERT INTO series_subscriptions (series_id,email,starts_at,token)
    SELECT 1,'member'||n||'@example.org',strftime('%Y-%m-%dT%H:%M:%fZ','now'),lower(hex(randomblob(24))) FROM people`)
  await db.execute("UPDATE rsvps SET cancelled=1 WHERE email='member1@example.org'")
  await db.execute("UPDATE rsvps SET unsubscribed=1 WHERE email='member2@example.org'")
  await db.execute(
    "UPDATE series_subscriptions SET stopped_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE email='member3@example.org'",
  )
  assert.equal((await tick('invalid')).status, 401)
  assert.equal(emails.length, 0)
  const send = payload.sendEmail
  payload.sendEmail = async (message) => {
    if (message.to === 'member4@example.org') throw Error('Simulated transient delivery failure')
    return send(message)
  }
  const firstTry = await tick()
  const data = await firstTry.json()
  assert.equal(firstTry.status, 502, JSON.stringify(data))
  assert.equal(data.processed.length, 1)
  assert.equal(data.processed[0].recipients, 78)
  assert.equal(emails.length, 78)
  assert.equal((await tick()).status, 502)
  assert.equal(emails.length, 78)
  payload.sendEmail = send
  await db.execute(
    "UPDATE rsvps SET reminder_claimed_at='2025-01-01T00:00:00.000Z' WHERE reminder_claimed_at IS NOT NULL",
  )
  const retry = await tick()
  assert.equal(retry.status, 200, JSON.stringify(await retry.json()))
  assert.equal((await tick()).status, 200)
  assert.equal(emails.length, 79)
  assert.equal(new Set(emails.map((m) => m.to)).size, 79)
  const rows = (
    await db.execute({
      sql: `SELECT r.email, s.token, r.cancel_token FROM rsvps r JOIN series_subscriptions s ON r.email=s.email WHERE r.event_id=? AND r.reminder_sent_at IS NOT NULL`,
      args: [first.id],
    })
  ).rows
  assert.equal(rows.length, 79)
  for (const { to, html, text, bcc, cc } of emails) {
    assert.ok(!bcc && !cc)
    const guest = rows.find((r) => r.email === to)
    assert.ok(guest)
    for (const content of [text, html]) {
      assert.ok(content.includes('/rsvp/series#' + guest.token))
      assert.ok(content.includes('/rsvp/cancel?token=' + guest.cancel_token))
      assert.equal(content.split('/rsvp/series#').length, 2)
    }
  }
  const imported = rows.find((r) => r.email === 'member4@example.org')
  const managed = await post('/series', { token: imported.token, action: 'status' })
  assert.deepEqual(
    managed.data.dates.map((d) => d.id),
    [first.id, 5],
  )
  const logs = (await db.execute('SELECT body FROM emails')).rows
  assert.equal(logs.length, 1)
  assert.ok(!logs[0].body.includes('/rsvp/'))
  assert.equal(
    (await db.execute('SELECT count(*) AS n FROM events WHERE reminders_sent=1')).rows[0].n,
    1,
  )
})
