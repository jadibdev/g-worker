'use server';

import { ClientStore, CabinetStore } from '@plaintextops/adk';
import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { getUserId } from '@/lib/session';
import pdfParse from 'pdf-parse/lib/pdf-parse.js';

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
    } else if (ext === 'pdf') {
      try {
        const data = await pdfParse(buffer);
        contentExcerpt = data.text.length > 5000 ? data.text.substring(0, 5000) + '... (truncated)' : data.text;
      } catch (err) {
        console.error('PDF parsing failed:', err);
        contentExcerpt = `[File attached: ${file.name}, but PDF content could not be read directly.]`;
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
      // Rollback GCS upload if database update fails
      console.error("[uploadToCabinet] Database update failed, rolling back GCS upload:", dbErr.message);
      await cabinet.deleteFile(userId, storageName);
      throw new Error("Failed to save file metadata. Upload rolled back.");
    }

    revalidatePath('/');
    return { success: true, item: cabinetItem };
  } catch (err: any) {
    console.error("[uploadToCabinet] Error:", err.message);
    return { error: "Failed to upload file to Cabinet." };
  }
}

/**
 * Remove a file from the Cabinet (Soft Delete)
 */
export async function removeFromCabinet(fileId: string) {
  const userId = await getUserId();
  if (!userId) return { error: "Unauthorized" };
  try {
    const client = await store.getClient(userId) as any;
    if (!client) return { error: "Client not found" };

    const currentCabinet = client.cabinet || [];
    if (!currentCabinet.includes(fileId)) {
      return { error: "File pointer not found in Cabinet." };
    }

    // Soft delete: only remove pointer, do NOT delete from GCS or registry
    const updatedCabinet = currentCabinet.filter((id: string) => id !== fileId);
    await store.saveClient(userId, { cabinet: updatedCabinet });

    revalidatePath('/');
    return { success: true };
  } catch (err: any) {
    console.error("[removeFromCabinet] Error:", err.message);
    return { error: "Failed to remove file from Cabinet." };
  }
}

/**
 * Permanently purge a file from GCS and the Database Registry (Hard Delete)
 * Admin / Compliance Use Only
 */
export async function hardDeleteFromCabinet(fileId: string) {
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
  const userId = await getUserId();
  if (!userId) return [];
  const client = await store.getClient(userId) as any;
  if (!client || !client.cabinet || !client.cabinet.length) return [];
  
  // Resolve pointers to populated metadata objects
  return await store.getFilesFromRegistry(userId, client.cabinet);
}


