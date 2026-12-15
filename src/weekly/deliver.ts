import { sql } from '@payloadcms/db-sqlite'
import type { Payload, PayloadHandler } from 'payload'
import { hasAnyRoles } from '../collections/auth-utils'
import { weeklyEmail } from '../emails/WeeklyEmail'
import { alertWindow, matchEvents, type Upcoming, type Subject } from './match'

type Subscriber = {
  id: number
  email: string
  token: string
  version: string
  useHistory: number
  workshops: number
  shows: number
}
type EventRow = Omit<Upcoming, 'tags'> & { tags: string }
type Activity = EventRow & { subscriber: number; past: number }

// Only the authenticated scheduler is allowed to run this. Its request cannot
// supply a clock, an audience or the contents of an email.
export const deliver: PayloadHandler = async (req) => {
  if (hasAnyRoles('events_website')({ req }) !== true) return Response.json({}, { status: 401 })
  const stats = await runWeeklyAlerts(req.payload, new Date())
  return Response.json(stats, { status: stats.failed ? 502 : 200 })
}

export async function runWeeklyAlerts(payload: Payload, now: Date) {
  const window = alertWindow(now)
  const stats = { sent: 0, failed: 0 }
  if (!window) return stats
  const db = payload.db.drizzle
  const stamp = now.toISOString()
  const stale = new Date(now.getTime() - 30 * 60_000).toISOString()
  // Unconfirmed requests are temporary. Keep previous enrollment and opt-out
  // records even after the private settings link has expired.
  const expired = new Date(now.getTime() - 24 * 3600_000).toISOString()
  await db.run(
    sql`DELETE FROM weekly_alerts WHERE confirmed_at IS NULL AND settings_saved_at IS NULL AND requested_at < ${expired}`,
  )
  const eligible = sql`confirmed_at IS NOT NULL AND stopped_at IS NULL AND stop_token IS NOT NULL
    AND (sent_week IS NULL OR sent_week <> ${window.week})
    AND (claimed_at IS NULL OR claimed_at < ${stale})
    AND NOT EXISTS (SELECT 1 FROM rsvps opt WHERE lower(trim(opt.email))=weekly_alerts.email AND opt.unsubscribed=1)`
  const fields = sql`e.id, e.name, e.event_type AS eventType, e.start, e.slug, e.location_name AS location,
    (SELECT json_group_array(t.text) FROM events_texts t WHERE t.parent_id=e.id AND t.path='tags' AND t.text IS NOT NULL) AS tags`
  const candidates = await db.all<EventRow>(sql`
    SELECT ${fields} FROM events e WHERE e.published=1 AND e.start > ${stamp}
    AND e.start <= ${window.through} AND coalesce(e.slug,'') <> '' ORDER BY e.start`)
  if (!candidates.length) return stats
  const events = candidates.map((e) => ({ ...e, tags: JSON.parse(e.tags) as string[] }))
  let after = 0
  while (true) {
    const batch = await db.all<Subscriber>(sql`
      SELECT id,email,stop_token AS token,updated_at AS version,use_history AS useHistory,workshops,shows
      FROM weekly_alerts WHERE id>${after} AND ${eligible} ORDER BY id LIMIT 100`)
    if (!batch.length) break
    const last = batch[batch.length - 1].id
    // A guest's own past signups teach interests. Any existing RSVP (including
    // a skipped date) excludes that event. A stopped series stays quiet.
    const activity = await db.all<Activity>(sql`
      SELECT w.id AS subscriber, e.start <= ${stamp} AS past, ${fields}
      FROM weekly_alerts w JOIN rsvps r ON lower(trim(r.email))=w.email
      JOIN events e ON e.id=r.event_id
      WHERE w.id>${after} AND w.id<=${last} AND w.confirmed_at IS NOT NULL AND w.stopped_at IS NULL
        AND e.published=1 AND e.start<=${window.through}
        AND (e.start > ${stamp} OR (w.use_history=1 AND r.cancelled=0
          AND r.unsubscribed=0 AND r.auto_subscription_id IS NULL))`)
    const stopped = await db.all<{ subscriber: number; id: number }>(sql`
      SELECT w.id AS subscriber, e.id FROM weekly_alerts w
      JOIN series_subscriptions s ON s.email=w.email
      JOIN events e ON e.series_id=s.series_id
      WHERE w.id>${after} AND w.id<=${last} AND s.stopped_at IS NOT NULL
        AND e.start>${stamp} AND e.start<=${window.through}`)
    after = last

    const send = async (user: Subscriber) => {
      const history: Subject[] = []
      const excluded = new Set(
        stopped.filter((row) => row.subscriber === user.id).map((row) => row.id),
      )
      for (const row of activity) {
        if (row.subscriber !== user.id) continue
        if (row.past) history.push({ eventType: row.eventType, tags: JSON.parse(row.tags) })
        else excluded.add(row.id)
      }
      const matches = matchEvents(
        { useHistory: !!user.useHistory, workshops: !!user.workshops, shows: !!user.shows },
        history,
        events,
        excluded,
      )
      if (!matches.length) return
      const message = await weeklyEmail(matches, user.token)
      // Check consent and take a lease with one write so two cron invocations
      // cannot send the same weekly alert. Failed leases expire before retry.
      const ids = sql.join(
        matches.map((event) => sql`${event.id}`),
        sql`, `,
      )
      const [claimed] = await db.all(sql`
        UPDATE weekly_alerts SET claimed_at=${stamp}
        WHERE id=${user.id} AND updated_at=${user.version} AND stop_token=${user.token}
          AND ${eligible}
          AND NOT EXISTS (SELECT 1 FROM rsvps r WHERE r.event_id IN (${ids})
            AND lower(trim(r.email)) = weekly_alerts.email)
          AND (SELECT count(*) FROM events e WHERE e.id IN (${ids}) AND e.published=1
            AND e.start>${stamp} AND e.start<=${window.through})=${matches.length}
        RETURNING id`)
      if (!claimed) return
      try {
        await payload.sendEmail({ to: user.email, ...message })
      } catch {
        stats.failed++
        console.error('Could not deliver weekly alert', user.id)
        return
      }
      await db.run(sql`UPDATE weekly_alerts SET sent_week=${window.week},last_sent_at=${stamp},claimed_at=NULL
        WHERE id=${user.id} AND claimed_at=${stamp}`)
      stats.sent++
    }
    for (let i = 0; i < batch.length; i += 4) await Promise.all(batch.slice(i, i + 4).map(send))
  }
  return stats
}
