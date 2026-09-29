'use client';

import { useState } from 'react';
import styles from '../styles/components/cabinet.module.css';
import { uploadToCabinet, removeFromCabinet } from '../app/cabinetActions';

interface CabinetItem {
  id: string;
  name: string;
  type: string;
  size: number;
  uploadedAt: string;
  description: string;
}

interface CabinetProps {
  items: CabinetItem[];
  onUpdate: () => void;
  disabled?: boolean;
}

export default function Cabinet({ items, onUpdate, disabled = false }: CabinetProps) {
  const [isUploading, setIsUploading] = useState(false);
  const [description, setDescription] = useState('');

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsUploading(true);
    const formData = new FormData();
    formData.append('file', file);
    formData.append('description', description);
    formData.append('type', file.type.includes('pdf') ? 'Legal' : 'Other');

    const res = await uploadToCabinet(formData);
    setIsUploading(false);
    
    if (res.success) {
      setDescription('');
      onUpdate();
    } else {
      alert(res.error || 'Upload failed');
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Are you sure you want to remove this document from the Cabinet?')) return;
    const res = await removeFromCabinet(id);
    if (res.success) {
      onUpdate();
    }
  };

  const formatSize = (bytes: number) => {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  };

  return (
    <div className={styles.wrapper}>
      {items.length === 0 ? (
        <div className={styles.emptyPanel}>
          <div className={styles.emptyIcon}>📁</div>
          <h3 className={styles.emptyTitle}>Give G-worker the context to get it right.</h3>
          <p className={styles.emptySub}>Add the documents G-worker should reference when drafting replies and attaching files. You can review and manage them here anytime.</p>
          
          <label className={`${styles.uploadBtnPrimary} ${(isUploading || disabled) ? styles.disabled : ''}`}>
            {isUploading ? 'Uploading...' : 'Add files to Cabinet'}
            <input 
              type="file" 
              onChange={handleFileUpload} 
              disabled={isUploading || disabled} 
              style={{ display: 'none' }}
            />
          </label>
          <p className={styles.exampleText}>
            Try proposals, pricing sheets, FAQs, or frequently shared files
          </p>
          <p className={styles.securityText}>
            🔒 Secure & Private. Documents are encrypted and never used to train public models.
          </p>
        </div>
      ) : (
        <>
          <div className={styles.headerCompact}>
            <p className={styles.subtitleCompact}>Keep your go-to files here. G-worker will automatically attach them to drafts when relevant.</p>
            <label className={`${styles.uploadBtnSecondary} ${(isUploading || disabled) ? styles.disabled : ''}`}>
              {isUploading ? 'UPLOADING...' : '+ ADD DOCUMENT'}
              <input 
                type="file" 
                onChange={handleFileUpload} 
                disabled={isUploading || disabled} 
                style={{ display: 'none' }}
              />
            </label>
          </div>
          
          <div className={styles.grid}>
            {items.map(item => (
              <div key={item.id} className={styles.item}>
                <div className={styles.itemIcon}>
                  {item.name.toLowerCase().endsWith('.pdf') ? '📄' : '📁'}
                </div>
                <div className={styles.itemInfo}>
                  <h4 className={styles.itemName}>{item.name}</h4>
                  <p className={styles.itemMeta}>
                    {item.type} • {formatSize(item.size)} • {new Date(item.uploadedAt).toLocaleDateString()}
                  </p>
                  {item.description && <p className={styles.itemDesc}>{item.description}</p>}
                </div>
                <button 
                  className={styles.deleteBtn}
                  onClick={() => handleDelete(item.id)}
                  title="Remove from Cabinet"
                >
                  🗑️
                </button>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
