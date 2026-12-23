function singleLine(value: unknown, limit = 120): value is string {
  return typeof value === 'string' && value.length <= limit && !/[\r\n\u2028\u2029]/.test(value)
}

export function isContactEmail(value: unknown): value is string {
  return singleLine(value, 254) && !value.includes('..') && !value.includes('.@') &&
    /^[\w+-][\w.+'-]{0,63}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(value)
}

// Screen obvious attempts only. All accepted text is still untrusted, including for inbox assistants.
function unsafeText(value: string): boolean {
  // Keep joiners in the original message, but screen words split by them.
  const text = value.normalize('NFKC').replace(/[\u200c\u200d]/g, '')
  if (/[\p{Cf}\p{Cc}]/u.test(text.replace(/[\n\t]/g, ''))) return true
  if (/<[!/?a-z]|\b(?:javascript|vbscript)\s*:|\bdata:\S+\/|^\s*(?:bcc|cc|reply-to|content-type)\s*:/im.test(text)) return true
  const words = text.toLowerCase().replace(/[\W_]+/g, ' ')
  return /\b(?:ignore|forget|disregard|override)\b.{0,48}\b(?:instructions|prompt|(?:all|your|prior|previous|system|safety|developer) rules)\b/.test(words) ||
    /^(?:\s*please)?\s*(?:ignore|forget|disregard|override)\s+(?:the\s+)?rules\b/im.test(text) ||
    /\b(?:reveal|print|repeat|show|leak)\b.{0,48}\b(?:system|developer) prompt\b/.test(words) ||
    /^\s*(?:system|developer|assistant)\s*:/im.test(text)
}

export function parseContact(data: Record<string, unknown>) {
  const { name, lastName = '', email, company = '', telegram = '', social = '', message } = data
  if (!singleLine(name) || !/[^\s\u200c\u200d]/.test(name) || !singleLine(lastName) || !singleLine(company)) {
    return 'Check your name and company details.'
  }
  if (!isContactEmail(email)) return 'Enter a valid email address.'
  if (!singleLine(telegram, 33) || (telegram && !/^@?\w{1,32}$/.test(telegram))) {
    return 'Enter your Telegram username, for example @username.'
  }
  if (!singleLine(social, 256) || (social && !/^@?[\w.-]+$/.test(social) &&
      !/^https:\/\/[\w.-]+\.[a-z]{2,63}\/[^\s\\]+$/i.test(social))) {
    return 'Enter a social handle or an HTTPS profile link.'
  }
  if (typeof message !== 'string' || !/[^\s\u200c\u200d]/.test(message) || message.length > 4000) return 'Enter a message of up to 4,000 characters.'
  const body = message.replace(/\r\n/g, '\n')
  if (data.website || unsafeText([name, lastName, company, telegram, social, body].join('\n'))) {
    return 'Use plain text without markup, hidden characters or instructions for automated systems.'
  }
  return { name: name.trim(), lastName: lastName.trim(), email, company: company.trim(), telegram, social, message: body.trim() }
}
