import { sql } from '@payloadcms/db-sqlite'
import type { Payload } from 'payload'

// Shared by scheduled reminders (including the final claim) and organizer
// reminders. A missing preferences row preserves the existing RSVP defaults.
export const acceptsReminders = sql`NOT EXISTS (
  SELECT 1 FROM weekly_alerts w WHERE w.email=lower(trim(r.email))
    AND (w.reminders=0 OR EXISTS (SELECT 1 FROM json_each(w.muted_series) WHERE value=e.series_id))
)`

export async function eventRecipients(
  payload: Payload,
  eventId: number,
  kind: 'reminders' | 'updates',
) {
  const allowed =
    kind === 'reminders'
      ? acceptsReminders
      : sql`NOT EXISTS (
    SELECT 1 FROM weekly_alerts w WHERE w.email=lower(trim(r.email)) AND w.updates=0)`
  const rows = await payload.db.drizzle.all<{ email: string }>(sql`
    SELECT DISTINCT lower(trim(r.email)) AS email FROM rsvps r
    JOIN events e ON r.event_id=e.id
    WHERE e.id=${eventId} AND r.unsubscribed=0 AND coalesce(r.cancelled,0)=0
      AND trim(r.email)<>'' AND ${allowed}`)
  return rows.map(({ email }) => email)
}
