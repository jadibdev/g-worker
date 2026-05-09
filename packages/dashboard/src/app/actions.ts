'use server';

import { ClientStore, GoogleOAuthClient, GeminiClient, PromptAssembler, GmailUtils, LeadEnricher } from '@plaintextops/adk';
import { revalidatePath, unstable_noStore as noStore } from 'next/cache';
import { google } from 'googleapis';

const store = new ClientStore();
const MOCK_USER_ID = "default-user"; // Single-user mock for MVP

export async function getClientData() {
  noStore();
  const client = await store.getClient(MOCK_USER_ID);
  
  if (client && client.lastHeartbeat) {
    const lastHeartbeat = new Date(client.lastHeartbeat).getTime();
    const now = Date.now();
    // Consider worker live if we've seen a heartbeat in the last 60 seconds
    client.isWorkerLive = (now - lastHeartbeat) < 60000;
  } else if (client) {
    client.isWorkerLive = false;
  }

  return client;
}


export async function submitAccessRequest(email: string) {
  let enrichment = null;
  
  try {
    // 1. Enrich the lead using AI
    const enricher = new LeadEnricher();
    enrichment = await enricher.enrich(email);
  } catch (err) {
    console.error("⚠️ Lead enrichment failed (skipping):", err.message);
  }

  // 2. Save the request (with or without enrichment)
  await store.saveClient(MOCK_USER_ID, { 
    emailRequest: email,
    status: 'pending_approval',
    businessContext: enrichment ? {
      businessName: enrichment.businessName,
      businessDescription: enrichment.businessDescription,
      industry: enrichment.industry,
      source: 'ai-enriched'
    } : null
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
  
  // 1. Generalize the new rule using Gemini
  let finalRule = ruleText;
  try {
    const { CorrectionProcessor } = await import('@plaintextops/adk');
    const processor = new CorrectionProcessor();
    finalRule = await processor.generalize(ruleText, {
      type: 'context_provision',
      description: `User provided missing context for activity ${activityId}`
    });
  } catch (err) {
    console.error("[submitContextRule] Generalization failed, saving raw text:", err);
  }

  // 2. Save the generalized rule
  const learnedRules = client.learnedRules || [];
  const newRule = {
    id: `lr_${Date.now()}`,
    createdAt: new Date().toISOString(),
    rule: finalRule,
    source: "context_request"
  };
  learnedRules.push(newRule);
  await store.saveClient(MOCK_USER_ID, { learnedRules });

  // 3. Find the activity and the email data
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

      if (analysis.isActionable && analysis.draftResponse && analysis.confidenceLevel !== 'LOW') {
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

        // 6. Remove the context request activity since it's resolved
        const updatedActivities = activities.filter((a: any) => a.id !== activityId);
        await store.saveClient(MOCK_USER_ID, { activities: updatedActivities });
      } else if (analysis.confidenceLevel === 'LOW') {
        // 7. If STILL low confidence, update the existing activity with new missing context
        console.log(`⚠️ Still low confidence after user input. Remaining: ${analysis.missingContext}`);
        const updatedActivities = activities.map((a: any) => {
          if (a.id === activityId) {
            return { ...a, missingContext: analysis.missingContext };
          }
          return a;
        });
        await store.saveClient(MOCK_USER_ID, { activities: updatedActivities });
      }
    } catch (err) {
      console.error("[submitContextRule] Re-draft failed:", err);
    }
  }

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

export async function approveClient(userId: string, initialRules: string[]) {
  const client = await store.getClient(userId);
  if (!client) return;

  const learnedRules = client.learnedRules || [];
  initialRules.forEach(rule => {
    if (rule.trim()) {
      learnedRules.push({
        id: 'seed_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
        createdAt: new Date().toISOString(),
        rule: rule.trim(),
        source: 'admin-seed'
      });
    }
  });

  await store.saveClient(userId, { 
    status: 'approved',
    learnedRules
  });
  
  revalidatePath('/');
  revalidatePath('/admin');
}

export async function getPendingRequests() {
  const data = await store._readData();
  return Object.entries(data)
    .filter(([_, client]: [string, any]) => client.status === 'pending_approval')
    .map(([id, client]) => ({ id, ...client as any }));
}
