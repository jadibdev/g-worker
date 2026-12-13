/**
 * Records the public demo's fixtures (spec §7): runs the real pipeline
 * (`processEmail`: triage → context → draft → judge → decision, with the real
 * prompts) over the scripted inbox in packages/dashboard/demo/scenario.json,
 * on a `MemoryStore` and a fake Gmail, and returns the fixtures the dashboard's
 * `DemoDataSource` plays back.
 *
 * Amber cards: each suggested answer goes through `ContextGuard.processResponse`,
 * the same call the dashboard's "Answer G-worker" makes, and its outcome (a
 * draft, or a follow-up question) is recorded with its own trace. The
 * dashboard also generalizes the answer into a learned rule; that call doesn't
 * change the redraft, so the recording skips it.
 *
 * Deterministic apart from the model's output and its timings: ids, thread ids,
 * timestamps and order come from the scenario, calls run one at a time, and
 * the date is passed in. Never reads or writes a key: the caller builds `ai`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { ContextGuard } from '@plaintextops/adk';
import { MemoryStore } from '@plaintextops/adk/services';
import { TraceRecorder } from './pipelineTrace.js';

export const FIXTURES_VERSION = 1;

/** Fields a dashboard card reads (`DashboardActivity`), in a stable order. */
const ACTIVITY_FIELDS = [
  'id',
  'timestamp',
  'category',
  'type',
  'status',
  'description',
  'threadId',
  'emailId',
  'draftId',
  'sender',
  'subject',
  'body',
  'draftBody',
  'missingContext',
  'requirements',
  'contextHistory',
  'attachments',
  'trace',
];

const MODEL_METHODS = new Set([
  'triageEmail',
  'draftEmailWithContext',
  'evaluateDraft',
  'generalizeRule',
  'inferBusinessContext',
  'ocrDocument',
]);

function pickActivity(activity) {
  const out = {};
  for (const key of ACTIVITY_FIELDS) {
    const value = activity[key];
    if (value === undefined || value === null) continue;
    if (Array.isArray(value) && value.length === 0 && key !== 'attachments') continue;
    out[key] = value instanceof Date ? value.toISOString() : value;
  }
  return out;
}

/** Counts model calls and the characters going in and out (a rough token estimate: chars / 4). */
export function meterModel(ai) {
  const stats = { calls: 0, byOperation: {}, inputChars: 0, outputChars: 0 };
  const metered = new Proxy(ai, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (typeof value !== 'function' || !MODEL_METHODS.has(prop)) return value;
      return async (...args) => {
        stats.calls += 1;
        stats.byOperation[prop] = (stats.byOperation[prop] || 0) + 1;
        stats.inputChars += args.reduce((n, a) => n + (typeof a === 'string' ? a.length : JSON.stringify(a ?? '').length), 0);
        const result = await value.apply(target, args);
        stats.outputChars += typeof result === 'string' ? result.length : JSON.stringify(result ?? '').length;
        return result;
      };
    },
  });
  return { ai: metered, stats };
}

/** Just enough Gmail for `processEmail`: nothing leaves the process. */
export function createRecordingGmail() {
  const drafts = new Map();
  let next = 1;
  return {
    drafts,
    users: {
      messages: { modify: async () => ({ data: {} }) },
      drafts: {
        create: async ({ requestBody }) => {
          const id = `demo-draft-${next++}`;
          const draft = { id, message: { id: `${id}-msg`, threadId: requestBody.message.threadId } };
          drafts.set(id, { ...draft, raw: requestBody.message.raw });
          return { data: draft };
        },
        get: async ({ id }) => {
          if (!drafts.has(id)) throw Object.assign(new Error('Not found'), { code: 404 });
          return { data: drafts.get(id) };
        },
        list: async () => ({ data: { drafts: [...drafts.values()].map(({ id, message }) => ({ id, message })) } }),
      },
      threads: { get: async () => ({ data: { messages: [] } }) },
    },
  };
}

/** A Cabinet backed by the demo's fixture folder; reads only, writes nothing. */
function createFixtureCabinet(cabinetDir) {
  return {
    downloadFile: async (_userId, storageName) => fs.readFileSync(path.join(cabinetDir, path.basename(storageName))),
    uploadInboundAttachment: async () => {},
  };
}

/** The Gmail message resource `processEmail` reads. */
export function toGmailMessage(email) {
  return {
    id: email.id,
    threadId: threadIdFor(email),
    snippet: email.body.slice(0, 120),
    labelIds: ['INBOX', 'UNREAD'],
    payload: {
      mimeType: 'text/plain',
      headers: [
        { name: 'From', value: email.from },
        { name: 'To', value: 'office@oasis-heating.example' },
        { name: 'Subject', value: email.subject },
        { name: 'Date', value: new Date(email.receivedAt).toUTCString() },
        { name: 'Message-ID', value: `<${email.id}@mail.example.com>` },
      ],
      body: { data: Buffer.from(email.body, 'utf8').toString('base64') },
    },
  };
}

const threadIdFor = (email) => `thread-${email.id}`;

/** When the card appeared: a minute and a half after the email, so the feed order follows the script. */
const cardTime = (email, offsetSeconds = 90) => new Date(new Date(email.receivedAt).getTime() + offsetSeconds * 1000).toISOString();

/**
 * @param {object} options
 * @param {object} options.scenario   packages/dashboard/demo/scenario.json
 * @param {string} options.cabinetDir packages/dashboard/demo/cabinet
 * @param {object} options.ai         an `AIClient` (real or placeholder)
 * @param {{ fast: string, smart: string }} options.models
 * @param {string} options.provider
 * @param {string} options.recordedAt YYYY-MM-DD
 * @param {boolean} [options.placeholder] true for canned output that is not a recording
 * @param {(line: string) => void} [options.log]
 */
export async function recordDemo({ scenario, cabinetDir, ai, models, provider, recordedAt, placeholder = false, log = () => {} }) {
  const { persona } = scenario;
  const userId = persona.userId;
  const store = new MemoryStore();
  const cabinet = createFixtureCabinet(cabinetDir);
  const gmail = createRecordingGmail();
  const { ai: meteredAI, stats } = meterModel(ai);

  const uploadedAt = new Date(`${scenario.emails[0].receivedAt.slice(0, 10)}T08:00:00.000Z`);
  await store.saveClient(userId, {
    email: persona.email,
    name: persona.name,
    status: 'approved',
    workerActive: true,
    tone: persona.tone,
    businessContext: persona.businessContext,
    cabinet: scenario.cabinet.map((f) => f.id),
    learnedRules: [],
  });
  const cabinetItems = [];
  for (const file of scenario.cabinet) {
    const text = fs.readFileSync(path.join(cabinetDir, file.file), 'utf8');
    const item = { id: file.id, name: file.file, storageName: file.file, type: file.type, size: Buffer.byteLength(text), uploadedAt, description: file.description };
    await store.addFileToRegistry(userId, { ...item, contentExcerpt: text });
    cabinetItems.push({ ...item, uploadedAt: uploadedAt.toISOString() });
  }

  const deps = { store, gmail, gemini: meteredAI, cabinet, models };
  const summary = [];
  const ignored = [];

  for (const email of scenario.emails) {
    log(`Running the pipeline on "${email.subject}" (${email.role})`);
    const client = { id: userId, ...(await store.getClientFull(userId)) };
    const result = await processEmail(toGmailMessage(email), client, deps);
    summary.push({ emailId: email.id, role: email.role, action: result?.action ?? 'skipped' });
    log(`  -> ${result?.action ?? 'skipped'}`);
    // The worker stores no card for an ignored email. The demo shows one, so
    // visitors can open the trace that explains why it was ignored.
    if (result?.action === 'ignore' && result.trace) {
      const triage = result.trace.steps.find((s) => s.kind === 'triage')?.output ?? {};
      ignored.push({
        id: `ignored_${threadIdFor(email)}_${email.id}`,
        category: (triage.category || 'IGNORED').toUpperCase(),
        description: `Ignored "${email.subject}"`,
        threadId: threadIdFor(email),
        emailId: email.id,
        sender: email.from,
        subject: email.subject,
        body: email.body,
        trace: result.trace,
      });
    }
  }

  const final = await store.getClientFull(userId);
  const byEmail = new Map(scenario.emails.map((e) => [e.id, e]));
  const activities = [...final.activities, ...ignored]
    .map((a) => ({ ...a, timestamp: cardTime(byEmail.get(a.emailId)) }))
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
    .map(pickActivity);

  // Each suggested answer to an Amber card, through the dashboard's ContextGuard call.
  const amberAnswers = {};
  for (const email of scenario.emails.filter((e) => e.suggestedAnswers?.length)) {
    const amber = final.activities.find((a) => a.emailId === email.id && a.type === 'context_needed');
    if (!amber) {
      log(`  ! "${email.subject}" did not become an Amber card, so its suggested answers were not recorded.`);
      continue;
    }
    const answers = [];
    for (const [index, answer] of email.suggestedAnswers.entries()) {
      log(`Answering "${email.subject}" with "${answer.id}"`);
      const client = { id: userId, ...(await store.getClientFull(userId)) };
      const recorder = new TraceRecorder(models);
      const contextFiles = (await store.getFilesFromRegistry(userId, client.cabinet || [])).map((f) => f.name);
      recorder.context(undefined, { cabinetFiles: contextFiles, rulesApplied: (client.learnedRules || []).length, promptChars: undefined });
      const guard = new ContextGuard(meteredAI, store, cabinet);
      const { result: validation, ms } = await TraceRecorder.time(() => guard.processResponse(client, amber, answer.text, []));
      const analysis = validation.analysis || {};
      recorder.draft(ms, analysis);
      const when = cardTime(email, 3600 + index);

      let outcome;
      if (validation.isComplete && analysis.draftResponse) {
        recorder.decision('draft', 'Your answer covered what was missing, so G-worker drafted the reply.');
        const attachments = (analysis.attachment_uuids || [])
          .filter((id) => (client.cabinet || []).includes(id))
          .map((id) => cabinetItems.find((f) => f.id === id)?.name)
          .filter(Boolean);
        outcome = {
          action: 'draft',
          activity: pickActivity({
            id: `draft_${amber.threadId}_${answer.id}`,
            timestamp: when,
            category: amber.category,
            description: `Draft created for "${amber.subject}" (Context applied)`,
            threadId: amber.threadId,
            emailId: amber.emailId,
            draftId: `demo-draft-${answer.id}`,
            sender: amber.sender,
            subject: amber.subject,
            body: amber.body,
            draftBody: analysis.draftResponse,
            contextHistory: [answer.text],
            attachments,
            trace: recorder.toJSON(),
          }),
        };
      } else {
        recorder.decision('amber', 'Something is still missing, so G-worker asked a follow-up question.');
        outcome = {
          action: 'amber',
          activity: pickActivity({
            ...amber,
            timestamp: when,
            contextHistory: [...(amber.contextHistory || []), answer.text],
            missingContext: analysis.missingContext || amber.missingContext,
            requirements: validation.remaining,
            draftBody: analysis.draftResponse || amber.draftBody,
            trace: recorder.toJSON(),
          }),
        };
      }
      log(`  -> ${outcome.action}`);
      answers.push({ id: answer.id, text: answer.text, outcome });
    }
    amberAnswers[amber.id] = answers;
  }

  return {
    version: FIXTURES_VERSION,
    placeholder,
    notice: placeholder
      ? 'Placeholder, not a recorded run: hand-written stand-in output so the demo can be built and tested without a model key. Re-record with scripts/record-demo.js.'
      : 'Recorded run of the real G-worker pipeline over a fictional inbox. Every company, person and document is fictional.',
    recording: {
      provider,
      models: { fast: models.fast, smart: models.smart },
      recordedAt,
      modelCalls: stats.calls,
      modelCallsByOperation: stats.byOperation,
      approxInputTokens: Math.round(stats.inputChars / 4),
      approxOutputTokens: Math.round(stats.outputChars / 4),
      script: 'scripts/record-demo.js',
    },
    client: {
      email: persona.email,
      name: persona.name,
      tone: persona.tone,
      workerActive: true,
      businessContext: persona.businessContext,
      emailsAnalyzed: final.emailsAnalyzed ?? 0,
      draftsCreated: final.draftsCreated ?? 0,
      draftsSent: 0,
    },
    cabinet: cabinetItems.map(({ storageName: _storageName, ...item }) => item),
    activities,
    amberAnswers,
    summary,
  };
}

// Imported lazily: index.js starts the HTTP server and sync loop unless NODE_ENV=test,
// and the CLI sets that before the first call (see scripts/record-demo.js).
let processEmailFn;
async function processEmail(...args) {
  processEmailFn ??= (await import('../index.js')).processEmail;
  return processEmailFn(...args);
}
