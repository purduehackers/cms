import * as migration_20260421_051827_initial from './20260421_051827_initial';
import * as migration_20260602_072414 from './20260602_072414';
import * as migration_20260828_204401_events_site_integration from './20260828_204401_events_site_integration';
import * as migration_20260830_052607_drop_media_sizes from './20260830_052607_drop_media_sizes';
import * as migration_20260915_133217_require_event_end_time from './20260915_133217_require_event_end_time';
import * as migration_20260922_165051 from './20260922_165051';
import * as migration_20261029_194954_enable_cms_mcp from './20261029_194954_enable_cms_mcp';
import * as migration_20261214_173127_recurring_rsvps from './20261214_173127_recurring_rsvps';
import * as migration_20261214_231304_series_reminders from './20261214_231304_series_reminders';
import * as migration_20261215_032536_weekly_alerts from './20261215_032536_weekly_alerts';
import * as migration_20261215_033932_notification_settings from './20261215_033932_notification_settings';

export const migrations = [
  {
    up: migration_20260421_051827_initial.up,
    down: migration_20260421_051827_initial.down,
    name: '20260421_051827_initial',
  },
  {
    up: migration_20260602_072414.up,
    down: migration_20260602_072414.down,
    name: '20260602_072414',
  },
  {
    up: migration_20260828_204401_events_site_integration.up,
    down: migration_20260828_204401_events_site_integration.down,
    name: '20260828_204401_events_site_integration',
  },
  {
    up: migration_20260830_052607_drop_media_sizes.up,
    down: migration_20260830_052607_drop_media_sizes.down,
    name: '20260830_052607_drop_media_sizes',
  },
  {
    up: migration_20260915_133217_require_event_end_time.up,
    down: migration_20260915_133217_require_event_end_time.down,
    name: '20260915_133217_require_event_end_time',
  },
  {
    up: migration_20260922_165051.up,
    down: migration_20260922_165051.down,
    name: '20260922_165051',
  },
  {
    up: migration_20261029_194954_enable_cms_mcp.up,
    down: migration_20261029_194954_enable_cms_mcp.down,
    name: '20261029_194954_enable_cms_mcp',
  },
  {
    up: migration_20261214_173127_recurring_rsvps.up,
    down: migration_20261214_173127_recurring_rsvps.down,
    name: '20261214_173127_recurring_rsvps',
  },
  {
    up: migration_20261214_231304_series_reminders.up,
    down: migration_20261214_231304_series_reminders.down,
    name: '20261214_231304_series_reminders',
  },
  {
    up: migration_20261215_032536_weekly_alerts.up,
    down: migration_20261215_032536_weekly_alerts.down,
    name: '20261215_032536_weekly_alerts',
  },
  {
    up: migration_20261215_033932_notification_settings.up,
    down: migration_20261215_033932_notification_settings.down,
    name: '20261215_033932_notification_settings'
  },
];
