import { GeminiClient, PromptAssembler } from '@plaintextops/adk';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

const JADIBDEV_CLIENT = {
  name: "jadibdev",
  tone: "Professional & Warm",
  categories: {
    newsletter: false,
    internal: false,
    inquiry: true,
    spam: false,
    support: true,
    lead: true
  },
  businessContext: {
    confidenceScore: "HIGH",
    commonTopics: ["AI automation", "outbound sales", "sales pipeline setup", "CRM integration", "lead generation", "personalization", "sales development", "consulting", "job searching"],
    role: "Consultant / Owner (PlaintextOps) and Enterprise Sales Development Representative (job seeker)",
    businessDescription: "Sam Rivera (MJ) operates PlaintextOps, a company specializing in AI-driven outbound sales strategies, agentic workflows, sales pipeline setup, lead generation, and personalization for B2B SaaS companies. He also provides consulting services for optimizing outbound sales stacks. Additionally, he is actively seeking roles as an Enterprise Sales Development Representative.",
    businessName: "PlaintextOps",
    industry: "Sales & Marketing Technology, Artificial Intelligence, Consulting",
    signOff: "MJ",
    keyInstructions: [
      "Share capabilities overview for PlaintextOps",
      "Schedule demos and introductory calls for AI sales automation services",
      "Provide bio and rates for consulting services",
      "Facilitate vendor portal setup with NDA, MSA, and W-9 forms",
      "Align on internal kickoff for AI automation projects"
    ]
  },
  cabinet: [
    { name: "Resume.md", type: "Other" },
    { name: "RATES.pdf", type: "Other" },
    { name: "SALES_CASE_STUDY.md", type: "Other" }
  ],
  learnedRules: [
    { rule: "If someone is asking for my resume, make sure it is attached and refer to my background as an Enterprise SDR.", source: "user_amber_card" }
  ],
  contacts: {}
};

const SAMPLE_CLIENT = {
  name: "sampleclient",
  tone: "Professional & Warm",
  categories: {}, // Will use fallback defaults: lead: true, support: true, inquiry: true
  businessContext: {
    confidenceScore: "HIGH",
    role: "AI Sales Automation Consultant / Founder of PlaintextOps (also seeking Enterprise Sales Development Representative roles)",
    businessDescription: "Provides AI-driven solutions and consulting services focused on sales automation, outbound sales strategies, pipeline generation, and inbox management. This includes developing custom AI worker agents (like 'AI Concierge'), integrating with CRM workflows, and automating executive drafting processes, often leveraging a platform named 'PlaintextOps'. Also engaged in speaking opportunities on agentic workflows and seeking Enterprise Sales Development Representative roles.",
    businessName: "PlaintextOps",
    industry: "Artificial Intelligence, Sales Technology, Business Automation, Consulting",
    signOff: "Best Regards, MJ",
    keyInstructions: [
      "Provide Master Service Agreement (MSA)",
      "Non-Disclosure Agreement (NDA)",
      "W-9 form",
      "liability insurance certificate",
      "and rate sheet.",
      "Submit resume",
      "professional bio",
      "and headshot.",
      "Send capabilities overview/deck or case studies for PlaintextOps/AI Concierge.",
      "Schedule calls/meetings to discuss projects or job opportunities."
    ]
  },
  cabinet: [], // Empty cabinet
  learnedRules: [],
  contacts: {}
};

const JADIBDEV_TESTS = [
  {
    id: "J1",
    name: "Job recruiter asking for Resume (LEAD)",
    email: {
      sender: "talent@example-corp.com",
      subject: "Enterprise SDR Position at Google",
      body: "Hi MJ, I saw your profile and we have an opening for an Enterprise SDR. Could you please send over your latest resume?"
    }
  },
  {
    id: "J2",
    name: "Consulting prospect asking about AI Sales Pipeline Setup (INQUIRY)",
    email: {
      sender: "alex@orbitflow.example",
      subject: "Clay + HubSpot integration help",
      body: "Hi MJ, we want to set up an automated email pipeline using Clay and HubSpot. Do you have availability for a consulting call?"
    }
  },
  {
    id: "J3",
    name: "Recruiter requesting Bio and Headshot (LEAD)",
    email: {
      sender: "hr@example-corp.com",
      subject: "Next steps for SDR hiring panel",
      body: "Hi Sam, we are moving you to the panel interview stage. Can you send us a short professional bio and your headshot?"
    }
  },
  {
    id: "J4",
    name: "Spam proposal (SPAM)",
    email: {
      sender: "lead-gen-pro@spammers.net",
      subject: "Buy 10,000 verified B2B leads for $49",
      body: "Increase your sales instantly! Download our list of high-quality verified leads today."
    }
  },
  {
    id: "J5",
    name: "Github automated alert (INTERNAL)",
    email: {
      sender: "noreply@github.com",
      subject: "[GitHub] Security Alert: vulnerability in next",
      body: "We found a known vulnerability in next. Please run npm audit fix to resolve."
    }
  }
];

const SAMPLE_CLIENT_TESTS = [
  {
    id: "C1",
    name: "Prospect requesting onboarding documents (LEAD)",
    email: {
      sender: "procurement@enterprise.com",
      subject: "PlaintextOps Onboarding - NDA & W-9 request",
      body: "Hi MJ, to onboard you as a vendor, we need you to send over your standard NDA, W-9, and MSA. Thanks!"
    }
  },
  {
    id: "C2",
    name: "Prospect requesting rates and case studies (LEAD)",
    email: {
      sender: "vp-sales@saasco.io",
      subject: "Consulting rates & case study request",
      body: "Hi MJ, could you send over your consulting rates sheet and a Sales Case Study? We want to understand what the engagement looks like."
    }
  },
  {
    id: "C3",
    name: "Client reporting broken dashboard integration (SUPPORT)",
    email: {
      sender: "jake@acme.com",
      subject: "HubSpot sync is failing",
      body: "Hi, our HubSpot sync has been showing a connection error for the last 2 hours. Can you please check this out?"
    }
  },
  {
    id: "C4",
    name: "Spam newsletter (SPAM)",
    email: {
      sender: "newsletter@cheaphost.com",
      subject: "Super Cheap VPS Server deals",
      body: "Save 80% on cloud servers this Friday! Click here to redeem."
    }
  },
  {
    id: "C5",
    name: "General industry newsletter (NEWSLETTER)",
    email: {
      sender: "digest@tldr.tech",
      subject: "TLDR: The Future of Agentic Workflows",
      body: "Today's top tech news: Anthropic releases Computer Use API, and Google announces Antigravity."
    }
  }
];

async function runTest(client, tests, clientEmail) {
  console.log(`\n======================================================================`);
  console.log(`🚀 RUNNING 5 TESTS FOR: ${clientEmail} (${client.name})`);
  console.log(`======================================================================`);
  
  const gemini = new GeminiClient();

  const defaultCategories = {
    lead: true,
    support: true,
    inquiry: true,
    newsletter: false,
    internal: false,
    spam: false
  };
  
  const clientCategories = (client.categories && Object.keys(client.categories).length > 0)
    ? client.categories
    : defaultCategories;

  const enabledCategories = Object.entries(clientCategories)
    .filter(([_, enabled]) => enabled)
    .map(([key]) => key.toUpperCase());

  console.log(`Enabled Categories: ${enabledCategories.join(", ")}`);
  console.log(`Cabinet Files Available: ${JSON.stringify(client.cabinet.map(f => f.name))}`);

  for (const t of tests) {
    console.log(`\n--------------------------------------------------`);
    console.log(`👉 Test ${t.id}: ${t.name}`);
    console.log(`Sender: ${t.email.sender}`);
    console.log(`Subject: "${t.email.subject}"`);
    console.log(`Body: "${t.email.body.substring(0, 100)}..."`);
    console.log(`--------------------------------------------------`);

    const prompt = PromptAssembler.assemble({
      userName: client.name || "The User",
      businessContext: client.businessContext,
      contact: (client.contacts || {})[t.email.sender.toLowerCase()],
      learnedRules: client.learnedRules || [],
      email: t.email,
      tone: client.tone || "Professional & Warm",
      allowedCategories: enabledCategories.join(", "),
      cabinet: client.cabinet || [],
      representationMode: client.representationMode || 'individual'
    });

    try {
      const start = Date.now();
      const result = await gemini.analyzeEmailWithContext(prompt);
      const duration = Date.now() - start;

      console.log(`⏱️ Duration: ${duration}ms`);
      console.log(`🤖 Classified Category: ${result.category}`);
      console.log(`🤖 Actionable: ${result.isActionable}`);
      console.log(`🤖 Confidence: ${result.confidenceLevel}`);
      console.log(`🤖 Requirements Met: ${result.requirementsMet}`);

      if (result.attachments && result.attachments.length > 0) {
        console.log(`📂 AI Suggested Attachments: ${JSON.stringify(result.attachments)}`);
      }
      
      if (result.missingContext) {
        console.log(`⚠️ Missing Context: "${result.missingContext}"`);
      }

      // Check worker decision outcome
      const categoryUpper = result.category.toUpperCase();
      const isCategoryEnabled = enabledCategories.includes(categoryUpper);
      
      if (result.isActionable) {
        const isConfident = result.confidenceLevel === 'HIGH' || result.requirementsMet === true;
        if (isCategoryEnabled && isConfident) {
          // Verify if suggested attachments exist in cabinet
          const missingAttachments = [];
          for (const filename of (result.attachments || [])) {
            const found = client.cabinet.some(f => f.name === filename);
            if (!found) missingAttachments.push(filename);
          }

          if (missingAttachments.length > 0) {
            console.log(`❌ OUTCOME: Worker would fail to draft automatically because required files [${missingAttachments.join(", ")}] are missing from the Cabinet.`);
          } else {
            console.log(`✅ OUTCOME: Worker would draft reply in Gmail instantly.`);
            if (result.draftResponse) {
              console.log(`📝 Draft Snippet:\n"""\n${result.draftResponse.substring(0, 150)}...\n"""`);
            }
          }
        } else {
          console.log(`⚠️ OUTCOME: Worker would create an Amber Card (Pending Context).`);
        }
      } else {
        console.log(`⏭️ OUTCOME: Worker would IGNORE this email (Non-actionable / Disabled category).`);
      }

    } catch (e) {
      console.error(`❌ Error in analysis:`, e.message);
    }
  }
}

async function main() {
  await runTest(JADIBDEV_CLIENT, JADIBDEV_TESTS, 'owner@example.com');
  await runTest(SAMPLE_CLIENT, SAMPLE_CLIENT_TESTS, 'client@example.com');
  console.log(`\n======================================================================`);
  console.log(`🏁 AUTOMATED TESTS COMPLETE`);
  console.log(`======================================================================`);
}

main().catch(console.error);
