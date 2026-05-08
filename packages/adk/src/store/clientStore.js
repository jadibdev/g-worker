import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ADK is in packages/adk/src/store/clientStore.js
// Monorepo root is 4 levels up: __dirname/../../../../
const DATA_DIR = path.resolve(__dirname, '../../../../packages/dashboard/data');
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
      activities: [],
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
    data[userId].activities = activities.slice(0, 50); // Keep last 50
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
