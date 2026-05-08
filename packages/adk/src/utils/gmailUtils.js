export function getBodyText(payload) {
  let bodyText = "";
  if (payload.parts) {
    const textPart = payload.parts.find(p => p.mimeType === 'text/plain');
    if (textPart && textPart.body && textPart.body.data) {
      bodyText = Buffer.from(textPart.body.data, 'base64').toString();
    } else {
      // Recurse for nested multipart
      for (const part of payload.parts) {
        if (part.parts) {
          const nested = getBodyText(part);
          if (nested) return nested;
        }
      }
    }
  } else if (payload.body && payload.body.data) {
    bodyText = Buffer.from(payload.body.data, 'base64').toString();
  }
  return bodyText;
}

export function extractEmail(from) {
  const match = from.match(/<(.+)>/);
  return match ? match[1].toLowerCase() : from.toLowerCase();
}

export function extractName(from) {
  const email = extractEmail(from);
  return from.replace(/<.+>/, '').trim() || email;
}

export function makeEmail(to, from, subject, message, messageId) {
  const str = [
    `To: ${to.trim()}`,
    `From: ${from.trim()}`,
    `Subject: Re: ${subject.trim()}`,
    `In-Reply-To: ${messageId.trim()}`,
    `References: ${messageId.trim()}`,
    `MIME-Version: 1.0`,
    `Content-Type: text/plain; charset="UTF-8"`,
    '',
    message,
  ].join('\r\n');
  return Buffer.from(str).toString('base64url');
}
