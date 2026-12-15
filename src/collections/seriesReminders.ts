import { acceptsReminders } from './notificationRecipients'
import { sql } from '@payloadcms/db-sqlite'
import type { PayloadRequest } from 'payload'
import type { Event } from '@/payload-types'

type Guest = { id: number; email: string; cancelToken: string; seriesToken: string }
type Message = { subject: string; text: string; html: string }

// Only a current enrollment tied to this date can receive a management link.
// Keep credentials in the individual message, never in the shared email log.
export async function sendSeriesReminders(
  { payload }: PayloadRequest,
  event: Event,
  compose: (date: Event, guest?: Guest) => Promise<Message>,
) {
  const db = payload.db.drizzle
  const pending = sql`
    FROM rsvps r
    JOIN events e ON r.event_id = e.id
    JOIN series_subscriptions s ON s.series_id = e.series_id
      AND s.email = lower(trim(r.email)) AND s.stopped_at IS NULL
      AND (r.auto_subscription_id = s.id OR r.subscribe_to_id = s.series_id)
    WHERE e.id = ${event.id} AND e.published = 1 AND coalesce(e.luma_url, '') = ''
      AND e.start = ${event.start} AND coalesce(e.reminders_sent, 0) = 0
      AND r.cancelled = 0 AND r.unsubscribed = 0 AND r.reminder_sent_at IS NULL AND ${acceptsReminders}`

  const guests = await db.all<Guest>(sql`
    SELECT r.id, s.email, r.cancel_token AS cancelToken, s.token AS seriesToken ${pending}`)
  let sent = 0
  // Recheck opt-outs at claim time. Overlapping cron ticks cannot claim the
  // same RSVP, and a terminated worker's claims expire before the next tick.
  const deliver = async (guest: Guest) => {
    const claim = new Date().toISOString()
    const stale = new Date(Date.now() - 30 * 60_000).toISOString()
    const [row] = await db.all(sql`
      UPDATE rsvps SET reminder_claimed_at = ${claim}
      WHERE id = ${guest.id} AND (reminder_claimed_at IS NULL OR reminder_claimed_at < ${stale})
        AND EXISTS (SELECT 1 ${pending} AND r.id = ${guest.id} AND s.token = ${guest.seriesToken}
          AND s.email = ${guest.email} AND r.cancel_token = ${guest.cancelToken})
      RETURNING id`)
    if (!row) return
    try {
      const message = await compose(event, guest)
      await payload.sendEmail({ to: guest.email, replyTo: 'team@purduehackers.com', ...message })
    } catch {
      // Leave this RSVP for the next tick. Never log addresses or credentials.
      console.error('Series reminder failed for RSVP', guest.id)
      return
    }
    await db.run(sql`UPDATE rsvps SET reminder_sent_at = ${new Date().toISOString()},
      reminder_claimed_at = NULL WHERE id = ${guest.id} AND reminder_claimed_at = ${claim}`)
    sent++
  }
  for (let i = 0; i < guests.length; i += 4) {
    await Promise.all(guests.slice(i, i + 4).map(deliver))
  }

  const [finished] = await db.all(sql`UPDATE events SET reminders_sent = 1
    WHERE id = ${event.id} AND published = 1 AND start = ${event.start}
      AND coalesce(reminders_sent, 0) = 0 AND NOT EXISTS (SELECT 1 ${pending})
    RETURNING id`)
  if (finished) {
    const { subject, text } = await compose(event)
    // The website role may trigger this fixed audit entry but has no general
    // permission to create or send messages in the Emails collection.
    await payload.create({
      collection: 'emails',
      data: { event: event.id, subject, body: text, sentAt: new Date().toISOString(), send: false },
      overrideAccess: true,
      context: { skipEmailSend: true },
    })
  }
  return { recipients: sent, complete: !!finished }
}
