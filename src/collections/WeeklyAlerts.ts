import type { CollectionConfig } from 'payload'
import { preferences } from '../weekly/preferences'
import { deliver } from '../weekly/deliver'
import { isEditor, nobody } from './auth-utils'

export const WeeklyAlerts: CollectionConfig = {
  slug: 'weekly-alerts',
  labels: { singular: 'Notification setting', plural: 'Notification settings' },
  admin: {
    group: 'Events',
    useAsTitle: 'email',
    defaultColumns: ['email', 'confirmedAt', 'stoppedAt', 'lastSentAt'],
    description:
      'Email preferences only. Weekly matches require explicit opt-in. Changing email settings never changes attendance.',
  },
  access: { read: isEditor, create: nobody, update: nobody, delete: nobody },
  endpoints: [
    { path: '/preferences', method: 'post', handler: preferences },
    { path: '/deliver', method: 'post', handler: deliver },
  ],
  fields: [
    { name: 'email', type: 'email', unique: true, required: true },
    { name: 'settingsSavedAt', type: 'date' },
    { name: 'confirmations', label: 'RSVP confirmations', type: 'checkbox', defaultValue: true },
    { name: 'reminders', label: 'Event reminders', type: 'checkbox', defaultValue: true },
    { name: 'updates', label: 'Organizer updates', type: 'checkbox', defaultValue: true },
    { name: 'mutedSeries', type: 'json', admin: { hidden: true } },
    { name: 'useHistory', label: 'Match past RSVPs', type: 'checkbox', defaultValue: true },
    { name: 'workshops', type: 'checkbox', defaultValue: false },
    { name: 'shows', type: 'checkbox', defaultValue: false },
    { name: 'requestedAt', type: 'date', required: true },
    { name: 'confirmedAt', type: 'date' },
    { name: 'stoppedAt', type: 'date' },
    { name: 'lastSentAt', type: 'date' },
    { name: 'sentWeek', type: 'text', admin: { hidden: true } },
    { name: 'claimedAt', type: 'date', admin: { hidden: true } },
    {
      name: 'requestHash',
      type: 'text',
      unique: true,
      access: { read: nobody },
      admin: { hidden: true },
    },
    {
      name: 'stopToken',
      type: 'text',
      unique: true,
      access: { read: nobody },
      admin: { hidden: true },
    },
  ],
}
