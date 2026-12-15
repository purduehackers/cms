import { sqliteAdapter } from '@payloadcms/db-sqlite'
import { lexicalEditor } from '@payloadcms/richtext-lexical'
import { vercelBlobStorage } from '@payloadcms/storage-vercel-blob'
import * as Sentry from '@sentry/nextjs'
import path from 'path'
import { buildConfig, type EmailAdapter } from 'payload'
import sharp from 'sharp'
import { fileURLToPath } from 'url'
import { nodemailerAdapter } from '@payloadcms/email-nodemailer'

import { hasAnyRoles } from './collections/auth-utils'
import { Emails } from './collections/Emails'
import { EventSeries, SeriesSubscriptions } from './collections/EventSeries'
import { WeeklyAlerts } from './collections/WeeklyAlerts'
import { Events } from './collections/Events'
import { HackNightSessions } from './collections/HackNightSessions'
import { Media } from './collections/Media'
import { Microgrants } from './collections/Microgrants'
import { Rsvps } from './collections/Rsvps'
import { ServiceAccounts } from './collections/ServiceAccounts'
import { Shelter } from './collections/Shelter'
import { Users } from './collections/Users'
import { plugins } from './plugins'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

const allowedOrigins = [
  'https://cms.purduehackers.com',
  'https://events.purduehackers.com',
  'http://localhost:4321',
  process.env.VERCEL_PROJECT_PRODUCTION_URL &&
    `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`,
  process.env.VERCEL_URL && `https://${process.env.VERCEL_URL}`,
  process.env.VERCEL_BRANCH_URL && `https://${process.env.VERCEL_BRANCH_URL}`,
].filter((value): value is string => Boolean(value))

function wrapAdapterWithSentry(adapterPromise: Promise<EmailAdapter>): Promise<EmailAdapter> {
  return adapterPromise.then((adapter) => {
    return (...outerArgs) => {
      const instance = adapter(...outerArgs)
      return {
        ...instance,
        sendEmail: (...innerArgs) =>
          instance.sendEmail(...innerArgs).catch((error) => {
            Sentry.captureException(error)
            throw error
          }),
      }
    }
  })
}

export default buildConfig({
  serverURL: 'https://cms.purduehackers.com',
  admin: {
    user: Users.slug,
    importMap: {
      baseDir: path.resolve(dirname),
    },
  },
  collections: [
    Users,
    ServiceAccounts,
    Media,
    Events,
    WeeklyAlerts,
    EventSeries,
    SeriesSubscriptions,
    Emails,
    Rsvps,
    HackNightSessions,
    Shelter,
    Microgrants,
  ],
  editor: lexicalEditor(),
  secret: process.env.PAYLOAD_SECRET || '',
  sharp,
  typescript: {
    outputFile: path.resolve(dirname, 'payload-types.ts'),
  },
  db: sqliteAdapter({
    client: {
      url: process.env.TURSO_DATABASE_URL || '',
      authToken: process.env.TURSO_AUTH_TOKEN,
    },
    push: false,
  }),
  plugins: [
    ...plugins,
    vercelBlobStorage({
      collections: { media: true },
      token: process.env.BLOB_READ_WRITE_TOKEN || '',
      // Uploads go straight from the client to Blob storage. A request that
      // carries the file through this app instead is capped at Vercel's 4.5MB
      // function body limit, which silently rejected most phone photos the bot
      // tried to archive — a majority of some hack nights.
      clientUploads: {
        // Matched to this collection's create access: anyone who could not
        // create the media document has no business minting an upload token.
        access: ({ req }) => hasAnyRoles('editor', 'wack_hacker')({ req }) === true,
      },
    }),
  ],
  email: wrapAdapterWithSentry(
    nodemailerAdapter({
      defaultFromAddress: 'events@purduehackers.com',
      defaultFromName: 'Purdue Hackers',
      transportOptions: {
        host: 'smtp.mx.cloudflare.net',
        port: 465,
        secure: true,
        auth: {
          user: 'api_token',
          pass: process.env.CLOUDFLARE_API_TOKEN,
        },
      },
    }),
  ),
  cors: allowedOrigins,
  csrf: allowedOrigins,
})
