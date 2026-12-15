import assert from 'node:assert/strict'
import test from 'node:test'
import { fixture } from './series-fixture.mjs'
import { eventRecipients } from '../src/collections/notificationRecipients.ts'
import { runWeeklyAlerts } from '../src/weekly/deliver.ts'
import { matchEvents } from '../src/weekly/match.ts'
import { migrations } from '../src/migrations/index.ts'

test('shared topics link special events without matching every special event', () => {
  const history = [{ eventType: 'Special', tags: ['Developer tools'] }]
  const suggestions = matchEvents(
    { useHistory: true },
    history,
    [
      { id: 1, eventType: 'Special', tags: ['Socials'], start: '2030-01-09' },
      { id: 2, eventType: 'workshop', tags: ['Developer tools'], start: '2030-01-08' },
      { id: 3, eventType: 'Special', tags: ['Developer tools'], start: '2030-01-09' },
    ],
    new Set(),
  )
  assert.deepEqual(
    suggestions.map((e) => [e.id, e.reason]),
    [
      [2, 'Developer tools'],
      [3, 'Developer tools'],
    ],
  )
})

test('notification settings are private and independent of attendance', async (t) => {
  const { payload, apiKey, event, emails, post, serve, close } = await fixture()
  t.after(close)
  const db = payload.db.drizzle.$client
  const email = 'guest@example.org'
  const other = 'other@example.org'
  const call = async (body) => {
    const res = await serve(
      new Request('http://localhost/api/weekly-alerts/preferences', {
        method: 'POST',
        headers: {
          Authorization: 'service-accounts API-Key ' + apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      }),
    )
    return { status: res.status, body: await res.json() }
  }
  const link = async (address = email) => {
    const r = await call({ action: 'request', email: address })
    assert.deepEqual(r, { status: 200, body: { ok: true } })
    const msg = emails.at(-1)
    assert.equal(msg.to, address)
    assert.ok(msg.html.includes('/notifications#settings/'))
    return msg.text.match(/#settings\/([a-f0-9]{64})/)[1]
  }
  const status = async (token) => (await call({ action: 'status', token })).body
  const defaults = {
    active: false,
    useHistory: true,
    workshops: false,
    shows: false,
    confirmations: true,
    reminders: true,
    updates: true,
  }
  const save = (token, values = {}) =>
    call({ action: 'settings', token, mutedSeries: [], ...defaults, ...values })
  const a = await event(1, { start: new Date(Date.now() + 23.5 * 3600000).toISOString() })
  const b = await event(2, { eventType: 'workshop', tags: ['Web development'] })
  const series = await payload.create({ collection: 'event-series', data: { name: 'Studio' } })
  const c = await event(3, { eventType: 'studio', series: series.id })
  let token = await link()
  assert.deepEqual(await status(token), { ...defaults, series: [] })
  assert.equal((await save(token, { updates: 'false' })).status, 400)
  assert.equal((await save(token, { active: true, useHistory: false })).status, 400)
  assert.equal((await save(token, { confirmations: false, updates: false })).status, 200)
  assert.equal((await save(token)).status, 400)
  assert.equal((await call({ action: 'status', token })).status, 400)
  emails.length = 0
  const rsvp = await post('?depth=0', {
    event: a.id,
    email: ' Guest@EXAMPLE.ORG '.trim(),
    subscribeTo: 1,
  })
  assert.equal(rsvp.status, 201)
  assert.ok(rsvp.data.doc.seriesToken)
  await post('?depth=0', { event: b.id, email })
  await post('?depth=0', { event: c.id, email, subscribeTo: series.id })
  assert.equal(emails.length, 0)
  await post('?depth=0', { event: a.id, email: other, subscribeTo: 1 })
  assert.equal(emails.length, 1)
  assert.ok(emails[0].text.includes('/notifications'))
  assert.ok(emails[0].html.includes('/notifications'))
  const attendance = async () =>
    (await db.execute('SELECT id,email,event_id,cancelled,unsubscribed FROM rsvps ORDER BY id'))
      .rows
  const before = await attendance()
  assert.equal(before.length, 4)
  token = await link()
  const info = await status(token)
  assert.equal(info.active, false)
  assert.equal(info.confirmations, false)
  assert.deepEqual(
    info.series.sort((x, y) => x.id - y.id),
    [
      { id: 1, name: 'Hack Night', muted: false },
      { id: series.id, name: 'Studio', muted: false },
    ],
  )
  await save(token, { mutedSeries: [1, 9999], updates: false })
  assert.deepEqual(await eventRecipients(payload, a.id, 'reminders'), [other])
  assert.deepEqual(await eventRecipients(payload, a.id, 'updates'), [other])
  assert.deepEqual(await eventRecipients(payload, b.id, 'reminders'), [email])
  assert.deepEqual(await eventRecipients(payload, c.id, 'reminders'), [email])
  const tick = () =>
    serve(
      new Request('http://localhost/api/events/send-reminders?scope=series', {
        method: 'POST',
        headers: { Authorization: 'service-accounts API-Key ' + apiKey },
      }),
    )
  emails.length = 0
  assert.equal((await tick()).status, 200)
  assert.deepEqual(
    emails.map((m) => m.to),
    [other],
  )
  assert.ok(emails[0].html.includes('/notifications'))
  // Expired sign-in cleanup must not remove settings for someone without weekly alerts.
  await runWeeklyAlerts(payload, new Date('2030-01-07T15:00:00Z'))
  token = await link()
  assert.equal((await status(token)).series.find((s) => s.id === 1).muted, true)
  assert.equal((await status(token)).updates, false)
  assert.equal((await save(token, { active: true, reminders: false, updates: true })).status, 200)
  assert.deepEqual(await eventRecipients(payload, b.id, 'reminders'), [])
  assert.deepEqual(await eventRecipients(payload, b.id, 'updates'), [email])
  const stop = (
    await db.execute('SELECT stop_token FROM weekly_alerts WHERE confirmed_at IS NOT NULL')
  ).rows[0].stop_token
  assert.equal((await call({ action: 'stop', token: stop })).status, 200)
  assert.deepEqual(await eventRecipients(payload, c.id, 'reminders'), [])
  assert.deepEqual(await attendance(), before)
  assert.equal(
    (await db.execute('SELECT count(*) n FROM series_subscriptions WHERE stopped_at IS NULL'))
      .rows[0].n,
    3,
  )
  const member = 'member@example.org'
  const callAuth = (body, authHeader = 'service-accounts API-Key ' + apiKey) =>
    serve(
      new Request('http://localhost/api/weekly-alerts/preferences', {
        method: 'POST',
        headers: {
          ...(authHeader ? { Authorization: authHeader } : {}),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      }),
    ).then(async (res) => ({ status: res.status, body: await res.json() }))
  assert.equal((await callAuth({ action: 'authenticated-status', email: member }, '')).status, 401)
  assert.equal((await callAuth({ action: 'authenticated-status', email: 'bad' })).status, 400)
  assert.equal(
    (
      await callAuth({
        action: 'authenticated-settings',
        email: 'bad',
        ...defaults,
        mutedSeries: [],
      })
    ).status,
    400,
  )

  await post('?depth=0', { event: a.id, email: ' Member@EXAMPLE.ORG '.trim(), subscribeTo: 1 })
  await post('?depth=0', { event: c.id, email: member, subscribeTo: series.id })
  const attendanceWithMember = await attendance()

  const initialMember = await callAuth({
    action: 'authenticated-status',
    email: '  MEMBER@example.org ',
  })
  assert.equal(initialMember.status, 200)
  assert.deepEqual(
    {
      ...initialMember.body,
      series: initialMember.body.series.sort((x, y) => x.id - y.id),
    },
    {
      ...defaults,
      series: [
        { id: 1, name: 'Hack Night', muted: false },
        { id: series.id, name: 'Studio', muted: false },
      ],
    },
  )

  assert.equal(
    (
      await callAuth({
        action: 'authenticated-settings',
        email: member,
        active: true,
        useHistory: false,
        workshops: true,
        shows: false,
        confirmations: false,
        reminders: true,
        updates: false,
        mutedSeries: [1, 99999],
      })
    ).status,
    200,
  )
  const savedMember = await callAuth({ action: 'authenticated-status', email: member })
  assert.deepEqual(
    {
      ...savedMember.body,
      series: savedMember.body.series.sort((x, y) => x.id - y.id),
    },
    {
      active: true,
      useHistory: false,
      workshops: true,
      shows: false,
      confirmations: false,
      reminders: true,
      updates: false,
      series: [
        { id: 1, name: 'Hack Night', muted: true },
        { id: series.id, name: 'Studio', muted: false },
      ],
    },
  )
  assert.deepEqual(await eventRecipients(payload, a.id, 'reminders'), [other])
  assert.deepEqual(await eventRecipients(payload, c.id, 'reminders'), [member])
  assert.deepEqual(await eventRecipients(payload, c.id, 'updates'), [email])
  emails.length = 0
  await post('?depth=0', { event: c.id, email: member })
  assert.equal(emails.length, 0)

  assert.equal(
    (
      await callAuth({
        action: 'authenticated-settings',
        email: member,
        active: false,
        useHistory: false,
        workshops: true,
        shows: false,
        confirmations: false,
        reminders: false,
        updates: true,
        mutedSeries: [],
      })
    ).status,
    200,
  )
  const disabledMember = await callAuth({ action: 'authenticated-status', email: member })
  assert.equal(disabledMember.body.active, false)
  assert.equal(disabledMember.body.reminders, false)
  assert.equal(disabledMember.body.updates, true)
  assert.deepEqual(
    disabledMember.body.series.map((s) => s.muted),
    [false, false],
  )
  assert.deepEqual(await attendance(), attendanceWithMember)

  const migration = migrations.find((m) => m.name.endsWith('notification_settings'))
  await migration.down({ db: payload.db.drizzle })
  await migration.up({ db: payload.db.drizzle })
  assert.deepEqual(await attendance(), attendanceWithMember)
})
