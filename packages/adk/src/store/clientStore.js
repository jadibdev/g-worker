import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Robustly find the monorepo root to ensure Dashboard and Worker share the same clients.json
function findDataDir() {
  // Use the absolute path to the data folder to prevent split-brain issues in monorepos
  // This is the absolute path on the user's system
  const ABSOLUTE_ROOT = 'C:\\Projects\\ai-service';
  return path.join(ABSOLUTE_ROOT, 'packages', 'dashboard', 'data');
}

const DATA_DIR = findDataDir();
const DATA_FILE = path.join(DATA_DIR, 'clients.json');

export class ClientStore {
  async _ensureFile() {
    try {
      await fs.mkdir(DATA_DIR, { recursive: true });
      await fs.access(DATA_FILE);
    } catch {
      await fs.writeFile(DATA_FILE, JSON.stringify({}), 'utf-8');
    }
  }

  async _readData() {
    await this._ensureFile();
    const data = await fs.readFile(DATA_FILE, 'utf-8');
    return JSON.parse(data);
  }

  async _writeData(data) {
    await this._ensureFile();
    await fs.writeFile(DATA_FILE, JSON.stringify(data, null, 2), 'utf-8');
  }

  async getClient(userId) {
    const data = await this._readData();
    return data[userId] || null;
  }

  async saveClient(userId, clientData) {
    const data = await this._readData();
    const existing = data[userId] || {
      processedMessageIds: [],
      emailsAnalyzed: 0,
      draftsCreated: 0,
      draftsSent: 0,
      pendingDrafts: [], 
      activities: [],
      cabinet: [],
      workerActive: true,
      tone: 'Professional & Warm',
      categories: { lead: true, support: true, inquiry: true, newsletter: false, internal: false, spam: false }
    };
    data[userId] = { ...existing, ...clientData, updatedAt: new Date().toISOString() };
    await this._writeData(data);
  }

  async recordProcessedMessage(userId, messageId) {
    const data = await this._readData();
    if (!data[userId]) return;
    const processed = data[userId].processedMessageIds || [];
    if (!processed.includes(messageId)) {
      processed.push(messageId);
      data[userId].processedMessageIds = processed;
      await this._writeData(data);
    }
  }

  async incrementAnalytics(userId, field) {
    const data = await this._readData();
    if (!data[userId]) return;
    data[userId][field] = (data[userId][field] || 0) + 1;
    await this._writeData(data);
  }

  async logActivity(userId, activity) {
    const data = await this._readData();
    if (!data[userId]) return;
    const activities = data[userId].activities || [];
    activities.unshift({
      id: Date.now(),
      timestamp: new Date().toISOString(),
      ...activity
    });
    data[userId].activities = activities.slice(0, 50); 
    await this._writeData(data);
  }

  async deleteClient(userId) {
    const data = await this._readData();
    if (data[userId]) {
      delete data[userId];
      await this._writeData(data);
    }
  }

  async updateHeartbeat(userId) {
    const data = await this._readData();
    if (!data[userId]) return;
    data[userId].lastHeartbeat = new Date().toISOString();
    await this._writeData(data);
  }

  async listClients() {
    const data = await this._readData();
    return Object.values(data);
  }
}
