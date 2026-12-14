import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-sqlite'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.run(sql`ALTER TABLE \`rsvps\` ADD \`reminder_claimed_at\` text;`)
  await db.run(sql`ALTER TABLE \`rsvps\` ADD \`reminder_sent_at\` text;`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.run(sql`ALTER TABLE \`rsvps\` DROP COLUMN \`reminder_claimed_at\`;`)
  await db.run(sql`ALTER TABLE \`rsvps\` DROP COLUMN \`reminder_sent_at\`;`)
}
