import { google } from 'googleapis';
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';

dotenv.config({ path: 'c:/Projects/ai-service/.env' });

const CLIENTS_PATH = 'c:/Projects/ai-service/packages/dashboard/data/clients.json';
const clients = JSON.parse(fs.readFileSync(CLIENTS_PATH, 'utf8'));
const userData = clients['default-user'];

const oauth2Client = new google.auth.OAuth2(
  process.env.GOOGLE_CLIENT_ID,
  process.env.GOOGLE_CLIENT_SECRET
);

oauth2Client.setCredentials({
  refresh_token: userData.refreshToken
});

const gmail = google.gmail({ version: 'v1', auth: oauth2Client });

async function simulateIncomingEmail() {
  const subject = "Enterprise SDR Role - Interview Invitation (CloudScale AI)";
  const from = "Sarah Thompson <sarah.t@cloudscale-ai.io>";
  const to = "owner@example.com";
  const body = `Hi Sam,\n\nI came across your profile and was impressed by your experience in multi-channel outbound strategies and your focus on AI-driven research for Enterprise sales. \n\nWe're currently looking for an Enterprise SDR at CloudScale AI to help us scale our pipeline generation. Your background in SaaS and your proactive approach seem like a great fit for our team.\n\nDo you have some time this week for a brief 15-minute intro call? If so, could you please provide your availability?\n\nBest,\nSarah Thompson\nHead of Sales, CloudScale AI`;

  const utf8Subject = `=?utf-8?B?${Buffer.from(subject).toString('base64')}?=`;
  const messageParts = [
    `From: ${from}`,
    `To: ${to}`,
    `Subject: ${utf8Subject}`,
    'Content-Type: text/plain; charset=utf-8',
    'MIME-Version: 1.0',
    '',
    body,
  ];
  const message = messageParts.join('\n');

  const encodedMessage = Buffer.from(message)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

  try {
    const res = await gmail.users.messages.send({
      userId: 'me',
      requestBody: {
        raw: encodedMessage
      }
    });
    console.log('Successfully sent test email. Message ID:', res.data.id);
  } catch (err) {
    console.error('Error sending email:', err.message);
  }
}

simulateIncomingEmail();
