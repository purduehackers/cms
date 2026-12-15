import { sql } from '@payloadcms/db-sqlite'
import { APIError, type CollectionConfig } from 'payload'
import { hasAnyRoles, isEditor, nobody } from './auth-utils'
import { renderEmailTemplate } from '@/emails/EmailTemplate'
import { formatEventStart } from '@/emails/format'
import { EVENTS_SITE_URL, getEventPageUrl } from './Events'
import { manageSeries } from './manageSeries'
import type { Event } from '@/payload-types'

// Returns html for email given event info
async function getEmailData(
  rsvpName: string | null,
  cancelToken: string | null,
  eventDoc: Event,
  series?: { name: string; token: string },
) {
  if (!eventDoc) {
    return
  }

  // Build event-specific info
  const startText = formatEventStart(eventDoc.start ? new Date(eventDoc.start) : null)

  const subject = `Excited to see you at ${eventDoc.name}!`
  const heading = `Excited to see you at ${eventDoc.name}!!`
  const cancelUrl = cancelToken
    ? `${EVENTS_SITE_URL}/rsvp/cancel?token=${encodeURIComponent(cancelToken)}`
    : null
  const seriesUrl = series ? `${EVENTS_SITE_URL}/rsvp/series#${series.token}` : null
  const location = eventDoc.location_name ? ` at ${eventDoc.location_name}` : ''
  const intro = [
    `${rsvpName ? `Hey ${rsvpName}` : 'Hello friend'}! You're registered to attend ${eventDoc.name} on ${startText}${location}.`,
    series
      ? `You're also signed up for future dates in the ${series.name} series. You can skip a date or stop automatic RSVPs anytime.`
      : null,
  ]
    .filter(Boolean)
    .join('\n\n')

  const text = [
    intro,
    `Notification settings: ${EVENTS_SITE_URL}/notifications`,
    cancelUrl && `Cancel this date: ${cancelUrl}`,
    seriesUrl && `Manage recurring RSVPs: ${seriesUrl}`,
  ]
    .filter(Boolean)
    .join('\n\n')

  // Generate html from React Email
  const html = await renderEmailTemplate({
    heading,
    previewText: intro,
    body: intro,
    cancelUrl,
    seriesUrl,
    locationName: eventDoc.location_name,
    locationUrl: eventDoc.location_url,
    ctaUrl: getEventPageUrl(eventDoc),
  })

  return { subject, text, html }
}

// Fetch the event's .ics from the events site so calendar apps can add it
// straight from the confirmation email. Best-effort: emails still send
// without the attachment (e.g. unpublished events 404 on the feed).
async function getIcsAttachment(eventDoc: Event) {
  if (!eventDoc?.slug) return null
  try {
    const res = await fetch(
      `${EVENTS_SITE_URL}/api/events.ics?slug=${encodeURIComponent(eventDoc.slug)}`,
    )
    if (!res.ok) return null
    const ics = await res.text()
    return {
      filename: `${eventDoc.slug}.ics`,
      content: Buffer.from(ics, 'utf-8'),
      contentType: 'text/calendar; charset=utf-8; method=PUBLISH',
    }
  } catch {
    return null
  }
}

export const Rsvps: CollectionConfig = {
  slug: 'rsvps',
  admin: {
    useAsTitle: 'email',
    group: 'Events',
  },
  access: {
    read: hasAnyRoles('viewer', 'events_website'),
    readVersions: hasAnyRoles('viewer', 'events_website'),
    create: hasAnyRoles('editor', 'events_website'),
    update: hasAnyRoles('editor', 'events_website'),
    delete: isEditor,
  },
  fields: [
    {
      name: 'email',
      type: 'email',
      required: true,
    },
    {
      name: 'name',
      type: 'text',
    },
    {
      name: 'event',
      type: 'relationship',
      relationTo: 'events',
      required: true,
    },
    {
      name: 'subscribeTo',
      type: 'relationship',
      relationTo: 'event-series',
      access: { create: hasAnyRoles('events_website'), update: nobody },
      admin: { readOnly: true, description: 'Series selected at signup on the events site.' },
    },
    {
      name: 'autoSubscription',
      type: 'relationship',
      relationTo: 'series-subscriptions',
      access: { create: nobody, update: nobody, read: isEditor },
      admin: { readOnly: true, description: 'Set only for automatically added dates.' },
    },
    {
      name: 'seriesRemoved',
      type: 'checkbox',
      defaultValue: false,
      access: { create: nobody, update: nobody },
      admin: { hidden: true },
    },
    ...['reminderClaimedAt', 'reminderSentAt'].map((name) => ({
      name,
      type: 'date' as const,
      access: { create: nobody, update: nobody, read: isEditor },
      admin: { hidden: true },
    })),
    {
      name: 'unsubscribed',
      type: 'checkbox',
      defaultValue: false,
      admin: {
        description: 'Designates whether owner of this email has unsubscribed from further notifs.',
      },
    },
    {
      // The only credential behind the no-account cancel link. Readable only
      // by editors and the events-site service account (which puts it in
      // confirmation/reminder emails) — never by viewer-level reads.
      name: 'cancelToken',
      type: 'text',
      unique: true,
      index: true,
      defaultValue: () => crypto.randomUUID(),
      access: {
        read: hasAnyRoles('editor', 'events_website'),
        update: () => false,
      },
      admin: {
        hidden: true,
      },
    },
    {
      name: 'cancelled',
      type: 'checkbox',
      defaultValue: false,
      admin: {
        description: 'Guest cancelled via their emailed cancel link.',
      },
    },
    {
      name: 'cancelledAt',
      type: 'date',
      admin: {
        hidden: true,
      },
    },
  ],
  endpoints: [
    { path: '/series', method: 'post', handler: manageSeries },
    {
      // Cancels the RSVP holding this token. Idempotent and non-enumerating:
      // every well-formed request gets the same { ok: true } back.
      path: '/cancel',
      method: 'post',
      handler: async (req) => {
        const body = ((await req.json?.()) ?? {}) as { token?: string }
        const token = body.token
        if (typeof token !== 'string' || !token || token.length > 100) {
          return Response.json({ ok: true })
        }

        const found = await req.payload.find({
          collection: 'rsvps',
          where: { cancelToken: { equals: token } },
          limit: 1,
          depth: 0,
          overrideAccess: true,
        })

        const doc = found.docs[0]
        if (doc && !doc.cancelled) {
          await req.payload.update({
            collection: 'rsvps',
            id: doc.id,
            data: { cancelled: true, cancelledAt: new Date().toISOString() },
            overrideAccess: true,
          })
        }

        return Response.json({ ok: true })
      },
    },
  ],
  hooks: {
    beforeValidate: [
      async ({ data, req, operation }) => {
        // One active RSVP per (event, email); a cancelled one may re-RSVP
        if (operation !== 'create' || !data?.email || !data?.event) return data
        const eventId = typeof data.event === 'object' ? data.event.id : data.event
        const eventDoc = await req.payload.findByID({
          collection: 'events',
          id: eventId,
          depth: 0,
          overrideAccess: true,
          req,
        })
        if (eventDoc.luma_url) {
          throw new APIError('Registration for this event is handled through Luma.', 400)
        }

        if (hasAnyRoles('events_website')({ req }) === true || data.subscribeTo) {
          if (!eventDoc.published || Date.parse(eventDoc.start) <= Date.now()) {
            throw new APIError('Registration is closed for this event.', 400)
          }
          if ((data.subscribeTo ?? null) !== (eventDoc.series ?? null)) {
            throw new APIError('The event series has changed. Reload the page to RSVP.', 409)
          }
        }

        if (typeof data.email !== 'string') return data
        data.email = data.email.trim().toLowerCase()
        const [existing] = await req.payload.db.drizzle.all(sql`
          SELECT id FROM rsvps WHERE event_id = ${eventId}
            AND lower(trim(email)) = ${data.email} AND coalesce(cancelled, 0) = 0 LIMIT 1`)
        if (existing) {
          throw new APIError("You're already on the list for this event.", 400)
        }
        return data
      },
    ],
    afterChange: [
      async ({ doc, operation, req: { payload } }) => {
        if (operation === 'create') {
          // Include management in the guest's email, but never hand an existing
          // subscription credential to a browser based on an email address.
          const [series] = doc.subscribeTo
            ? await payload.db.drizzle.all<{ name: string; token: string; owner: number }>(sql`
                SELECT es.name, s.token, s.joined_with_id AS owner
                FROM series_subscriptions s JOIN event_series es ON es.id = s.series_id
                WHERE s.series_id = ${typeof doc.subscribeTo === 'object' ? doc.subscribeTo.id : doc.subscribeTo}
                  AND s.email = ${doc.email} AND s.stopped_at IS NULL`)
            : []
          const created = series?.owner === doc.id ? { ...doc, seriesToken: series.token } : doc
          try {
            const [muted] = await payload.db.drizzle.all(sql`
              SELECT 1 FROM weekly_alerts WHERE email=lower(trim(${doc.email})) AND confirmations=0`)
            if (muted || doc.unsubscribed) return created
            // Send confirmation email after new rsvp is created
            const eventId = typeof doc.event === 'object' ? doc.event.id : doc.event
            const eventDoc = await payload.findByID({
              collection: 'events',
              id: eventId,
              depth: 0,
            })

            // Field read access on cancelToken covers everyone allowed to
            // create, so the token is present on the hook doc
            const [emailInfo, icsAttachment] = await Promise.all([
              getEmailData(doc.name, doc.cancelToken ?? null, eventDoc, series),
              getIcsAttachment(eventDoc),
            ])
            if (!emailInfo) {
              console.error('Email data generation failed for RSVP', doc.id)
              return
            }

            await payload.sendEmail({
              to: doc.email,
              replyTo: 'team@purduehackers.com',
              subject: emailInfo.subject,
              text: emailInfo.text,
              html: emailInfo.html,
              ...(icsAttachment ? { attachments: [icsAttachment] } : {}),
            })
          } catch (err) {
            console.error('RSVP email send hook failed:', err)
          }
          return created
        }
      },
    ],
  },
}
