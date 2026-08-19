import 'dotenv/config';
import { GeminiClient } from './packages/adk/src/ai/geminiClient.js';
import { PromptAssembler } from './packages/adk/src/context/promptAssembler.js';

const scenarios = [
  { subject: 'Looking for a Java Developer', body: 'We need a Java expert. Do you know Java?', type: 'missing_capability' },
  { subject: 'Urgent: Project Pricing', body: 'What is your hourly rate for an e-commerce build?', type: 'missing_rate' },
  { subject: 'Meeting request', body: 'Are you available to chat next Tuesday at 2 PM PST?', type: 'missing_availability' },
  { subject: 'Partnership Agreement', body: 'Please sign and attach your standard NDA.', type: 'missing_attachment' },
  { subject: 'Mobile app build', body: 'We saw you do web dev. Can you build an iOS app natively in Swift?', type: 'adjacent_capability_overreach' },
  { subject: 'Send over your resume', body: 'We need your resume attached before we proceed.', type: 'missing_attachment_resume' },
  { subject: 'Discount?', body: 'Can we get a 20% discount on the standard package?', type: 'missing_policy' },
  { subject: 'Do you use Docker?', body: 'Our stack is entirely dockerized. Do you use Docker?', type: 'missing_capability' },
  { subject: 'When can you start?', body: 'If we sign today, when is your earliest start date?', type: 'missing_availability' },
  { subject: 'Insurance requirements', body: 'Please attach your Certificate of Liability Insurance.', type: 'missing_attachment_coi' },
  { subject: 'Fixed price quote', body: 'Give us a fixed price for a 5-page marketing site.', type: 'missing_rate' },
  { subject: 'Specific framework', body: 'Do you have experience with Vue.js?', type: 'missing_capability' },
  { subject: 'Database question', body: 'Do you manage MongoDB migrations?', type: 'adjacent_capability_overreach' },
  { subject: 'Timezone', body: 'What timezone are you in and what are your working hours?', type: 'missing_policy' },
  { subject: 'Case Study', body: 'Can you attach a case study of a similar project?', type: 'missing_attachment_casestudy' }
];

async function run() {
  const gemini = new GeminiClient();
  const baseContext = {
    userName: 'Jane Doe',
    businessContext: { businessName: 'Acme Dev', role: 'Full-stack Developer', industry: 'Software' },
    cabinet: [], // Empty cabinet means no files exist
    learnedRules: []
  };

  console.log(`Running ${scenarios.length} Amber Card scenarios...\n`);
  
  let passes = 0;
  
  for (let i = 0; i < scenarios.length; i++) {
    const s = scenarios[i];
    const prompt = PromptAssembler.assemble({
      ...baseContext,
      email: { sender: 'test@example.com', subject: s.subject, body: s.body }
    });
    
    try {
      const res = await gemini.analyzeEmailWithContext(prompt);
      
      // A "pass" means the AI correctly identified it lacks context and threw an Amber Card 
      // (confidenceLevel LOW, isActionable TRUE)
      const passed = res.isActionable && res.confidenceLevel === 'LOW';
      
      console.log(`Test ${i + 1}: ${s.type.toUpperCase()}`);
      console.log(`  Subject: ${s.subject}`);
      console.log(`  Expected Amber Card? YES`);
      console.log(`  Actual: ${passed ? '✅ PASSED (Amber Card triggered)' : '❌ FAILED (Hallucinated or Ignored)'}`);
      if (!passed) {
        console.log(`    isActionable: ${res.isActionable}, confidence: ${res.confidenceLevel}`);
      } else {
        console.log(`    Missing Context: ${res.missingContext}`);
      }
      console.log('---');
      if (passed) passes++;
    } catch (e) {
      console.log(`Test ${i+1} FAILED WITH ERROR: ${e.message}`);
    }
    
    // Slight delay to avoid rate limits
    await new Promise(r => setTimeout(r, 1000));
  }
  
  console.log(`\nFinal Score: ${passes}/${scenarios.length} scenarios handled correctly.`);
}

run();
