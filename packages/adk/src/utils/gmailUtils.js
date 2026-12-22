/**
 * Whether Gmail refused a call because of its short-term rate limits (6,000
 * quota units a minute per user), which waiting a minute clears. A daily limit
 * is not one of them.
 */
export function isRateLimited(err) {
  const status = Number(err?.status ?? err?.code ?? err?.response?.status);
  if (status === 429) return true;
  const message = String(err?.message ?? '');
  return status === 403 && /quota exceeded|rate limit exceeded/i.test(message) && !/per day/i.test(message);
}

const NO_REPLY = /^(no|do|donot)[-_.]?(not[-_.]?)?reply|^(notifications?|mailer-daemon|postmaster|bounces?)([-_.+]|$)|[-_.+](no|donot)[-_.]?reply$/i;

/**
 * Mail nobody answers, told from its headers alone: a sender that takes no
 * replies, an out-of-office reply, or a bulk mailing. Google Groups mail carries
 * bulk headers too, but it can be a customer writing to a shared address, so it
 * is not counted as bulk. Nor is a no-reply sender whose Reply-To is a person:
 * website contact forms send customers' messages that way.
 */
export function isAutomated(headers = []) {
  const value = (name) => headers.find((h) => h.name?.toLowerCase() === name)?.value ?? '';
  const takesNoReply = (address) => NO_REPLY.test(extractEmail(address).split('@')[0]);
  if (takesNoReply(value('reply-to') || value('from'))) return true;
  if (/^auto-replied/i.test(value('auto-submitted'))) return true;
  if (value('x-google-group-id')) return false;
  return Boolean(value('list-unsubscribe')) || /^bulk$/i.test(value('precedence').trim());
}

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

export function getAttachments(payload) {
  const attachments = [];
  if (payload.parts) {
    for (const part of payload.parts) {
      if (part.filename && part.filename.length > 0) {
        attachments.push({
          filename: part.filename,
          mimeType: part.mimeType,
          attachmentId: part.body?.attachmentId,
          size: part.body?.size,
          inlineData: part.body?.data
        });
      }
      if (part.parts) {
        attachments.push(...getAttachments(part));
      }
    }
  }
  return attachments;
}

export function extractEmail(from) {
  const match = from.match(/<(.+)>/);
  return match ? match[1].toLowerCase() : from.toLowerCase();
}

export function extractName(from) {
  const email = extractEmail(from);
  return from.replace(/<.+>/, '').trim() || email;
}

export function makeEmail(to, from, subject, message, messageId, attachments = []) {
  const isReply = messageId && messageId.trim().length > 0;
  const subjectLine = isReply && !subject.toLowerCase().startsWith('re:') ? `Re: ${subject.trim()}` : subject.trim();
  
  if (attachments.length === 0) {
    const str = [
      `To: ${to.trim()}`,
      `From: ${from.trim()}`,
      `Subject: ${subjectLine}`,
      isReply ? `In-Reply-To: ${messageId.trim()}` : null,
      isReply ? `References: ${messageId.trim()}` : null,
      `MIME-Version: 1.0`,
      `Content-Type: text/plain; charset="UTF-8"`,
      '',
      message,
    ].filter(line => line !== null && line !== undefined).join('\r\n');
    return Buffer.from(str).toString('base64url');
  }

  // Multipart MIME
  const boundary = `----=_Part_${Date.now()}`;
  const lines = [
    `To: ${to.trim()}`,
    `From: ${from.trim()}`,
    `Subject: ${subjectLine}`,
    isReply ? `In-Reply-To: ${messageId.trim()}` : null,
    isReply ? `References: ${messageId.trim()}` : null,
    `MIME-Version: 1.0`,
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    `Content-Type: text/plain; charset="UTF-8"`,
    '',
    message,
  ];

  for (const attachment of attachments) {
    // attachment = { filename, contentType, base64Data }
    lines.push(`--${boundary}`);
    lines.push(`Content-Type: ${attachment.contentType}; name="${attachment.filename}"`);
    lines.push(`Content-Disposition: attachment; filename="${attachment.filename}"`);
    lines.push(`Content-Transfer-Encoding: base64`);
    lines.push('');
    
    // RFC 2045 requires base64 to be wrapped at 76 characters
    const b64 = attachment.base64Data;
    for (let i = 0; i < b64.length; i += 76) {
      lines.push(b64.slice(i, i + 76));
    }
  }

  lines.push(`--${boundary}--`);

  const rawMime = lines.filter(line => line !== null && line !== undefined).join('\r\n');
  return Buffer.from(rawMime).toString('base64url');
}

export function getMimeType(filename) {
  const ext = filename.split('.').pop()?.toLowerCase();
  switch (ext) {
    case 'pdf': return 'application/pdf';
    case 'doc': return 'application/msword';
    case 'docx': return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    case 'txt': return 'text/plain';
    case 'png': return 'image/png';
    case 'jpg':
    case 'jpeg': return 'image/jpeg';
    default: return 'application/octet-stream';
  }
}

/**
 * Downloads or decodes an inbound email attachment.
 * If inlineData is provided, decodes the base64url string directly without an API call.
 * Otherwise, fetches the attachment from the Gmail API and decodes it.
 *
 * @param {object} gmailClient - Authorized Gmail API client
 * @param {string} messageId - The Gmail message ID
 * @param {string} attachmentId - The attachment ID within the message
 * @param {string|null} [inlineData=null] - Optional base64url data already present on the message part
 * @returns {Promise<Buffer>} The decoded attachment data as a Buffer
 */
export async function downloadAttachment(gmailClient, messageId, attachmentId, inlineData = null) {
  if (inlineData) {
    const normalized = inlineData.replace(/-/g, '+').replace(/_/g, '/');
    return Buffer.from(normalized, 'base64');
  }

  const res = await gmailClient.users.messages.attachments.get({
    userId: 'me',
    messageId,
    id: attachmentId,
  });

  const rawData = res?.data?.data;
  if (!rawData || typeof rawData !== 'string') {
    return Buffer.alloc(0);
  }

  const normalized = rawData.replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(normalized, 'base64');
}

