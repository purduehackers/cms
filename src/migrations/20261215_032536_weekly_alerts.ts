import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-sqlite'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.run(sql`CREATE TABLE \`events_texts\` (
    \`id\` integer PRIMARY KEY NOT NULL,
    \`order\` integer NOT NULL,
    \`parent_id\` integer NOT NULL,
    \`path\` text NOT NULL,
    \`text\` text,
    FOREIGN KEY (\`parent_id\`) REFERENCES \`events\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`events_texts_order_parent\` ON \`events_texts\` (\`order\`,\`parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`weekly_alerts\` (
    \`id\` integer PRIMARY KEY NOT NULL,
    \`email\` text NOT NULL,
    \`use_history\` integer DEFAULT true,
    \`workshops\` integer DEFAULT false,
    \`shows\` integer DEFAULT false,
    \`requested_at\` text NOT NULL,
    \`confirmed_at\` text,
    \`stopped_at\` text,
    \`last_sent_at\` text,
    \`sent_week\` text,
    \`claimed_at\` text,
    \`request_hash\` text,
    \`stop_token\` text,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
  );
  `)
  await db.run(
    sql`CREATE UNIQUE INDEX \`weekly_alerts_email_idx\` ON \`weekly_alerts\` (\`email\`);`,
  )
  await db.run(
    sql`CREATE UNIQUE INDEX \`weekly_alerts_request_hash_idx\` ON \`weekly_alerts\` (\`request_hash\`);`,
  )
  await db.run(
    sql`CREATE UNIQUE INDEX \`weekly_alerts_stop_token_idx\` ON \`weekly_alerts\` (\`stop_token\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`weekly_alerts_updated_at_idx\` ON \`weekly_alerts\` (\`updated_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`weekly_alerts_created_at_idx\` ON \`weekly_alerts\` (\`created_at\`);`,
  )
  await db.run(
    sql`ALTER TABLE \`payload_locked_documents_rels\` ADD \`weekly_alerts_id\` integer REFERENCES weekly_alerts(id);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_locked_documents_rels_weekly_alerts_id_idx\` ON \`payload_locked_documents_rels\` (\`weekly_alerts_id\`);`,
  )
  await db.run(sql`CREATE INDEX weekly_rsvp_email ON rsvps(lower(trim(email)),event_id);`)
  await db.run(sql`CREATE INDEX event_topics ON events_texts(parent_id,path);`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.run(sql`DROP INDEX weekly_rsvp_email;`)
  await db.run(sql`DROP INDEX payload_locked_documents_rels_weekly_alerts_id_idx;`)
  await db.run(sql`ALTER TABLE payload_locked_documents_rels DROP COLUMN weekly_alerts_id;`)
  await db.run(sql`DROP TABLE weekly_alerts;`)
  await db.run(sql`DROP TABLE events_texts;`)
}
