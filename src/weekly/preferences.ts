import { createHash, randomBytes } from 'node:crypto'
import { sql } from '@payloadcms/db-sqlite'
import type { PayloadHandler } from 'payload'
import { hasAnyRoles } from '../collections/auth-utils'
import { settingsEmail } from '../emails/WeeklyEmail'

const hash = (token: string) => createHash('sha256').update(token).digest('hex')
const response = (data: object, status = 200) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } })
const invalid = () => response({ error: 'Invalid or expired link' }, 400)

export const preferences: PayloadHandler = async (req) => {
  if (hasAnyRoles('events_website')({ req }) !== true) return response({}, 401)
  const body = (await req.json?.().catch(() => ({}))) ?? {}
  const { action, token } = body
  const db = req.payload.db.drizzle
  const now = new Date()
  const stamp = now.toISOString()

  if (action === 'request') {
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
    if (email.length > 254 || !/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(email)) {
      return response({ error: 'Invalid email' }, 400)
    }
    const key = randomBytes(32).toString('hex')
    const digest = hash(key)
    const cutoff = new Date(now.getTime() - 10 * 60_000).toISOString()
    // An unauthenticated request may only ask the inbox owner to review settings.
    // It cannot subscribe someone, reveal membership, or reset existing preferences.
    const [saved] = await db.all(sql`
      INSERT INTO weekly_alerts (email, request_hash, requested_at)
      VALUES (${email}, ${digest}, ${stamp})
      ON CONFLICT(email) DO UPDATE SET request_hash=excluded.request_hash,
        requested_at=excluded.requested_at, updated_at=excluded.requested_at
      WHERE weekly_alerts.requested_at < ${cutoff} OR weekly_alerts.request_hash IS NULL
      RETURNING id`)
    if (saved) {
      try {
        await req.payload.sendEmail({ to: email, ...(await settingsEmail(key)) })
      } catch {
        await db.run(sql`UPDATE weekly_alerts SET request_hash=NULL WHERE request_hash=${digest}`)
        return response({ error: 'Could not send settings link' }, 502)
      }
    }
    return response({ ok: true })
  }

  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return invalid()
  const cutoff = new Date(now.getTime() - 24 * 3600_000).toISOString()
  const verified = sql`request_hash=${hash(token)} AND requested_at > ${cutoff}`
  if (action === 'stop' || action === 'disable') {
    // One-click mail headers can stop an enrollment, never enable it.
    const credential = action === 'stop' ? sql`stop_token=${token}` : verified
    const updated =
      await db.all(sql`UPDATE weekly_alerts SET stopped_at=${stamp}, updated_at=${stamp},
       stop_token=NULL, request_hash=NULL
       WHERE ${credential} AND stopped_at IS NULL AND confirmed_at IS NOT NULL RETURNING id`)
    return action === 'disable' && !updated.length ? invalid() : response({ ok: true })
  }
  if (action === 'status') {
    const [row] = await db.all<{
      active: number
      use_history: number
      workshops: number
      shows: number
      confirmations: number
      reminders: number
      updates: number
      series: string
    }>(sql`
      SELECT confirmed_at IS NOT NULL AND stopped_at IS NULL AS active, use_history, workshops, shows,
        confirmations, reminders, updates,
        (SELECT json_group_array(json_object('id',es.id,'name',es.name,
          'muted',EXISTS (SELECT 1 FROM json_each(w.muted_series) WHERE value=es.id)))
         FROM series_subscriptions s JOIN event_series es ON es.id=s.series_id
         WHERE s.email=w.email AND s.stopped_at IS NULL) AS series
      FROM weekly_alerts w WHERE ${verified}`)
    if (!row) return invalid()
    const series = JSON.parse(row.series) as { id: number; name: string; muted: number }[]
    return response({
      active: !!row.active,
      useHistory: !!row.use_history,
      workshops: !!row.workshops,
      shows: !!row.shows,
      confirmations: !!row.confirmations,
      reminders: !!row.reminders,
      updates: !!row.updates,
      series: series.map(({ id, name, muted }) => ({ id, name, muted: !!muted })),
    })
  }
  if (action !== 'save' && action !== 'settings') return invalid()
  const { useHistory, workshops, shows, confirmations, reminders, updates, mutedSeries } = body
  // Old /weekly clients can still confirm recommendations. Only a complete
  // settings submission can change the other kinds of email.
  const active = action === 'save' ? true : body.active
  if (
    ![active, useHistory, workshops, shows].every((v) => typeof v === 'boolean') ||
    (active && !(useHistory || workshops || shows))
  ) {
    return response({ error: 'Choose an interest' }, 400)
  }
  let settings = sql``
  if (action === 'settings') {
    if (
      ![confirmations, reminders, updates].every((v) => typeof v === 'boolean') ||
      !Array.isArray(mutedSeries) ||
      mutedSeries.length > 500 ||
      !mutedSeries.every((id) => Number.isSafeInteger(id) && id > 0)
    )
      return invalid()
    settings = sql`settings_saved_at=${stamp}, confirmations=${Number(confirmations)},
      reminders=${Number(reminders)}, updates=${Number(updates)},
      muted_series=(SELECT json_group_array(s.series_id) FROM series_subscriptions s
        WHERE s.email=weekly_alerts.email AND s.stopped_at IS NULL
        AND s.series_id IN (SELECT value FROM json_each(${JSON.stringify(mutedSeries)}))),`
  }
  const enrollment = active
    ? sql`confirmed_at=CASE WHEN stopped_at IS NULL AND confirmed_at IS NOT NULL THEN confirmed_at ELSE ${stamp} END,
        stopped_at=NULL, stop_token=coalesce(stop_token,lower(hex(randomblob(32))))`
    : sql`stopped_at=CASE WHEN confirmed_at IS NOT NULL THEN coalesce(stopped_at,${stamp}) END,
        stop_token=NULL`
  // Consume the one-time proof and apply all changes atomically. Attendance
  // and recurring enrollments are never written by notification settings.
  const result = await db.all(sql`UPDATE weekly_alerts
    SET ${settings} use_history=${Number(useHistory)}, workshops=${Number(workshops)}, shows=${Number(shows)},
      updated_at=${stamp}, request_hash=NULL, ${enrollment}
    WHERE ${verified} RETURNING id`)
  return result.length ? response({ ok: true }) : invalid()
}
