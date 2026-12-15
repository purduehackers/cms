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
    }>(sql`
      SELECT confirmed_at IS NOT NULL AND stopped_at IS NULL AS active, use_history, workshops, shows
      FROM weekly_alerts WHERE ${verified}`)
    if (!row) return invalid()
    return response({
      active: !!row.active,
      useHistory: !!row.use_history,
      workshops: !!row.workshops,
      shows: !!row.shows,
    })
  }
  if (action !== 'save') return invalid()
  const { useHistory, workshops, shows } = body
  if (
    ![useHistory, workshops, shows].every((v) => typeof v === 'boolean') ||
    !(useHistory || workshops || shows)
  ) {
    return response({ error: 'Choose an interest' }, 400)
  }
  const result = await db.all(sql`UPDATE weekly_alerts
    SET use_history=${Number(useHistory)}, workshops=${Number(workshops)}, shows=${Number(shows)},
      confirmed_at=CASE WHEN stopped_at IS NULL AND confirmed_at IS NOT NULL THEN confirmed_at ELSE ${stamp} END,
      stopped_at=NULL, updated_at=${stamp}, request_hash=NULL,
      stop_token=coalesce(stop_token,lower(hex(randomblob(32))))
    WHERE ${verified} RETURNING id`)
  return result.length ? response({ ok: true }) : invalid()
}
