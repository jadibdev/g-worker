'use server';

import { GoogleOAuthClient, PromptAssembler, GmailUtils } from '@plaintextops/adk';
import { revalidatePath } from 'next/cache';
import { google } from 'googleapis';
import { getUserId } from '@/lib/session';
import { services } from '@/lib/services';

const { store } = services;

export async function forceProcessRecentEmail() {
  console.log("=== FORCING RECENT EMAIL PROCESS VIA DASHBOARD ===");
  const userId = await getUserId();
  if (!userId) throw new Error("Unauthorized");

  const client = await store.getClientWithActivities(userId) as any;
  if (!client) throw new Error("Client not found");

  const authClient = new GoogleOAuthClient();
  authClient.setRefreshToken(client.refreshToken);
  const gmail = google.gmail({ version: 'v1', auth: authClient.getClient() as any });

  // 1. Fetch the most recent unread message
  const res = await gmail.users.messages.list({ userId: 'me', q: 'is:unread', maxResults: 1 });
  const messages = res.data.messages || [];
  
  if (messages.length === 0) {
    console.log("No unread messages found!");
    return { success: false, message: "No unread messages found." };
  }

  const emailDataRes = await gmail.users.messages.get({ userId: 'me', id: messages[0].id as string });
  const emailData = emailDataRes.data;

  // 2. Extract Details
  const payload = emailData.payload || {};
  const headers = payload.headers || [];
  const subject = headers.find((h: any) => h.name === 'Subject')?.value || 'No Subject';
  const from = headers.find((h: any) => h.name === 'From')?.value || 'Unknown Sender';
  const rfcMessageId = headers.find((h: any) => h.name === 'Message-ID')?.value || '';
  const fromEmail = GmailUtils.extractEmail(from);
  
  const bodyText = GmailUtils.getBodyText(payload) || emailData.snippet || "No body content available.";
  const tone = client.tone || "Professional & Warm";

  console.log(`📧 Reading: "${subject}" from ${from}`);

  // 3. AI Analysis
  const fullPrompt = PromptAssembler.assemble({
    userName: client.name || "The User",
    businessContext: client.businessContext,
    contact: (client.contacts || {})[fromEmail],
    learnedRules: client.learnedRules || [],
    email: { sender: from, subject, body: bodyText },
    tone,
    cabinet: client.cabinet || [],
    representationMode: client.representationMode || 'individual'
  });

  console.log("🤖 Generating AI Draft...");
  const gemini = services.ai;
  const analysis = await gemini.draftEmailWithContext(fullPrompt);
  
  // 4. Save the Activity to Firestore
  if (analysis.isActionable) {
    console.log("✅ Creating Draft Activity in Firestore (Confidence Check Bypassed for DEV)...");
    await store.addActivity(userId, {
      id: `draft_${emailData.threadId}_${Date.now()}`,
      category: analysis.category?.toUpperCase() || 'INFO',
      description: `Draft created for "${subject}"`,
      threadId: emailData.threadId,
      sender: from,
      subject,
      body: bodyText,
      draftBody: analysis.draftResponse || "No draft provided",
      rfcMessageId
    });
    revalidatePath('/');
    console.log("Done! Refreshed Dashboard.");
    return { success: true, message: `Draft generated for: ${subject} (Note: AI lacked confidence, forced draft for DEV)` };
  } else {
    console.log("⚠️ Email was not actionable or lacked confidence.");
    return { success: false, message: "Email was not actionable or lacked confidence." };
  }
}
