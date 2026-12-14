import type { MigrateUpArgs, MigrateDownArgs } from '@payloadcms/db-sqlite'

// Both signup and publication can be the last write. Run the same set-based insert
// inside that write so simultaneous requests cannot miss a date or double-book it.
// The insert deliberately skips Payload's single-RSVP confirmation email hook.
const addDates = (scope: 's.id = NEW.id' | 'e.id = NEW.id') => `
  INSERT INTO rsvps (event_id, email, name, cancel_token, auto_subscription_id)
  SELECT e.id, s.email, s.name, lower(hex(randomblob(24))), s.id
  FROM series_subscriptions s JOIN events e ON e.series_id = s.series_id
  WHERE ${scope} AND s.stopped_at IS NULL
    AND e.published = 1 AND coalesce(e.luma_url, '') = ''
    AND e.start > s.starts_at AND e.start > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    AND NOT EXISTS (
      SELECT 1 FROM rsvps r
      WHERE r.event_id = e.id AND lower(trim(r.email)) = s.email
        AND coalesce(r.series_removed, 0) = 0
    );`

// A guest's cancellation is permanent for that date. Only automatic withdrawals
// may be filled again on republication or after a new subscription.
const withdraw = `UPDATE rsvps SET cancelled = 1, series_removed = 1,
  cancelled_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
  updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE auto_subscription_id IS NOT NULL AND coalesce(cancelled, 0) = 0`

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.$client.migrate([
    `CREATE TABLE event_series (
      id integer PRIMARY KEY NOT NULL,
      name text NOT NULL,
      updated_at text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
      created_at text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
    )`,
    `CREATE UNIQUE INDEX event_series_name_idx ON event_series (name)`,
    `CREATE INDEX event_series_updated_at_idx ON event_series (updated_at)`,
    `CREATE INDEX event_series_created_at_idx ON event_series (created_at)`,
    `CREATE TABLE series_subscriptions (
      id integer PRIMARY KEY NOT NULL,
      series_id integer NOT NULL,
      email text NOT NULL,
      name text,
      starts_at text NOT NULL,
      joined_with_id integer,
      stopped_at text,
      token text NOT NULL,
      updated_at text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
      created_at text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
      FOREIGN KEY (series_id) REFERENCES event_series(id) ON DELETE RESTRICT,
      FOREIGN KEY (joined_with_id) REFERENCES rsvps(id) ON DELETE SET NULL
    )`,
    `CREATE INDEX series_subscriptions_series_idx ON series_subscriptions (series_id)`,
    `CREATE UNIQUE INDEX series_subscriptions_joined_with_idx ON series_subscriptions (joined_with_id)`,
    `CREATE UNIQUE INDEX series_subscriptions_token_idx ON series_subscriptions (token)`,
    `CREATE INDEX series_subscriptions_updated_at_idx ON series_subscriptions (updated_at)`,
    `CREATE INDEX series_subscriptions_created_at_idx ON series_subscriptions (created_at)`,
    `ALTER TABLE events ADD series_id integer REFERENCES event_series(id)`,
    `CREATE INDEX events_series_idx ON events (series_id)`,
    `ALTER TABLE rsvps ADD subscribe_to_id integer REFERENCES event_series(id)`,
    `ALTER TABLE rsvps ADD auto_subscription_id integer REFERENCES series_subscriptions(id)`,
    `ALTER TABLE rsvps ADD series_removed integer DEFAULT false`,
    `CREATE INDEX rsvps_subscribe_to_idx ON rsvps (subscribe_to_id)`,
    `CREATE INDEX rsvps_auto_subscription_idx ON rsvps (auto_subscription_id)`,
    `ALTER TABLE payload_locked_documents_rels ADD event_series_id integer REFERENCES event_series(id)`,
    `ALTER TABLE payload_locked_documents_rels ADD series_subscriptions_id integer REFERENCES series_subscriptions(id)`,
    `CREATE INDEX payload_locked_documents_rels_event_series_id_idx ON payload_locked_documents_rels (event_series_id)`,
    `CREATE INDEX payload_locked_documents_rels_series_subscriptions_id_idx ON payload_locked_documents_rels (series_subscriptions_id)`,

    `INSERT INTO event_series (id, name) VALUES (1, 'Hack Night')`,
    `UPDATE events SET series_id = 1 WHERE event_type = 'hack-night'`,
    `CREATE UNIQUE INDEX active_series_email ON series_subscriptions (series_id, email)
      WHERE stopped_at IS NULL`,
    `CREATE INDEX rsvp_event_email ON rsvps (event_id, lower(trim(email)))`,

    // Existing data can contain mixed-case duplicates. Guard new inserts without
    // deleting any historical registrations to satisfy a new unique index.
    `CREATE TRIGGER guard_active_rsvp BEFORE INSERT ON rsvps
      WHEN coalesce(NEW.cancelled, 0) = 0 AND EXISTS (
        SELECT 1 FROM rsvps WHERE event_id = NEW.event_id
        AND lower(trim(email)) = lower(trim(NEW.email)) AND coalesce(cancelled, 0) = 0
      ) BEGIN SELECT RAISE(ABORT, 'Duplicate active RSVP'); END`,
    `CREATE TRIGGER subscribe_on_rsvp AFTER INSERT ON rsvps
      WHEN NEW.subscribe_to_id IS NOT NULL AND NEW.cancelled = 0 BEGIN
        SELECT CASE WHEN NOT EXISTS (
          SELECT 1 FROM events WHERE id = NEW.event_id AND series_id = NEW.subscribe_to_id
            AND published = 1 AND coalesce(luma_url, '') = ''
            AND start > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        ) THEN RAISE(ABORT, 'Event is not available for recurring RSVPs') END;
        INSERT INTO series_subscriptions (series_id, email, name, starts_at, joined_with_id, token)
        VALUES (NEW.subscribe_to_id, lower(trim(NEW.email)), NEW.name,
          (SELECT start FROM events WHERE id = NEW.event_id), NEW.id, lower(hex(randomblob(24))))
        ON CONFLICT (series_id, email) WHERE stopped_at IS NULL DO UPDATE SET
          starts_at = excluded.starts_at, updated_at = excluded.updated_at
          WHERE excluded.starts_at < series_subscriptions.starts_at;
      END`,
    `CREATE TRIGGER add_series_dates AFTER INSERT ON series_subscriptions
      BEGIN ${addDates('s.id = NEW.id')} END`,
    `CREATE TRIGGER extend_series_dates AFTER UPDATE OF starts_at ON series_subscriptions
      BEGIN ${addDates('s.id = NEW.id')} END`,
    `CREATE TRIGGER add_series_guests AFTER INSERT ON events
      WHEN NEW.series_id IS NOT NULL AND NEW.published = 1
      BEGIN ${addDates('e.id = NEW.id')} END`,
    `CREATE TRIGGER sync_series_guests AFTER UPDATE OF series_id, start, published, luma_url ON events
      WHEN NEW.series_id IS NOT OLD.series_id OR NEW.start IS NOT OLD.start OR
        NEW.published IS NOT OLD.published OR NEW.luma_url IS NOT OLD.luma_url
      BEGIN
        ${withdraw} AND event_id = NEW.id
          AND NEW.start > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
          AND (NEW.series_id IS NOT OLD.series_id OR NEW.published = 0
            OR coalesce(NEW.luma_url, '') != '' OR auto_subscription_id IN (
              SELECT id FROM series_subscriptions WHERE starts_at >= NEW.start
            ));
        ${addDates('e.id = NEW.id')}
      END`,
    `CREATE TRIGGER stop_series AFTER UPDATE OF stopped_at ON series_subscriptions
      WHEN NEW.stopped_at IS NOT NULL AND OLD.stopped_at IS NULL BEGIN
        ${withdraw} AND auto_subscription_id = NEW.id AND event_id IN (
          SELECT id FROM events WHERE start > NEW.stopped_at
        );
      END`,
  ])
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.$client.migrate([
    `UPDATE series_subscriptions SET stopped_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE stopped_at IS NULL`,
    'DROP TRIGGER stop_series',
    'DROP TRIGGER sync_series_guests',
    'DROP TRIGGER add_series_guests',
    'DROP TRIGGER extend_series_dates',
    'DROP TRIGGER add_series_dates',
    'DROP TRIGGER subscribe_on_rsvp',
    'DROP TRIGGER guard_active_rsvp',
    'DROP INDEX rsvp_event_email',
    'DROP INDEX payload_locked_documents_rels_series_subscriptions_id_idx',
    'DROP INDEX payload_locked_documents_rels_event_series_id_idx',
    'ALTER TABLE payload_locked_documents_rels DROP COLUMN series_subscriptions_id',
    'ALTER TABLE payload_locked_documents_rels DROP COLUMN event_series_id',
    'DROP INDEX rsvps_auto_subscription_idx',
    'DROP INDEX rsvps_subscribe_to_idx',
    'ALTER TABLE rsvps DROP COLUMN series_removed',
    'ALTER TABLE rsvps DROP COLUMN auto_subscription_id',
    'ALTER TABLE rsvps DROP COLUMN subscribe_to_id',
    'DROP INDEX events_series_idx',
    'ALTER TABLE events DROP COLUMN series_id',
    'DROP TABLE series_subscriptions',
    'DROP TABLE event_series',
  ])
}
