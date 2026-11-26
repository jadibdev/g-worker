import { Firestore } from '@google-cloud/firestore';

export class ClientStore {
  // --- File Registry & Migration Methods ---
  
  async addFileToRegistry(userId, fileMetadata) {
    try {
      if (!fileMetadata || !fileMetadata.id) return;
      await this.collection.doc(userId).collection('files').doc(fileMetadata.id).set(fileMetadata, { merge: true });
    } catch (err) {
      console.error(`[ClientStore] Error adding file to registry ${userId}:`, err);
    }
  }

  async getFileFromRegistry(userId, fileId) {
    try {
      const doc = await this.collection.doc(userId).collection('files').doc(fileId).get();
      return doc.exists ? doc.data() : null;
    } catch (err) {
      console.error(`[ClientStore] Error getting file from registry ${userId}:`, err);
      return null;
    }
  }

  async getFilesFromRegistry(userId, fileIds) {
    if (!fileIds || !fileIds.length) return [];
    try {
      const promises = fileIds.map(id => this.getFileFromRegistry(userId, id));
      const results = await Promise.all(promises);
      return results.filter(f => f !== null);
    } catch (err) {
      console.error(`[ClientStore] Error getting files from registry ${userId}:`, err);
      return [];
    }
  }

  async hardDeleteFileFromRegistry(userId, fileId) {
    try {
      await this.collection.doc(userId).collection('files').doc(fileId).delete();
    } catch (err) {
      console.error(`[ClientStore] Error hard deleting file ${userId}:`, err);
    }
  }

  async _migrateLegacyCabinet(userId, data) {
    if (!data || !Array.isArray(data.cabinet)) return data;
    
    // Check if first element is an object with an 'id' instead of a string
    const isLegacy = data.cabinet.length > 0 && typeof data.cabinet[0] === 'object' && data.cabinet[0] !== null;
    if (!isLegacy) return data;
    
    console.log(`[ClientStore] Migrating legacy cabinet for ${userId}`);
    const newCabinetIds = [];
    for (const fileObj of data.cabinet) {
      if (!fileObj.id) continue;
      const fileId = fileObj.id;
      await this.addFileToRegistry(userId, fileObj);
      newCabinetIds.push(fileId);
    }
    
    data.cabinet = newCabinetIds;
    await this.collection.doc(userId).update({ cabinet: newCabinetIds });
    return data;
  }

  /**
   * @param {{ projectId?: string, keyFilename?: string }} [options] Passed in by
   *   `createServices`; the env fallback is kept for the one-off scripts and tests.
   */
  constructor({
    projectId = process.env.GOOGLE_CLOUD_PROJECT,
    keyFilename = process.env.GOOGLE_APPLICATION_CREDENTIALS,
  } = {}) {
    // Force REST mode in both local and production serverless environments.
    // gRPC can cause connection hangs in Next.js Server Actions on Cloud Run.
    this.db = new Firestore({
      projectId,
      keyFilename,
      preferRest: true
    });
    this.collection = this.db.collection('clients');
  }

  /**
   * Reads ONLY the root document metadata
   */
  async getClientMeta(userId) {
    try {
      const doc = await this.collection.doc(userId).get();
      return doc.exists ? await this._migrateLegacyCabinet(userId, doc.data()) : null;
    } catch (err) {
      console.error(`[ClientStore] Error:`, err);
      return null;
    }
  }

  /**
   * Reads root doc + top 50 activities (Optimized for Dashboard)
   */
  async getClientWithActivities(userId) {
    try {
      const docRef = this.collection.doc(userId);
      const [doc, activitiesSnapshot] = await Promise.all([
        docRef.get(),
        docRef.collection('activities').orderBy('timestamp', 'desc').limit(50).get()
      ]);

      if (!doc.exists) return null;
      
      const data = await this._migrateLegacyCabinet(userId, doc.data());
      return {
        ...data,
        id: doc.id,
        activities: activitiesSnapshot.docs.map(d => ({ id: d.id, ...d.data() }))
      };
    } catch (err) {
      console.error(`[ClientStore] Error getting client with activities ${userId}:`, err);
      return null;
    }
  }

  /**
   * Reads root doc + all subcollections (For Worker Loop)
   */
  async getClientFull(userId) {
    try {
      const docRef = this.collection.doc(userId);
      const [doc, activitiesSnapshot, processedSnapshot, draftsSnapshot, contactsSnapshot] = await Promise.all([
        docRef.get(),
        docRef.collection('activities').orderBy('timestamp', 'desc').limit(50).get(),
        docRef.collection('processedMessages').get(),
        docRef.collection('pendingDrafts').get(),
        docRef.collection('contacts').get()
      ]);

      if (!doc.exists) return null;
      
      const data = await this._migrateLegacyCabinet(userId, doc.data());
      
      return {
        ...data,
        id: doc.id,
        activities: activitiesSnapshot.docs.map(d => ({ id: d.id, ...d.data() })),
        processedMessageIds: processedSnapshot.docs.map(d => d.id),
        pendingDrafts: draftsSnapshot.docs.map(d => ({ id: d.id, ...d.data() })),
        contacts: contactsSnapshot.docs.reduce((acc, d) => ({ ...acc, [d.id]: d.data() }), {})
      };
    } catch (err) {
      console.error(`[ClientStore] Error getting full client ${userId}:`, err);
      return null;
    }
  }

  /**
   * Compatibility wrapper - Defaults to FULL to avoid breaking old callers
   */
  async getClient(userId) {
    return this.getClientFull(userId);
  }

  async saveClient(userId, clientData) {
    try {
      const { activities, processedMessageIds, pendingDrafts, contacts, ...meta } = clientData;
      
      // Update main document
      await this.collection.doc(userId).set({
        ...meta,
        updatedAt: new Date().toISOString()
      }, { merge: true });

      // Handle subcollections if provided
      if (activities) {
        for (const act of activities) {
          const id = act.id?.toString() || Date.now().toString();
          await this.collection.doc(userId).collection('activities').doc(id).set(act, { merge: true });
        }
      }
      
      if (processedMessageIds) {
        for (const id of processedMessageIds) {
          await this.collection.doc(userId).collection('processedMessages').doc(id).set({ processedAt: new Date().toISOString() });
        }
      }

      if (pendingDrafts) {
        for (const draft of pendingDrafts) {
          const id = draft.draftId || Date.now().toString();
          await this.collection.doc(userId).collection('pendingDrafts').doc(id).set(draft, { merge: true });
        }
      }

      if (contacts) {
        for (const [email, contactData] of Object.entries(contacts)) {
          await this.collection.doc(userId).collection('contacts').doc(email).set(contactData, { merge: true });
        }
      }
    } catch (err) {
      console.error(`[ClientStore] Error saving client ${userId}:`, err);
    }
  }

  async deleteActivity(userId, activityId) {
    try {
      await this.collection.doc(userId).collection('activities').doc(activityId.toString()).delete();
    } catch (err) {
      console.error(`[ClientStore] Error deleting activity:`, err.message);
    }
  }

  async deletePendingDraft(userId, draftId) {
    try {
      await this.collection.doc(userId).collection('pendingDrafts').doc(draftId).delete();
    } catch (err) {
      console.error(`[ClientStore] Error deleting pending draft:`, err.message);
    }
  }

  async recordProcessedMessage(userId, messageId) {
    try {
      await this.collection.doc(userId).collection('processedMessages').doc(messageId).set({
        processedAt: new Date().toISOString()
      });
    } catch (err) {
      console.error(`[ClientStore] Error recording message ${messageId}:`, err.message);
    }
  }

  async acquireMessageLock(userId, messageId) {
    try {
      const docRef = this.collection.doc(userId).collection('processedMessages').doc(messageId);
      return await this.db.runTransaction(async (t) => {
        const doc = await t.get(docRef);
        if (doc.exists) {
          return false; // Already processed/locked
        }
        t.set(docRef, { processedAt: new Date().toISOString() });
        return true; // Successfully acquired lock
      });
    } catch (err) {
      console.error(`[ClientStore] Error acquiring lock for message ${messageId}:`, err.message);
      return false; // Fail safe to prevent duplicates
    }
  }

  async incrementAnalytics(userId, field) {
    try {
      const increment = Firestore.FieldValue.increment(1);
      await this.collection.doc(userId).update({
        [field]: increment,
        updatedAt: new Date().toISOString()
      });
    } catch (err) {
      console.error(`[ClientStore] Error incrementing ${field}:`, err.message);
    }
  }

  async logActivity(userId, activity) {
    try {
      const id = activity.id?.toString() || Date.now().toString();
      
      // Strip undefined values to prevent Firestore from dropping fields or throwing errors
      const cleanActivity = {};
      for (const key of Object.keys(activity)) {
        if (activity[key] !== undefined) {
          cleanActivity[key] = activity[key];
        }
      }

      await this.collection.doc(userId).collection('activities').doc(id).set({
        timestamp: new Date().toISOString(),
        ...cleanActivity
      });
    } catch (err) {
      console.error(`[ClientStore] Error logging activity:`, err.message);
    }
  }

  async addActivity(userId, activity) {
    return this.logActivity(userId, activity);
  }

  async addProcessedMessage(userId, messageId) {
    return this.recordProcessedMessage(userId, messageId);
  }

  async addPendingDraft(userId, draft) {
    try {
      const id = draft.draftId || Date.now().toString();
      await this.collection.doc(userId).collection('pendingDrafts').doc(id).set(draft, { merge: true });
    } catch (err) {
      console.error(`[ClientStore] Error adding pending draft:`, err.message);
    }
  }

  async deleteClient(userId) {
    try {
      await this.collection.doc(userId).delete();
    } catch (err) {
      console.error(`[ClientStore] Error deleting client ${userId}:`, err.message);
    }
  }

  async updateHeartbeat(userId) {
    try {
      await this.collection.doc(userId).update({
        lastHeartbeat: new Date().toISOString()
      });
    } catch (err) {
      console.error(`[ClientStore] Error updating heartbeat:`, err.message);
    }
  }

  /**
   * For worker: only active clients with tokens and approved status
   */
  async getActiveClients() {
    try {
      const snapshot = await this.collection
        .where('workerActive', '==', true)
        .where('refreshToken', '!=', null)
        .get();
      const clients = snapshot.docs
        .map(doc => ({ id: doc.id, ...doc.data() }))
        .filter(c => c.status === 'approved' || c.status === 'hired');
      return await Promise.all(clients.map(c => this._migrateLegacyCabinet(c.id, c)));
    } catch (err) {
      console.error(`[ClientStore] Error listing active clients:`, err.message);
      return [];
    }
  }

  /**
   * For admin: only pending requests
   */
  async getPendingClients() {
    try {
      const snapshot = await this.collection
        .where('status', '==', 'pending_approval')
        .get();
      const clients = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      return await Promise.all(clients.map(c => this._migrateLegacyCabinet(c.id, c)));
    } catch (err) {
      console.error(`[ClientStore] Error listing pending clients:`, err.message);
      return [];
    }
  }

  async listClients() {
    try {
      const snapshot = await this.collection.get();
      const clients = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      return await Promise.all(clients.map(c => this._migrateLegacyCabinet(c.id, c)));
    } catch (err) {
      console.error(`[ClientStore] Error listing clients:`, err.message);
      return [];
    }
  }

  async getClientByStripeCustomerId(customerId) {
    try {
      const snapshot = await this.collection
        .where('stripeCustomerId', '==', customerId)
        .limit(1)
        .get();
      if (snapshot.empty) return null;
      const doc = snapshot.docs[0];
      return await this._migrateLegacyCabinet(doc.id, { id: doc.id, ...doc.data() });
    } catch (err) {
      console.error(`[ClientStore] Error finding client by Stripe ID:`, err.message);
      return null;
    }
  }

  async updateWatchStatus(userId, historyId, expirationTimestamp) {
    try {
      await this.collection.doc(userId).set({
        historyId: historyId ? historyId.toString() : null,
        watchExpiration: expirationTimestamp,
        updatedAt: new Date().toISOString()
      }, { merge: true });
    } catch (err) {
      console.error(`[ClientStore] Error updating watch status for ${userId}:`, err.message);
    }
  }

  async getClientsForWatchRenewal(thresholdMs = 48 * 60 * 60 * 1000) {
    try {
      const now = Date.now();
      const activeClients = await this.getActiveClients();
      return activeClients.filter(c => {
        if (!c.watchExpiration) return true;
        return (new Date(c.watchExpiration).getTime() - now) < thresholdMs;
      });
    } catch (err) {
      console.error(`[ClientStore] Error getting watch renewal clients:`, err.message);
      return [];
    }
  }

  async _readData() {
    const clients = await this.listClients();
    return clients.reduce((acc, c) => ({ ...acc, [c.id]: c }), {});
  }
}


