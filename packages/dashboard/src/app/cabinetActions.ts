'use server';

import { ClientStore, CabinetStore } from '@plaintextops/adk';
import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { verifySession } from '@/lib/session';

async function getUserId() {
  const cookieStore = await cookies();
  const sessionId = cookieStore.get('sessionId')?.value;
  if (!sessionId) return "default-user";
  
  const verifiedId = verifySession(sessionId);
  if (verifiedId) return verifiedId;
  
  if (process.env.NODE_ENV === 'production') {
    throw new Error("Unauthorized: Invalid session");
  }
  return "default-user";
}

const store = new ClientStore();
const cabinet = new CabinetStore();

/**
 * Upload a file to the Cabinet
 */
export async function uploadToCabinet(formData: FormData) {
  const userId = await getUserId();
  const file = formData.get('file') as File;
  const description = formData.get('description') as string;
  const type = formData.get('type') as string || 'Other';

  if (!file) {
    return { error: "No file provided" };
  }

  try {
    const client = await store.getClient(userId);
    if (!client) return { error: "Client not found" };

    const timestamp = Date.now();
    const safeName = file.name.replace(/[^a-z0-9.]/gi, '_').toLowerCase();
    const storageName = `${timestamp}_${safeName}`;
    
    const bytes = await file.arrayBuffer();
    const buffer = Buffer.from(bytes);
    
    // Upload to GCS
    await cabinet.ensureBucket();
    const uploadRes = await cabinet.uploadFile(userId, storageName, buffer, file.type);
    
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
    await store.saveClient(userId, { cabinet: currentCabinet });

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
  const userId = await getUserId();
  try {
    const client = await store.getClient(userId);
    if (!client) return { error: "Client not found" };

    const currentCabinet = client.cabinet || [];
    const item = currentCabinet.find((i: any) => i.id === fileId);

    if (!item) {
      return { error: "File not found in Cabinet." };
    }

    // Remove from GCS
    await cabinet.deleteFile(userId, item.storageName);

    const updatedCabinet = currentCabinet.filter((i: any) => i.id !== fileId);
    await store.saveClient(userId, { cabinet: updatedCabinet });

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
  const userId = await getUserId();
  const client = await store.getClient(userId);
  return client?.cabinet || [];
}
