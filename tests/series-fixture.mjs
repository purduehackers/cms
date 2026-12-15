import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { sqliteAdapter } from '@payloadcms/db-sqlite'
import { lexicalEditor } from '@payloadcms/richtext-lexical'
import { buildConfig, getPayload, handleEndpoints } from 'payload'
import { Emails } from '../src/collections/Emails.ts'
import { WeeklyAlerts } from '../src/collections/WeeklyAlerts.ts'
import { Events } from '../src/collections/Events.ts'
import { EventSeries, SeriesSubscriptions } from '../src/collections/EventSeries.ts'
import { Rsvps } from '../src/collections/Rsvps.ts'
import { ServiceAccounts } from '../src/collections/ServiceAccounts.ts'
import { migrations } from '../src/migrations/index.ts'

// No production configuration, network requests, SMTP or shared database.
export async function fixture() {
  const dir = await mkdtemp(path.join(tmpdir(), 'event-series-'))
  const emails = []
  const config = buildConfig({
    secret: crypto.randomUUID(),
    logger: { options: { level: 'silent' } },
    db: sqliteAdapter({ client: { url: 'file:' + path.join(dir, 'test.db') }, push: false }),
    editor: lexicalEditor(),
    collections: [
      Events,
      WeeklyAlerts,
      Emails,
      EventSeries,
      SeriesSubscriptions,
      Rsvps,
      ServiceAccounts,
      { slug: 'media', upload: { disableLocalStorage: true }, fields: [] },
    ],
    email: () => ({
      name: 'test',
      defaultFromName: 'Test',
      defaultFromAddress: 'test@example.org',
      sendEmail: async (email) => emails.push(email),
    }),
    typescript: { autoGenerate: false },
  })
  const payload = await getPayload({ config })
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => new Response(null, { status: 404 })
  await payload.db.migrate({ migrations })
  const apiKey = crypto.randomUUID()
  await payload.create({
    collection: 'service-accounts',
    data: { name: 'Events site', roles: ['events_website'], enableAPIKey: true, apiKey },
  })
  const event = (n, overrides = {}) =>
    payload.create({
      collection: 'events',
      depth: 0,
      data: {
        name: 'Hack Night 9.' + n,
        slug: '9.' + n,
        eventType: 'hack-night',
        published: true,
        start: new Date(Date.now() + n * 86400000).toISOString(),
        end: new Date(Date.now() + n * 86400000 + 3600000).toISOString(),
        location_name: 'HIVE',
        description: {
          root: {
            type: 'root',
            children: [
              {
                type: 'paragraph',
                version: 1,
                children: [
                  { type: 'text', text: 'Bring a project. We’ll bring the snacks.', version: 1 },
                ],
              },
            ],
            version: 1,
            format: '',
            indent: 0,
            direction: null,
          },
        },
        ...overrides,
      },
    })
  const serve = (request) => handleEndpoints({ config, request })
  const post = async (path, body) => {
    const response = await serve(
      new Request('http://localhost/api/rsvps' + path, {
        method: 'POST',
        headers: {
          Authorization: 'service-accounts API-Key ' + apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      }),
    )
    return { status: response.status, data: await response.json() }
  }
  const close = async () => {
    globalThis.fetch = originalFetch
    await payload.destroy()
    await rm(dir, { recursive: true, force: true })
  }
  return { payload, apiKey, event, emails, post, serve, close }
}
