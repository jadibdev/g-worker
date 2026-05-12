'use server';

import fs from 'fs/promises';
import path from 'path';
import { ClientStore } from '@plaintextops/adk';
import { revalidatePath } from 'next/cache';

const MOCK_USER_ID = "default-user";
const ABSOLUTE_ROOT = 'C:\\Projects\\ai-service';
const CABINET_ROOT = path.join(ABSOLUTE_ROOT, 'packages', 'dashboard', 'data', 'cabinet');

const store = new ClientStore();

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

    const userDir = path.join(CABINET_ROOT, MOCK_USER_ID);
    await fs.mkdir(userDir, { recursive: true });

    // Generate a unique storage name to prevent collisions
    const timestamp = Date.now();
    const safeName = file.name.replace(/[^a-z0-9.]/gi, '_').toLowerCase();
    const storageName = `${timestamp}_${safeName}`;
    const filePath = path.join(userDir, storageName);

    const bytes = await file.arrayBuffer();
    const buffer = Buffer.from(bytes);
    await fs.writeFile(filePath, buffer);

    const cabinetItem = {
      id: `file_${timestamp}`,
      name: file.name,
      storageName,
      type,
      size: file.size,
      uploadedAt: new Date().toISOString(),
      description: description || ""
    };

    const cabinet = client.cabinet || [];
    cabinet.push(cabinetItem);
    await store.saveClient(MOCK_USER_ID, { cabinet });

    revalidatePath('/');
    return { success: true, item: cabinetItem };
  } catch (err) {
    console.error("[uploadToCabinet] Error:", err);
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

    const cabinet = client.cabinet || [];
    const item = cabinet.find((i: any) => i.id === fileId);

    if (!item) {
      return { error: "File not found in Cabinet." };
    }

    const filePath = path.join(CABINET_ROOT, MOCK_USER_ID, item.storageName);
    
    try {
      await fs.unlink(filePath);
    } catch (err) {
      console.warn(`[removeFromCabinet] Could not delete physical file: ${filePath}`, err);
    }

    const updatedCabinet = cabinet.filter((i: any) => i.id !== fileId);
    await store.saveClient(MOCK_USER_ID, { cabinet: updatedCabinet });

    revalidatePath('/');
    return { success: true };
  } catch (err) {
    console.error("[removeFromCabinet] Error:", err);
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
