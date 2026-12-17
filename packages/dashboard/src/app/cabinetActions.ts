'use server';

import { parseAttachment } from '@g-worker/adk';
import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { getUserId } from '@/lib/session';
import { services } from '@/lib/services';
import { assertNotDemo } from '@/lib/demoMode';
import { withOcrBudget } from '@/lib/modelBudget';

const { store, cabinet } = services;

/**
 * Hosted: deletes a file that left the Cabinet, so only files the user still has
 * count toward their storage cap. Throws only while the bytes are still stored.
 * Self-hosted keeps removed files (soft delete).
 */
async function purgeFile(userId: string, fileId: string): Promise<void> {
  const item = await store.getFileFromRegistry(userId, fileId);
  if (item?.storageName) {
    const res = await cabinet.deleteFile(userId, item.storageName);
    if (res.error) throw new Error(res.error);
  }
  try {
    await store.hardDeleteFileFromRegistry(userId, fileId);
  } catch (err: any) {
    // The bytes are gone, so the leftover row takes no room.
    console.warn(`[Cabinet] Could not delete the registry row of ${fileId}:`, err.message);
  }
}

/**
 * Upload a file to the Cabinet
 */
export async function uploadToCabinet(formData: FormData) {
  assertNotDemo('this server action');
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
    
    // Stored first: a file a size cap refuses must not cost an OCR call.
    const uploadRes = await cabinet.uploadFile(userId, storageName, buffer, file.type);
    
    if (uploadRes.error) {
      if (uploadRes.limit) return { error: uploadRes.error };
      throw new Error(uploadRes.error);
    }

    // Extract text for AI context if it's a readable format
    let contentExcerpt = "";
    try {
      contentExcerpt = await parseAttachment(buffer, file.type, { ai: withOcrBudget(services.ai, userId) });
    } catch (err) {
      console.warn(`[uploadToCabinet] Text extraction skipped or failed for ${file.name}:`, err);
      contentExcerpt = `[File attached: ${file.name}, but content could not be read directly.]`;
    }
    
    const fileId = `file_${timestamp}`;
    const cabinetItem = {
      id: fileId,
      name: file.name,
      storageName,
      type,
      size: file.size,
      uploadedAt: new Date().toISOString(),
      description: description || "",
      contentExcerpt
    };

    let currentCabinet = client.cabinet || [];
    
    // Auto-Archiving: check for active state name collisions (case-insensitive)
    const activeFiles = await store.getFilesFromRegistry(userId, currentCabinet);
    const collisionIds = activeFiles
      .filter(f => f.name.toLowerCase() === file.name.toLowerCase())
      .map(f => f.id);
      
    if (collisionIds.length > 0) {
      currentCabinet = currentCabinet.filter((id: string) => !collisionIds.includes(id));
    }

    currentCabinet.push(fileId);

    // Transactional DB update
    try {
      await store.addFileToRegistry(userId, cabinetItem);
      await store.saveClient(userId, { cabinet: currentCabinet });
    } catch (dbErr: any) {
      // Roll back the blob upload if database update fails
      console.error("[uploadToCabinet] Database update failed, rolling back blob upload:", dbErr.message);
      await cabinet.deleteFile(userId, storageName);
      throw new Error("Failed to save file metadata. Upload rolled back.");
    }

    // Hosted: a version this upload replaced is no longer the user's to see or remove.
    if (services.config?.allowance?.enforce) {
      for (const id of collisionIds) {
        await purgeFile(userId, id).catch((err) => console.warn(`[uploadToCabinet] Could not delete replaced file ${id}:`, err.message));
      }
    }

    revalidatePath('/');
    return { success: true, item: cabinetItem };
  } catch (err: any) {
    console.error("[uploadToCabinet] Error:", err.message);
    return { error: "Failed to upload file to Cabinet." };
  }
}

/**
 * Remove a file from the Cabinet. Self-hosted: soft delete. Hosted: the file is deleted.
 */
export async function removeFromCabinet(fileId: string) {
  assertNotDemo('this server action');
  const userId = await getUserId();
  if (!userId) return { error: "Unauthorized" };
  try {
    const client = await store.getClient(userId) as any;
    if (!client) return { error: "Client not found" };

    const currentCabinet = client.cabinet || [];
    if (!currentCabinet.includes(fileId)) {
      return { error: "File pointer not found in Cabinet." };
    }

    // Pointer first, so the page never lists a file whose bytes are gone.
    const updatedCabinet = currentCabinet.filter((id: string) => id !== fileId);
    await store.saveClient(userId, { cabinet: updatedCabinet });
    if (services.config?.allowance?.enforce) {
      try {
        await purgeFile(userId, fileId);
      } catch (err) {
        await store.saveClient(userId, { cabinet: currentCabinet }); // listed again, to retry
        throw err;
      }
    }

    revalidatePath('/');
    return { success: true };
  } catch (err: any) {
    console.error("[removeFromCabinet] Error:", err.message);
    return { error: "Failed to remove file from Cabinet." };
  }
}

/**
 * Permanently purge a file from blob storage and the Database Registry (Hard Delete)
 * Admin / Compliance Use Only
 */
export async function hardDeleteFromCabinet(fileId: string) {
  assertNotDemo('this server action');
  const userId = await getUserId();
  if (!userId) return { error: "Unauthorized" };
  try {
    const client = await store.getClient(userId) as any;
    if (!client) return { error: "Client not found" };

    // Get the file to know its storage name
    const fileItem = await store.getFileFromRegistry(userId, fileId);
    if (fileItem && fileItem.storageName) {
      await cabinet.deleteFile(userId, fileItem.storageName);
    }

    // Remove from registry
    await store.hardDeleteFileFromRegistry(userId, fileId);

    // Remove pointer if it was active
    const currentCabinet = client.cabinet || [];
    if (currentCabinet.includes(fileId)) {
      const updatedCabinet = currentCabinet.filter((id: string) => id !== fileId);
      await store.saveClient(userId, { cabinet: updatedCabinet });
    }

    revalidatePath('/');
    return { success: true };
  } catch (err: any) {
    console.error("[hardDeleteFromCabinet] Error:", err.message);
    return { error: "Failed to hard delete file." };
  }
}

/**
 * Get all files currently in the Active Cabinet
 */
export async function getCabinetItems() {
  assertNotDemo('this server action');
  const userId = await getUserId();
  if (!userId) return [];
  const client = await store.getClient(userId) as any;
  if (!client || !client.cabinet || !client.cabinet.length) return [];
  
  // Resolve pointers to populated metadata objects
  return await store.getFilesFromRegistry(userId, client.cabinet);
}


