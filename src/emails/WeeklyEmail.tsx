import {
  Body,
  Button,
  Container,
  Head,
  Heading,
  Html,
  Img,
  Link,
  Preview,
  Section,
  Text,
} from '@react-email/components'
import { render } from '@react-email/render'
import type { PickedEvent } from '../weekly/match'
import { formatEventStart } from './format'
import { EVENTS_SITE_URL, getEventPageUrl } from '../collections/Events'

const site = EVENTS_SITE_URL + '/notifications'
const purple = '#6926CC'
const small = { fontSize: '14px', lineHeight: '22px', color: '#5a5364' }
const label = {
  fontFamily: 'monospace',
  fontSize: '13px',
  letterSpacing: '1px',
  textTransform: 'uppercase' as const,
  fontWeight: 700,
}
const link = { color: purple, textDecoration: 'underline' }
const eventUrl = (event: PickedEvent) =>
  getEventPageUrl({ eventType: event.eventType, slug: event.slug })

function Frame({
  title,
  preview,
  children,
}: {
  title: string
  preview: string
  children: React.ReactNode
}) {
  return (
    <Html lang="en">
      <Head />
      <Preview>{preview}</Preview>
      <Body
        style={{
          margin: 0,
          background: '#f0edf5',
          color: '#18141f',
          fontFamily: 'Arial, sans-serif',
        }}
      >
        <Container
          style={{
            maxWidth: '570px',
            margin: '24px auto',
            background: '#fff',
            border: '1px solid #17141d',
          }}
        >
          <Section style={{ background: '#18141f', padding: '20px 26px' }}>
            <Img
              alt="Purdue Hackers"
              src="https://email-assets.purduehackers.com/static/glider.svg"
              width="30"
              height="30"
            />
            <Text style={{ ...label, margin: '16px 0 0', color: '#fdfa4a' }}>
              Purdue Hackers / Events
            </Text>
            <Heading
              style={{
                fontSize: '28px',
                lineHeight: '33px',
                color: '#ffffff',
                margin: '7px 0 4px',
              }}
            >
              {title}
            </Heading>
          </Section>
          <Section style={{ padding: '8px 26px 24px' }}>{children}</Section>
        </Container>
      </Body>
    </Html>
  )
}

export async function settingsEmail(token: string) {
  const url = site + '#settings/' + token
  const subject = 'Your notification settings'
  const intro =
    'Choose which event emails to receive, including RSVP confirmations, reminders, organizer updates and weekly recommendations. Your RSVPs stay the same.'
  const note =
    'This link expires in 24 hours. If you didn’t request it, ignore this email. Your settings won’t change.'
  return {
    subject,
    text: [intro, url, note].join('\n\n'),
    html: await render(
      <Frame title={subject} preview="Use this private link to choose your Purdue Hackers emails.">
        <Text style={{ fontSize: '16px', lineHeight: '24px' }}>{intro}</Text>
        <Button
          href={url}
          style={{
            backgroundColor: purple,
            color: '#fff',
            fontWeight: 'bold',
            padding: '14px 18px',
          }}
        >
          Open notification settings
        </Button>
        <Text style={small}>{note}</Text>
      </Frame>,
    ),
  }
}

export async function weeklyEmail(events: PickedEvent[], token: string) {
  const stop = site + '#stop/' + token
  const unsubscribe = EVENTS_SITE_URL + '/api/weekly/unsubscribe?token=' + token
  const title = events.length === 1 ? 'One event this week' : events.length + ' events this week'
  const subject =
    events.length === 1
      ? 'This week at Purdue Hackers — ' + events[0].name
      : title + ' at Purdue Hackers'
  const note =
    'You asked for weekly alerts based on your interests or past RSVPs. Opening an event won’t sign you up.'
  const items = events.map((event) => ({
    name: event.name,
    url: eventUrl(event),
    reason: event.reason,
    when: [formatEventStart(new Date(event.start)), event.location].filter(Boolean).join(' · '),
  }))
  const text = [
    title,
    ...items.map((item) => [item.name + ' (' + item.reason + ')', item.when, item.url].join('\n')),
    note,
    'Notification settings: ' + site,
    'Unsubscribe from weekly alerts: ' + stop,
  ].join('\n\n')
  const html = await render(
    <Frame
      title={title}
      preview={items
        .map((item) => item.name)
        .join(' · ')
        .slice(0, 110)}
    >
      {items.map((item) => (
        <Section key={item.url} style={{ borderBottom: '1px solid #ded9e5', padding: '17px 0' }}>
          <Text style={{ ...label, color: purple, margin: '0 0 6px' }}>{item.reason}</Text>
          <Link
            href={item.url}
            style={{
              color: '#18141f',
              fontSize: '21px',
              fontWeight: 700,
              textDecoration: 'underline',
            }}
          >
            {item.name}
          </Link>
          <Text style={{ fontSize: '15px', margin: '6px 0 0' }}>{item.when}</Text>
        </Section>
      ))}
      <Text style={small}>{note}</Text>
      <Link href={site} style={link}>
        Notification settings
      </Link>
      {' · '}
      <Link href={stop} style={link}>
        Unsubscribe from weekly alerts
      </Link>
    </Frame>,
  )
  return {
    subject,
    text,
    html,
    headers: {
      'List-Unsubscribe': '<' + unsubscribe + '>',
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  }
}
