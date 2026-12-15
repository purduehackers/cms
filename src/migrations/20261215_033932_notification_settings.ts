import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-sqlite'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.run(sql`ALTER TABLE \`weekly_alerts\` ADD \`settings_saved_at\` text;`)
  await db.run(sql`ALTER TABLE \`weekly_alerts\` ADD \`confirmations\` integer DEFAULT true;`)
  await db.run(sql`ALTER TABLE \`weekly_alerts\` ADD \`reminders\` integer DEFAULT true;`)
  await db.run(sql`ALTER TABLE \`weekly_alerts\` ADD \`updates\` integer DEFAULT true;`)
  await db.run(sql`ALTER TABLE \`weekly_alerts\` ADD \`muted_series\` text;`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.run(sql`ALTER TABLE \`weekly_alerts\` DROP COLUMN \`settings_saved_at\`;`)
  await db.run(sql`ALTER TABLE \`weekly_alerts\` DROP COLUMN \`confirmations\`;`)
  await db.run(sql`ALTER TABLE \`weekly_alerts\` DROP COLUMN \`reminders\`;`)
  await db.run(sql`ALTER TABLE \`weekly_alerts\` DROP COLUMN \`updates\`;`)
  await db.run(sql`ALTER TABLE \`weekly_alerts\` DROP COLUMN \`muted_series\`;`)
}
