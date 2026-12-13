import type { BusinessContext, CabinetItem, DashboardActivity } from './types';

/**
 * The recorded demo run that `scripts/record-demo.js` writes to
 * `demo/fixtures.json` (spec §7). Plain JSON; `DemoDataSource` plays it back.
 */
export interface DemoFixtures {
  version: 1;
  /** True for hand-written stand-in output; the demo then says it is not a recording. */
  placeholder: boolean;
  notice: string;
  recording: {
    provider: string;
    models: { fast: string; smart: string };
    /** YYYY-MM-DD */
    recordedAt: string;
    modelCalls?: number;
  };
  client: {
    email: string;
    name?: string;
    tone?: string;
    workerActive?: boolean;
    businessContext?: BusinessContext;
    emailsAnalyzed?: number;
    draftsCreated?: number;
    draftsSent?: number;
  };
  cabinet: CabinetItem[];
  /** Newest first, as the pipeline left them. */
  activities: DashboardActivity[];
  /** Per Amber card: each suggested answer and the card it was recorded to turn into. */
  amberAnswers: Record<string, DemoAnswer[]>;
}

export interface DemoAnswer {
  id: string;
  text: string;
  outcome: {
    /** `draft`: the card becomes a draft. `amber`: G-worker asks a follow-up. */
    action: 'draft' | 'amber';
    activity: DashboardActivity;
  };
}

/** "Recorded run · <model> · <date>", or a plain warning for placeholder data. */
export function demoRunLabel(fixtures: DemoFixtures): string {
  if (fixtures.placeholder) return 'Placeholder data · not a recorded run';
  const { fast, smart } = fixtures.recording.models;
  const model = fast === smart ? smart : `${smart} (drafts) + ${fast} (triage)`;
  return `Recorded run · ${model} · ${fixtures.recording.recordedAt}`;
}
