import type { CollectionConfig } from 'payload'
import { hasAnyRoles, isEditor, nobody } from './auth-utils'

// The migration reserves this ID. Renaming the series does not break assignment.
export const HACK_NIGHT_SERIES = 1

export const EventSeries: CollectionConfig = {
  slug: 'event-series',
  typescript: { interface: 'EventSeries' },
  labels: { singular: 'Event Series', plural: 'Event Series' },
  admin: {
    useAsTitle: 'name',
    group: 'Events',
    description: 'Choose the same series on each event that shares a recurring RSVP list.',
  },
  access: {
    read: hasAnyRoles('viewer', 'events_website', 'hack_night_dashboard'),
    create: isEditor,
    update: isEditor,
    delete: nobody,
  },
  fields: [{ name: 'name', type: 'text', required: true, unique: true, maxLength: 100 }],
}

export const SeriesSubscriptions: CollectionConfig = {
  slug: 'series-subscriptions',
  admin: {
    useAsTitle: 'email',
    group: 'Events',
    defaultColumns: ['email', 'series', 'startsAt', 'stoppedAt'],
  },
  access: { read: isEditor, create: nobody, update: nobody, delete: nobody },
  fields: [
    { name: 'series', type: 'relationship', relationTo: 'event-series', required: true },
    { name: 'email', type: 'email', required: true },
    { name: 'name', type: 'text' },
    { name: 'startsAt', type: 'date', required: true },
    { name: 'joinedWith', type: 'relationship', relationTo: 'rsvps', unique: true },
    { name: 'stoppedAt', type: 'date' },
    {
      name: 'token',
      type: 'text',
      required: true,
      unique: true,
      admin: { hidden: true },
      access: { read: nobody },
    },
  ],
}
