'use server';

import { ClientStore, CabinetStore } from '@plaintextops/adk';
import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { getUserId } from '@/lib/session';


const store = new ClientStore();
const cabinet = new CabinetStore();

/**
 * Upload a file to the Cabinet
 */
export async function uploadToCabinet(formData: FormData) {
  const userId = await getUserId();
  if (!userId) return { error: "Unauthorized" };
  const file = formData.get('file') as File;
  const description = formData.get('description') as string;
  const type = formData.get('type') as string || 'Other';

  if (!file) {
    return { error: "No file provided" };
  }

  try {
    const client = await store.getClient(userId) as any;
    if (!client) return { error: "Client not found" };

    const timestamp = Date.now();
    const safeName = file.name.replace(/[^a-z0-9.]/gi, '_').toLowerCase();
    const storageName = `${timestamp}_${safeName}`;
    
    const bytes = await file.arrayBuffer();
    const buffer = Buffer.from(bytes);
    
    // Extract text for AI context if it's a readable format
    let contentExcerpt = "";
    const ext = file.name.split('.').pop()?.toLowerCase();
    if (['txt', 'md', 'csv', 'json'].includes(ext || '')) {
      let text = "";
      if (buffer.length >= 2 && ((buffer[0] === 0xff && buffer[1] === 0xfe) || (buffer[0] === 0xfe && buffer[1] === 0xff))) {
        text = buffer.toString('utf16le');
      } else {
        text = buffer.toString('utf8');
      }
      
      if (!/[^\x00-\x7F\xA0-\xFF\u0100-\uFFFF]/.test(text.substring(0, 500))) {
         contentExcerpt = text.substring(0, 5000);
      } else {
         contentExcerpt = "[Binary file content omitted - cannot be read by text parser]";
      }
    } else {
      contentExcerpt = `[File attached: ${file.name}, but content is binary (e.g. PDF/Image) and cannot be read directly.]`;
    }
    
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
      description: description || "",
      contentExcerpt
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
  if (!userId) return { error: "Unauthorized" };
  try {
    const client = await store.getClient(userId) as any;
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
  if (!userId) return [];
  const client = await store.getClient(userId) as any;
  return client?.cabinet || [];
}
