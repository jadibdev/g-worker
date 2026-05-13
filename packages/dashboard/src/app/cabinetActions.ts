'use server';

import { ClientStore, CabinetStore } from '@plaintextops/adk';
import { revalidatePath } from 'next/cache';

const MOCK_USER_ID = "default-user";
const store = new ClientStore();
const cabinet = new CabinetStore();

/**
 * Upload a file to the Cabinet
 */
export async function uploadToCabinet(formData: FormData) {
  const file = formData.get('file') as File;
  const description = formData.get('description') as string;
  const type = formData.get('type') as string || 'Other';

  if (!file) {
    return { error: "No file provided" };
  }

  try {
    const client = await store.getClient(MOCK_USER_ID);
    if (!client) return { error: "Client not found" };

    const timestamp = Date.now();
    const safeName = file.name.replace(/[^a-z0-9.]/gi, '_').toLowerCase();
    const storageName = `${timestamp}_${safeName}`;
    
    const bytes = await file.arrayBuffer();
    const buffer = Buffer.from(bytes);
    
    // Upload to GCS
    await cabinet.ensureBucket();
    const uploadRes = await cabinet.uploadFile(MOCK_USER_ID, storageName, buffer, file.type);
    
    if (uploadRes.error) {
      throw new Error(uploadRes.error);
    }

    const cabinetItem = {
      id: `file_${timestamp}`,
      name: file.name,
      storageName,
      type,
      size: file.size,
      uploadedAt: new Date().toISOString(),
      description: description || ""
    };

    const currentCabinet = client.cabinet || [];
    currentCabinet.push(cabinetItem);
    await store.saveClient(MOCK_USER_ID, { cabinet: currentCabinet });

    revalidatePath('/');
    return { success: true, item: cabinetItem };
  } catch (err: any) {
    console.error("[uploadToCabinet] Error:", err.message);
    return { error: "Failed to upload file to Cabinet." };
  }
}

/**
 * Remove a file from the Cabinet
 */
export async function removeFromCabinet(fileId: string) {
  try {
    const client = await store.getClient(MOCK_USER_ID);
    if (!client) return { error: "Client not found" };

    const currentCabinet = client.cabinet || [];
    const item = currentCabinet.find((i: any) => i.id === fileId);

    if (!item) {
      return { error: "File not found in Cabinet." };
    }

    // Remove from GCS
    await cabinet.deleteFile(MOCK_USER_ID, item.storageName);

    const updatedCabinet = currentCabinet.filter((i: any) => i.id !== fileId);
    await store.saveClient(MOCK_USER_ID, { cabinet: updatedCabinet });

    revalidatePath('/');
    return { success: true };
  } catch (err: any) {
    console.error("[removeFromCabinet] Error:", err.message);
    return { error: "Failed to remove file from Cabinet." };
  }
}

/**
 * Get all files currently in the Cabinet
 */
export async function getCabinetItems() {
  const client = await store.getClient(MOCK_USER_ID);
  return client?.cabinet || [];
}
