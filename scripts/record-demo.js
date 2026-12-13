#!/usr/bin/env node
/**
 * Records the public demo's fixtures (spec §7, docs/DEMO.md).
 *
 * Runs the real G-worker pipeline (triage → context → draft → judge, with the
 * real prompts) over the scripted inbox in packages/dashboard/demo/scenario.json,
 * using a MemoryStore and a fake Gmail, and writes
 * packages/dashboard/demo/fixtures.json for the dashboard's demo mode.
 *
 *   AI_PROVIDER=google AI_API_KEY=... AI_MODEL_FAST=... AI_MODEL_SMART=... \
 *     node scripts/record-demo.js [--date YYYY-MM-DD] [--out path]
 *
 *   node scripts/record-demo.js --placeholder   # no key: canned stand-in output, labelled as such
 *
 * Nothing leaves the machine except the model calls. The key is read from the
 * environment and never written or printed.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const DEMO_DIR = path.join(ROOT, 'packages/dashboard/demo');

function parseArgs(argv) {
  const args = { placeholder: false, out: path.join(DEMO_DIR, 'fixtures.json'), date: new Date().toISOString().slice(0, 10) };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--placeholder') args.placeholder = true;
    else if (arg === '--out') args.out = path.resolve(argv[++i]);
    else if (arg === '--date') args.date = argv[++i];
    else if (arg === '--help' || arg === '-h') args.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(args.date)) throw new Error('--date must be YYYY-MM-DD');
  return args;
}

/** The real BYOK client from the same env vars the worker reads; only what the recording needs is required. */
async function createRealAI(adkServices, telemetry) {
  const provider = process.env.AI_PROVIDER || 'google';
  const missing = [];
  if (!process.env.AI_API_KEY && provider !== 'openai-compatible') missing.push('AI_API_KEY');
  if (!process.env.AI_MODEL_FAST) missing.push('AI_MODEL_FAST');
  if (!process.env.AI_MODEL_SMART) missing.push('AI_MODEL_SMART');
  if (missing.length) throw new Error(`Set ${missing.join(', ')} to record (or pass --placeholder).`);
  const models = { fast: process.env.AI_MODEL_FAST, smart: process.env.AI_MODEL_SMART, fallback: process.env.AI_MODEL_FALLBACK };
  const ai = adkServices.createAIClient(
    { provider, apiKey: process.env.AI_API_KEY, baseUrl: process.env.AI_BASE_URL, models },
    { log: (line) => telemetry.push(line) },
  );
  return { ai, provider, models: { fast: models.fast, smart: models.smart } };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(2, 18).join('\n'));
    return;
  }

  // agents/gmail-worker/index.js starts its HTTP server and sync loop unless
  // NODE_ENV=test; the recording only needs its processEmail export.
  process.env.NODE_ENV = 'test';
  const worker = path.join(ROOT, 'agents/gmail-worker/lib');
  const { recordDemo } = await import(path.join(worker, 'demoRecorder.js'));

  const telemetry = [];
  let ai;
  let provider;
  let models;
  if (args.placeholder) {
    const { createPlaceholderAI } = await import(path.join(worker, 'demoPlaceholderAI.js'));
    ai = createPlaceholderAI();
    provider = 'placeholder';
    models = { fast: 'placeholder', smart: 'placeholder' };
  } else {
    const adkServices = await import('@plaintextops/adk/services');
    ({ ai, provider, models } = await createRealAI(adkServices, telemetry));
  }

  const scenario = JSON.parse(fs.readFileSync(path.join(DEMO_DIR, 'scenario.json'), 'utf8'));
  // The pipeline logs every step; keep the console to this script's own lines.
  const log = console.log;
  console.log = () => {};
  let fixtures;
  try {
    fixtures = await recordDemo({
      scenario,
      cabinetDir: path.join(DEMO_DIR, 'cabinet'),
      ai,
      models,
      provider,
      recordedAt: args.date,
      placeholder: args.placeholder,
      log: (line) => log(line),
    });
  } finally {
    console.log = log;
  }

  // A recording must never carry the key, whatever a model echoed back.
  const json = `${JSON.stringify(fixtures, null, 2)}\n`;
  if (process.env.AI_API_KEY && json.includes(process.env.AI_API_KEY)) {
    throw new Error('The fixtures contain the API key; nothing was written.');
  }
  fs.writeFileSync(args.out, json);

  const providerCalls = telemetry.filter((line) => line.includes('"successful_generation"')).length;
  const { recording, summary } = fixtures;
  console.log(`\nWrote ${path.relative(process.cwd(), args.out)}`);
  console.log(`Provider: ${recording.provider} · models: ${recording.models.fast} / ${recording.models.smart} · date: ${recording.recordedAt}`);
  console.log(`Model calls: ${recording.modelCalls} ${JSON.stringify(recording.modelCallsByOperation)}` + (args.placeholder ? '' : ` · provider generations: ${providerCalls}`));
  console.log(`Approx. tokens (chars / 4, prompt templates not counted): in ${recording.approxInputTokens}, out ${recording.approxOutputTokens}`);
  console.log(`Outcomes: ${summary.map((s) => `${s.role}=${s.action}`).join(', ')}`);
}

main().catch((err) => {
  console.error(`record-demo: ${err?.message || err}`);
  process.exitCode = 1;
});
