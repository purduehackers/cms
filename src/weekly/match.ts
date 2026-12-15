export type Interests = { useHistory: boolean; workshops: boolean; shows: boolean }
export type Subject = { eventType: string; tags: string[] }
export type Upcoming = Subject & {
  id: number
  name: string
  slug: string
  start: string
  location: string | null
}
export type PickedEvent = Upcoming & { reason: string }

const norm = (name: string) =>
  name
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, ' ')
const category = (name: string) => {
  const key = norm(name)
  if (key === 'workshops') return 'workshop'
  if (key === 'shows') return 'show'
  return key
}

export function matchEvents(
  preferences: Interests,
  history: Subject[],
  upcoming: Upcoming[],
  excluded: Set<number>,
): PickedEvent[] {
  const types = new Set<string>()
  const tags = new Set<string>()
  if (preferences.workshops) types.add('workshop')
  if (preferences.shows) types.add('show')
  if (preferences.useHistory) {
    for (const past of history) {
      types.add(category(past.eventType))
      for (const tag of past.tags) tags.add(norm(tag))
    }
  }
  const result: PickedEvent[] = []
  for (const event of upcoming) {
    if (excluded.has(event.id)) continue
    const type = category(event.eventType)
    const shared = event.tags.find((tag) => norm(tag) && tags.has(norm(tag)))
    // Legacy 'Special' records span everything from recruiting to Hack Lite.
    // Only a shared topic makes two such events related.
    if (shared) {
      result.push({ ...event, reason: shared.trim() })
    } else if (type && !['special', 'event', 'other'].includes(type) && types.has(type)) {
      result.push({ ...event, reason: type })
    }
  }
  return result.sort((a, b) => a.start.localeCompare(b.start))
}

// The cron runs in UTC. Keep a stable local Monday boundary even in DST weeks.
const localHour = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Indiana/Indianapolis',
  hour: 'numeric',
  hourCycle: 'h23',
})
export function alertWindow(now: Date) {
  const hour = Number(localHour.format(now))
  if (now.getUTCDay() !== 1 || hour < 10 || hour >= 14) return null
  const next = new Date(now)
  next.setUTCDate(next.getUTCDate() + 7)
  next.setUTCHours(15, 0, 0, 0)
  next.setUTCHours(15 + 10 - Number(localHour.format(next)))
  return { week: now.toISOString().slice(0, 10), through: next.toISOString() }
}
