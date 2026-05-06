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
    data[userId] = { ...data[userId], ...clientData, updatedAt: new Date().toISOString() };
    await this._writeData(data);
  }

  async deleteClient(userId) {
    const data = await this._readData();
    if (data[userId]) {
      delete data[userId];
      await this._writeData(data);
    }
  }

  async listClients() {
    const data = await this._readData();
    return Object.values(data);
  }
}
