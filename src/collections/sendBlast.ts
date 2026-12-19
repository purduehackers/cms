import type { Payload } from 'payload'

export async function sendBlast(
  payload: Payload,
  recipients: string[],
  message: { subject: string; text: string; html: string },
) {
  // Reserve one of Resend's 50 recipient slots for the team copy.
  const team = 'team@purduehackers.com'
  for (let i = 0; i < recipients.length; i += 49) {
    await payload.sendEmail({
      ...message,
      to: team,
      replyTo: team,
      bcc: recipients.slice(i, i + 49),
    })
  }
}
