# Purdue Hackers CMS

Payload 3 admin CMS, deployed on Vercel, backed by Turso (libSQL) and Vercel Blob.

## Stack

- Payload 3.83 + Next.js 16 (App Router)
- Turso (libSQL) via `@payloadcms/db-sqlite`
- Vercel Blob for media uploads
- Resend for outbound email (wrapped with Sentry error capture)
- Sentry for error + performance monitoring
- Plugins: MCP, Redirects, Search, SEO, Sentry

## Collections

- `Users` — admins with local-strategy auth + optional API keys
- `ServiceAccounts` — API-key-only accounts for bots/integrations
- `Media` — Vercel Blob-backed uploads
- `Events`, `Rsvps`, `Emails` — events + email blasts
- `EventSeries`, `SeriesSubscriptions` — recurring RSVP lists and guest enrollments
- `HackNightSessions` — hack night content
- `ShelterProjects`, `Ugrants` — public-facing project showcases

## Recurring RSVPs

Create an **Event Series** in the Events group. Select it under **Recurring RSVP series** on each date. Leave the field empty for a one-time event. Hack Night uses its own series automatically.

Guests who RSVP on the events site join that date and later published dates in the same series. The confirmation email links to the guest’s upcoming dates. Skipping a date leaves the subscription active. Stopping removes upcoming automatic RSVPs and preserves direct signups. Luma events and drafts receive no automatic RSVPs.

The `recurring_rsvps` migration assigns existing Hack Night events to the series. It leaves existing guests unenrolled. SQLite triggers create ordinary RSVP rows at signup and publication without sending a confirmation for each date. Preserve the triggers and custom indexes when rebuilding these tables in future migrations.

Run the integration suite against a disposable local database and in-memory mailbox with `NODE_ENV=production node --import tsx --test tests/recurring-rsvps.integration.mjs`.

## Local development

```sh
bun install
cp .env.example .env   # fill in secrets
bun run dev
```

For local dev against a file-backed SQLite, set `TURSO_DATABASE_URL=file:./dev.db` and leave `TURSO_AUTH_TOKEN` empty.

## Environment variables

See `.env.example`. Required for production:

| Variable                 | Purpose                                            |
| ------------------------ | -------------------------------------------------- |
| `PAYLOAD_SECRET`         | Payload JWT/session signing                        |
| `TURSO_DATABASE_URL`     | `libsql://…turso.io` connection URL                |
| `TURSO_AUTH_TOKEN`       | Turso DB auth token                                |
| `BLOB_READ_WRITE_TOKEN`  | Vercel Blob token (auto-set on Vercel)             |
| `CLOUDFLARE_API_TOKEN`   | Cloudflare token; needs Account:Email Sending:Edit |
| `CLOUDFLARE_ACCOUNT_ID`  | Cloudflare account the sending domain lives in     |
| `SENTRY_DSN`             | Server-side Sentry DSN                             |
| `NEXT_PUBLIC_SENTRY_DSN` | Client-side Sentry DSN                             |
| `SENTRY_AUTH_TOKEN`      | Source-map upload token (Vercel CI only)           |

## Database

### Provisioning Turso

```sh
turso db create purdue-hackers-cms
turso db show purdue-hackers-cms --url
turso db tokens create purdue-hackers-cms
```

Add `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` to Vercel env (`vercel env add`).

### Migrations

- Generate a new migration: `bun run migrate:create <name>`
- Apply migrations: `bun run migrate`
- The initial baseline lives at `src/migrations/20260421_050103_initial.ts`.

The `require_event_end_time` migration makes `events.end` required. If existing
events have no end time, it stops before changing the schema and lists their IDs.
Enter their actual end times before rerunning; never estimate or backfill a default duration.

The build runs migrations via the `ci` script: `payload migrate && bun run build`. Set Vercel's build command to `bun run ci`.

## Deploy

```sh
vercel link
vercel env pull .env
vercel deploy --prod
```

## Notes

- `strictNullChecks` is off to keep the ported hook code compiling. Treat nullable fields defensively in new code.
- MCP at `/api/mcp` exposes collection reads and writes. Admins issue keys under **MCP → API Keys**, linked to a service account. Enable only the required operations; the account's roles and revocation still apply.
