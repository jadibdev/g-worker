'use server';

import { ClientStore, GoogleOAuthClient, GeminiClient, PromptAssembler, GmailUtils } from '@plaintextops/adk';
import { revalidatePath, unstable_noStore as noStore } from 'next/cache';
import { google } from 'googleapis';

const store = new ClientStore();
const MOCK_USER_ID = "default-user"; // Single-user mock for MVP

export async function getClientData() {
  noStore();
  const client = await store.getClient(MOCK_USER_ID);
  return client;
}

export async function submitAccessRequest(email: string) {
  // For the gatekeeper phase, we use the provided email as a temporary ID
  // to track their approval status.
  await store.saveClient(MOCK_USER_ID, { 
    emailRequest: email,
    status: 'pending_approval' 
  });
  revalidatePath('/');
}

export async function updateWorkerStatus(active: boolean) {
  await store.saveClient(MOCK_USER_ID, { workerActive: active });
  revalidatePath('/');
  revalidatePath('/settings');
}

export async function updateTone(tone: string) {
  await store.saveClient(MOCK_USER_ID, { tone });
  revalidatePath('/settings');
}

export async function updateCategories(categories: Record<string, boolean>) {
  await store.saveClient(MOCK_USER_ID, { categories });
  revalidatePath('/settings');
}

export async function disconnectClient() {
  // Soft sign-out: clear auth and status, but PRESERVE context and rules.
  await store.saveClient(MOCK_USER_ID, { 
    refreshToken: null, 
    email: null,
    agentActive: false,
    scanStatus: null
  });
  revalidatePath('/');
  revalidatePath('/settings');
}

export async function saveBusinessContext(businessContext: any) {
  await store.saveClient(MOCK_USER_ID, { businessContext });
  revalidatePath('/');
}

export async function submitContextRule(activityId: number, ruleText: string) {
  const client = await store.getClient(MOCK_USER_ID);
  
  // 1. Save the new rule
  const learnedRules = client.learnedRules || [];
  const newRule = {
    id: `lr_${Date.now()}`,
    createdAt: new Date().toISOString(),
    rule: ruleText,
    source: "context_request"
  };
  learnedRules.push(newRule);
  await store.saveClient(MOCK_USER_ID, { learnedRules });

  // 2. Find the activity and the email data
  const activities = client.activities || [];
  const activity = activities.find((a: any) => a.id === activityId);
  
  if (activity && activity.type === 'context_needed') {
    try {
      // 3. Re-draft the email
      const authClient = new GoogleOAuthClient();
      authClient.setRefreshToken(client.refreshToken);
      const gmail = google.gmail({ version: 'v1', auth: authClient.getClient() });
      const gemini = new GeminiClient();

      const fullPrompt = PromptAssembler.assemble({
        userName: client.name || "The User",
        businessContext: client.businessContext,
        contact: (client.contacts || {})[GmailUtils.extractEmail(activity.sender)],
        learnedRules: learnedRules, // Use the updated rules including the new one
        email: { 
          sender: activity.sender, 
          subject: activity.subject, 
          body: activity.body 
        },
        tone: client.tone || "Professional & Warm",
        allowedCategories: Object.entries(client.categories || {})
          .filter(([_, enabled]) => enabled)
          .map(([key]) => key)
          .join(", ")
      });

      const analysis = await gemini.analyzeEmailWithContext(fullPrompt);

      if (analysis.isActionable && analysis.draftResponse) {
        // 4. Create Gmail Draft
        const rawMessage = GmailUtils.makeEmail(
          GmailUtils.extractEmail(activity.sender), 
          "me", 
          activity.subject, 
          analysis.draftResponse, 
          activity.rfcMessageId || ""
        );

        await gmail.users.drafts.create({
          userId: 'me',
          requestBody: {
            message: {
              raw: rawMessage,
              threadId: activity.threadId
            }
          }
        });

        // 5. Log success activity
        await store.incrementAnalytics(MOCK_USER_ID, 'draftsCreated');
        await store.logActivity(MOCK_USER_ID, {
          category: activity.category,
          description: `Draft created for "${activity.subject}" (Context applied)`
        });
      }
    } catch (err) {
      console.error("[submitContextRule] Re-draft failed:", err);
    }
  }

  // 6. Remove the context request activity
  const updatedActivities = activities.filter((a: any) => a.id !== activityId);
  await store.saveClient(MOCK_USER_ID, { activities: updatedActivities });

  revalidatePath('/');
}

export async function submitPositiveFeedback(activityId: number) {
  // Positive signals can be logged for future reinforcement training or analytics
  console.log(`[Phase 4] Positive feedback received for activity ${activityId}`);
  revalidatePath('/');
}

export async function submitCorrectionRule(activityId: number, ruleText: string) {
  const client = await store.getClient(MOCK_USER_ID);
  
  // 1. Fetch the activity to get context
  const activities = client.activities || [];
  const activity = activities.find((a: any) => a.id === activityId);
  
  // 2. Generalize the rule using Gemini
  let finalRule = ruleText;
  try {
    const { CorrectionProcessor } = await import('@plaintextops/adk');
    const processor = new CorrectionProcessor();
    finalRule = await processor.generalize(ruleText, {
      category: activity?.category,
      description: activity?.description
    });
  } catch (err) {
    console.error("[submitCorrectionRule] Generalization failed, saving raw text:", err);
  }

  // 3. Save the new rule
  const learnedRules = client.learnedRules || [];
  const newRule = {
    id: `correction_${Date.now()}`,
    createdAt: new Date().toISOString(),
    rule: finalRule,
    source: "correction_loop"
  };
  learnedRules.push(newRule);
  await store.saveClient(MOCK_USER_ID, { learnedRules });

  console.log(`[Phase 4] Correction rule saved (Activity ${activityId}): ${finalRule}`);
  revalidatePath('/');
}
