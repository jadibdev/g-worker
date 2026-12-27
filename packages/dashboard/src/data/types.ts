/**
 * The seam between the dashboard UI and its data (spec §7).
 *
 * Everything here is plain browser data, so a source can be backed by server
 * actions (`ServerDataSource`), by `localStorage` (the P8 demo) or by memory
 * (tests). Keep server types, `FormData` and `next/*` out of this file.
 */

export type ActivityId = string | number;

/** Inbound attachments on Amber cards are objects; a draft's outbound ones are file names. */
export type ActivityAttachment =
  | string
  | { filename: string; extractedText?: string | null; extractionFailed?: boolean };

export interface DashboardActivity {
  id: ActivityId;
  timestamp: string;
  category?: string;
  description?: string;
  type?: string;
  status?: string;
  threadId?: string;
  draftId?: string;
  sender?: string;
  subject?: string;
  body?: string;
  draftBody?: string;
  missingContext?: string;
  requirements?: string[];
  contextHistory?: string[];
  attachments?: ActivityAttachment[];
  isSent?: boolean;
  /** When Approve & Send ran. */
  sentAt?: string;
  /**
   * Answers the visitor can pick on an Amber card (the demo, which has
   * recorded what each one leads to). Other sources leave it out.
   */
  suggestedAnswers?: SuggestedAnswer[];
  /**
   * Pipeline trace (spec §6.3). `unknown` on purpose: stored traces may be
   * older, newer or partial, so read it only through `parseTrace`.
   */
  trace?: unknown;
}

export interface SuggestedAnswer {
  id: string;
  text: string;
}

export interface BusinessContext {
  businessName?: string;
  role?: string;
  industry?: string;
  businessDescription?: string;
  signOff?: string;
  keyInstructions?: string[];
  commonTopics?: string[];
  [key: string]: unknown;
}

/** The profile as Settings edits it: all text, lists with one item per line. */
export type ContextForm = Record<
  'businessName' | 'role' | 'industry' | 'businessDescription' | 'signOff' | 'commonTopics' | 'keyInstructions',
  string
>;

export interface DashboardClient {
  email?: string;
  /** Whether Gmail is connected, which is what the UI treats as signed in. */
  hasRefreshToken: boolean;
  workerActive?: boolean;
  isWorkerLive?: boolean;
  scanStatus?: string;
  scanProgress?: number;
  businessContext?: BusinessContext;
  tone?: string;
  emailsAnalyzed?: number;
  /** Hosted trial: drafts and Amber cards this account may have, and how many it has used. */
  emailAllowance?: number;
  emailsUsed?: number;
  /** Hosted trial: emails the AI may check in a day, and how many it has on `triageDay` (YYYY-MM-DD, UTC). */
  triageLimit?: number;
  emailsTriaged?: number;
  triageDay?: string;
  /** True only where the server enforces the allowance (hosted); self-hosted leaves it off. */
  allowanceEnforced?: boolean;
  /** True where Delete my data keeps an email fingerprint with the used counts (hosted). */
  keepsUsageFingerprint?: boolean;
  draftsCreated?: number;
  draftsSent?: number;
  /** Hosted: mark the emails G-worker handled as read. Off until the user says so. */
  markAsRead?: boolean;
  /** The one-time offer to turn that on was answered, or the setting was changed. */
  markReadOfferDismissed?: boolean;
  /** Only `getClient` returns these. */
  activities?: DashboardActivity[];
}

export interface CabinetItem {
  id: string;
  name: string;
  type?: string;
  size?: number;
  uploadedAt?: string;
  description?: string;
}

/** What one Scan & draft call did (`POST /api/scan`). */
export interface ScanBatchResult {
  /** `synced` ran a batch; `onboarded` ran the onboarding scan instead. The others did nothing: another call holds the account, the account can't be scanned, or the call failed. */
  status: 'synced' | 'onboarded' | 'busy' | 'skipped' | 'error';
  /** Emails handled in this call. */
  processed: number;
  /** How many of them got a draft, and how many a question for the user. */
  drafted?: number;
  questions?: number;
  failed: number;
  /** Emails left for another call. */
  deferred: number;
  /** Another call has nothing to do. */
  done: boolean;
  allowanceExhausted: boolean;
  /** Gmail's per-minute limit stopped the call early; call again in a minute. */
  rateLimited?: boolean;
  /** Why the call did nothing (`skipped`, `error`). */
  reason?: string;
}

/** `ok: false`: the data is temporarily unreadable, so the UI keeps what it has. */
export type ClientRead = { ok: true; client: DashboardClient | null } | { ok: false };

export interface CabinetUpload {
  file: File;
  description?: string;
  type?: string;
}

/** Cabinet changes report expected failures in the result instead of throwing. */
export type CabinetResult = { success: true; item?: CabinetItem } | { success: false; error: string };

/** Thrown by a source when the page is older than the backend and needs a reload. */
export class StaleAppError extends Error {
  constructor(cause: unknown) {
    super('A new version of the dashboard is available.', { cause });
    this.name = 'StaleAppError';
  }
}

export interface DashboardDataSource {
  /**
   * True when data can change without `subscribe` firing (a worker writes to
   * the database), so the UI polls. False for a source that owns its data.
   */
  readonly polled: boolean;

  /**
   * Calls `onChange` once every mutation has settled, whether it succeeded or
   * failed, and whenever else the source knows its data changed. `disconnect`
   * may skip it, because the page navigates away. Returns an unsubscribe function.
   */
  subscribe(onChange: () => void): () => void;

  /** The client with its activities. `client: null` means signed out. */
  getClient(): Promise<ClientRead>;
  /** The client without its activities. `null` means signed out. */
  getClientMeta(): Promise<DashboardClient | null>;
  getCabinetItems(): Promise<CabinetItem[]>;

  setWorkerActive(active: boolean): Promise<void>;
  setTone(tone: string): Promise<void>;
  /** Hosted only: sources without it (the demo) hide the setting and the offer. */
  setMarkAsRead?(on: boolean): Promise<void>;
  saveBusinessContext(form: Partial<ContextForm>): Promise<void>;
  /** Disconnects Gmail and signs out. */
  disconnect(): Promise<void>;

  /** Answers an Amber card. */
  submitContext(activityId: ActivityId, answer: string, fileIds?: string[]): Promise<void>;
  submitPositiveFeedback(activityId: ActivityId): Promise<void>;
  submitCorrection(activityId: ActivityId, correction: string): Promise<void>;
  approveAndSendDraft(activityId: ActivityId, updatedBody?: string): Promise<void>;

  uploadToCabinet(upload: CabinetUpload): Promise<CabinetResult>;
  removeFromCabinet(fileId: string): Promise<CabinetResult>;

  /** One batch of Scan & draft. Sources without a mailbox (the demo) leave it out, which hides the button. */
  scanAndDraft?(): Promise<ScanBatchResult>;

  /** Restores the initial data. Only sources that own their data (the demo) have it. */
  reset?(): Promise<void>;
  /** Deletes the account's data and revokes the Google grant; `confirmation` is the word DELETE. Server source only. */
  deleteMyData?(confirmation: string): Promise<void>;
}
