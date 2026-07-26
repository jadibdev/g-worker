import { GeminiClient, PromptAssembler } from '@plaintextops/adk';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';

import { fileURLToPath } from 'url';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const CACHE_FILE = path.join(__dirname, 'cache.json');
const TAXONOMY_FILE = path.join(__dirname, 'taxonomy.json');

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
    signOff: "Best regards",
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
  categories: {},
  businessContext: {
    confidenceScore: "HIGH",
    role: "AI Sales Automation Consultant / Founder of PlaintextOps (also seeking Enterprise Sales Development Representative roles)",
    businessDescription: "Provides AI-driven solutions and consulting services focused on sales automation, outbound sales strategies, pipeline generation, and inbox management. This includes developing custom AI worker agents (like 'AI Concierge'), integrating with CRM workflows, and automating executive drafting processes, often leveraging a platform named 'PlaintextOps'. Also engaged in speaking opportunities on agentic workflows and seeking Enterprise Sales Development Representative roles.",
    businessName: "PlaintextOps",
    industry: "Artificial Intelligence, Sales Technology, Business Automation, Consulting",
    signOff: "Best regards",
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
  cabinet: [],
  learnedRules: [],
  contacts: {}
};

const OASIS_CLIENT = {
  name: "demo.plaintextops",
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
    commonTopics: ["pool maintenance", "pool installation", "chemical balancing", "equipment repair", "seasonal pool services", "commercial pool contracts", "customer inquiries", "billing and invoices"],
    role: "Owner/Operator of a swimming pool service and construction company.",
    businessDescription: "The user operates a full-service swimming pool company named Oasis, specializing in residential and commercial pool maintenance, cleaning, chemical balancing, equipment repair and installation, seasonal services (like spring startups), and construction of new pools and related outdoor features such as custom kitchens. The business serves clients in the Arizona area.",
    businessName: "Oasis Pool & Spa",
    industry: "Swimming Pool Services",
    signOff: "Best regards",
    keyInstructions: [
      "Manage and schedule residential and commercial pool services (maintenance, cleaning, startups).",
      "Perform pool equipment repairs and new installations, including handling warranty claims.",
      "Process and pay vendor invoices for supplies (e.g., chemicals, construction materials).",
      "Address customer inquiries and complaints promptly, including emergency service requests and installation delays.",
      "Provide technical advice to customers regarding pool chemistry and maintenance."
    ]
  },
  cabinet: [
    { name: "Certificate_of_Liability_Insurance_2026.md", type: "Insurance" },
    { name: "W-9.pdf", type: "Legal" },
    { name: "POOL_MAINTENANCE_RATES.pdf", type: "Pricing" }
  ],
  learnedRules: [
    { rule: "When responding to inquiries regarding pool construction, highlight free, no-obligation on-site consultations, provide details about specialized financing partners, offer to match competitor quotes for identical builds, include upgraded features as incentives, and invite scheduling a consultation.", source: "user_amber_card_response" },
    { rule: "When a user provides an insurance certificate, the email draft should include the attachment of the document and confirm the readiness for vendor approval.", source: "user_amber_card_response" }
  ],
  contacts: {}
};

const CLIENTS = {
  "jadibdev": JADIBDEV_CLIENT,
  "sampleclient": SAMPLE_CLIENT,
  "oasis": OASIS_CLIENT
};

function loadCache() {
  if (fs.existsSync(CACHE_FILE)) {
    return JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
  }
  return {};
}

function saveCache(cache) {
  fs.writeFileSync(CACHE_FILE, JSON.stringify(cache, null, 2));
}

function arrayEquals(a, b) {
  if (!a && !b) return true;
  if (!a || !b) return false;
  if (a.length !== b.length) return false;
  const sortedA = [...a].sort();
  const sortedB = [...b].sort();
  for (let i = 0; i < sortedA.length; i++) {
    if (sortedA[i] !== sortedB[i]) return false;
  }
  return true;
}

async function runEvals() {
  const args = process.argv.slice(2);
  const isSmoke = args.includes('--smoke');
  const isRecord = args.includes('--record');
  
  if (!isSmoke && !isRecord) {
    console.log("Usage: node run_evals.js [--smoke | --record]");
    process.exit(1);
  }

  const taxonomy = JSON.parse(fs.readFileSync(TAXONOMY_FILE, 'utf8'));
  const cache = loadCache();
  const gemini = new GeminiClient();
  
  console.log(`\n======================================================================`);
  console.log(`🚀 RUNNING LLM EVALS (${isSmoke ? 'SMOKE MODE' : 'RECORD MODE'})`);
  console.log(`======================================================================`);

  let passedCount = 0;
  let totalCount = taxonomy.tests.length;

  for (const t of taxonomy.tests) {
    console.log(`\n👉 Eval ${t.id}: ${t.name}`);
    const client = CLIENTS[t.clientId];
    
    const defaultCategories = { lead: true, support: true, inquiry: true, newsletter: false, internal: false, spam: false };
    const clientCategories = (client.categories && Object.keys(client.categories).length > 0) ? client.categories : defaultCategories;
    const enabledCategories = Object.entries(clientCategories).filter(([_, enabled]) => enabled).map(([key]) => key.toUpperCase());

    const prompt = PromptAssembler.assemble({
      userName: client.name || "The User",
      businessContext: client.businessContext,
      contact: {},
      learnedRules: client.learnedRules || [],
      email: t.email,
      tone: client.tone || "Professional & Warm",
      allowedCategories: enabledCategories.join(", "),
      cabinet: client.cabinet || [],
      representationMode: client.representationMode || 'individual'
    });

    let result;
    if (isSmoke) {
      if (cache[t.id]) {
        result = cache[t.id];
        console.log(`☁️  Loaded response from cache for ${t.id}`);
      } else {
        console.error(`❌ Cache miss for ${t.id} in Smoke Mode! Run with --record first.`);
        process.exit(1);
      }
    } else {
      console.log(`📡 Hitting Gemini API for ${t.id}...`);
      result = await gemini.analyzeEmailWithContext(prompt);
      cache[t.id] = result;
    }

    // Evaluate Assertions
    const expected = t.expected;
    let passed = true;
    const errors = [];

    if (Array.isArray(expected.category) ? !expected.category.includes(result.category) : result.category !== expected.category) {
      passed = false;
      errors.push(`Category mismatch: Expected ${expected.category}, got ${result.category}`);
    }
    if (expected.isActionable !== undefined && result.isActionable !== expected.isActionable) {
      passed = false;
      errors.push(`Actionable mismatch: Expected ${expected.isActionable}, got ${result.isActionable}`);
    }
    if (expected.confidenceLevel !== undefined && (Array.isArray(expected.confidenceLevel) ? !expected.confidenceLevel.includes(result.confidenceLevel) : result.confidenceLevel !== expected.confidenceLevel)) {
      passed = false;
      errors.push(`Confidence mismatch: Expected ${expected.confidenceLevel}, got ${result.confidenceLevel}`);
    }
    if (expected.requirementsMet !== undefined && result.requirementsMet !== expected.requirementsMet) {
      passed = false;
      errors.push(`RequirementsMet mismatch: Expected ${expected.requirementsMet}, got ${result.requirementsMet}`);
    }
    
    const resAttachments = result.attachments || [];
    if (!arrayEquals(resAttachments, expected.attachments)) {
      passed = false;
      errors.push(`Attachments mismatch: Expected [${expected.attachments.join(',')}], got [${resAttachments.join(',')}]`);
    }

    if (passed) {
      console.log(`✅ PASS`);
      passedCount++;
    } else {
      console.log(`❌ FAIL`);
      errors.forEach(e => console.log(`   - ${e}`));
    }
  }

  if (isRecord) {
    saveCache(cache);
    console.log(`\n💾 Saved updated cache to cache.json`);
  }

  console.log(`\n======================================================================`);
  console.log(`📊 SUMMARY: ${passedCount} / ${totalCount} PASSED`);
  console.log(`======================================================================`);

  if (passedCount < totalCount) {
    process.exit(1);
  } else {
    process.exit(0);
  }
}

runEvals().catch(err => {
  console.error("Fatal error:", err);
  process.exit(1);
});
