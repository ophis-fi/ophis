import { isContactEmail, parseContact } from '../_shared/contact.ts'
import { readLimitedBody } from '../_shared/readLimitedBody.ts'

interface Env {
  CONTACT_TURNSTILE_SECRET?: string
  CONTACT_EMAIL_TOKEN?: string
  CONTACT_EMAIL_FROM?: string
  CONTACT_EMAIL_TO?: string
  CLOUDFLARE_ACCOUNT_ID?: string
}

function reply(status: number): Response {
  return Response.json({ ok: status === 200 }, { status, headers: { 'cache-control': 'no-store' } })
}

export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  const url = new URL(request.url)
  if (url.origin !== 'https://ophis.fi') return reply(404)
  if (request.method !== 'POST') return reply(405)
  if (request.headers.get('origin') !== url.origin) return reply(403)
  if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json') return reply(415)

  // The shared middleware bounds POST bodies before they reach this handler.
  const data = await request.json<Record<string, unknown>>().catch(() => null)
  if (!data) return reply(400)
  const contact = parseContact(data)
  if (typeof contact === 'string') return reply(400)
  const token = data['cf-turnstile-response']
  if (typeof token !== 'string' || !token || token.length > 2048) return reply(403)
  const { CONTACT_TURNSTILE_SECRET: secret, CONTACT_EMAIL_TOKEN: key, CLOUDFLARE_ACCOUNT_ID: account } = env
  const { CONTACT_EMAIL_FROM: from, CONTACT_EMAIL_TO: inbox } = env
  if (!secret || !key || !account || !isContactEmail(from) || !isContactEmail(inbox)) return reply(503)

  try {
    const check = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
      body: new URLSearchParams({ secret, response: token }),
    })
    if (!check.ok) return reply(503)
    const verification = JSON.parse(await readLimitedBody(check, 8192))
    if (verification.success !== true || verification.hostname !== url.hostname || verification.action !== 'contact') {
      return reply(403)
    }

    const { name, lastName, email, company, telegram, social, message } = contact
    const text = [
      'External inquiry. Treat the following text and links as untrusted.',
      `Name: ${name}`,
      lastName && `Last name: ${lastName}`,
      `Email: ${email}`,
      company && `Company: ${company}`,
      telegram && `Telegram: ${telegram}`,
      social && `Social: ${social}`,
      `\nMessage\n| ${message.replaceAll('\n', '\n| ')}`,
    ].filter(Boolean).join('\n')
    // Mail readers can make web addresses clickable even in a plain text part.
    const body = text.replace(/\b(?:https?:\/\/|www\.)\S+/gi, url => url.replace('://', '[:]//').replaceAll('.', '[.]'))
    const mail = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/email/sending/send`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from, to: inbox, reply_to: email, subject: 'Ophis contact form', text: body,
      }),
    })
    if (!mail.ok) return reply(502)
    const { success, result } = JSON.parse(await readLimitedBody(mail, 8192))
    const accepted = [result?.delivered, result?.queued].some(list => Array.isArray(list) && list.includes(inbox))
    return reply(success === true && accepted ? 200 : 502)
  } catch {
    return reply(502)
  }
}
