import { sql } from '@payloadcms/db-sqlite'
import type { PayloadHandler } from 'payload'
import { hasAnyRoles } from './auth-utils'

/** The credential is specific to this enrollment, even after a guest rejoins. */
export const manageSeries: PayloadHandler = async (req) => {
  if (hasAnyRoles('events_website')({ req }) !== true) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const { token, action } = (await req.json?.()) ?? {}
  if (
    typeof token !== 'string' ||
    !/^[a-f0-9]{48}$/.test(token) ||
    (action !== 'status' && action !== 'stop')
  ) {
    return Response.json({ error: 'Invalid request' }, { status: 400 })
  }

  const db = req.payload.db.drizzle
  if (action === 'stop') {
    // The stop_series trigger withdraws upcoming automatic RSVPs in this same write.
    const now = new Date().toISOString()
    await db.run(sql`UPDATE series_subscriptions
      SET stopped_at = ${now}, updated_at = ${now}
      WHERE token = ${token} AND stopped_at IS NULL`)
    return Response.json({ active: false })
  }

  const [sub] = await db.all<{ id: number; name: string; seriesId: number; original: number }>(sql`
    SELECT s.id, es.name, es.id AS seriesId, s.joined_with_id AS original
    FROM series_subscriptions s JOIN event_series es ON es.id = s.series_id
    WHERE s.token = ${token} AND s.stopped_at IS NULL`)
  if (!sub) return Response.json({ active: false })

  // Only the direct signup that issued the credential and its generated dates.
  // Never return email, other series or unrelated direct bookings.
  const dates = await db.all(sql`
    SELECT e.id, e.name, e.start, r.cancel_token AS cancelToken,
      r.auto_subscription_id IS NOT NULL AS automatic
    FROM rsvps r JOIN events e ON e.id = r.event_id
    WHERE (r.auto_subscription_id = ${sub.id} OR r.id = ${sub.original})
      AND e.series_id = ${sub.seriesId} AND e.published = 1 AND coalesce(e.luma_url, '') = ''
      AND e.start > ${new Date().toISOString()} AND r.cancelled = 0
    ORDER BY e.start`)
  return Response.json(
    { active: true, seriesId: sub.seriesId, name: sub.name, dates },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
