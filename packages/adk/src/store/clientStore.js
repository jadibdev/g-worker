import { Firestore } from '@google-cloud/firestore';

export class ClientStore {
  constructor() {
    this.db = new Firestore();
    this.collection = this.db.collection('clients');
  }

  async getClient(userId) {
    try {
      const doc = await this.collection.doc(userId).get();
      if (!doc.exists) return null;
      
      const data = doc.data();
      
      // For compatibility with existing code that expects arrays in the main object,
      // we fetch them from subcollections.
      const activitiesSnapshot = await this.collection.doc(userId).collection('activities')
        .orderBy('timestamp', 'desc').limit(50).get();
      const processedSnapshot = await this.collection.doc(userId).collection('processedMessages').get();
      const draftsSnapshot = await this.collection.doc(userId).collection('pendingDrafts').get();
      const contactsSnapshot = await this.collection.doc(userId).collection('contacts').get();

      return {
        ...data,
        activities: activitiesSnapshot.docs.map(d => ({ id: d.id, ...d.data() })),
        processedMessageIds: processedSnapshot.docs.map(d => d.id),
        pendingDrafts: draftsSnapshot.docs.map(d => ({ id: d.id, ...d.data() })),
        contacts: contactsSnapshot.docs.reduce((acc, d) => ({ ...acc, [d.id]: d.data() }), {})
      };
    } catch (err) {
      console.error(`[ClientStore] Error getting client ${userId}:`, err.message);
      return null;
    }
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
      console.error(`[ClientStore] Error saving client ${userId}:`, err.message);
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
      await this.collection.doc(userId).collection('activities').doc(id).set({
        timestamp: new Date().toISOString(),
        ...activity
      });
    } catch (err) {
      console.error(`[ClientStore] Error logging activity:`, err.message);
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

  async listClients() {
    try {
      const snapshot = await this.collection.get();
      return snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    } catch (err) {
      console.error(`[ClientStore] Error listing clients:`, err.message);
      return [];
    }
  }

  /**
   * Helper to read raw data for admin panel etc.
   * Matches old API but backed by Firestore
   */
  async _readData() {
    const clients = await this.listClients();
    return clients.reduce((acc, c) => ({ ...acc, [c.id]: c }), {});
  }
}
