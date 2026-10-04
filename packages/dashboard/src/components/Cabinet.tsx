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
  const [searchQuery, setSearchQuery] = useState('');
  
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // 1. Check file type
    const allowedTypes = ['application/pdf', 'text/plain', 'text/csv', 'text/markdown', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'];
    // Fallback for .md and .csv which might have weird mime types on some OS
    const isValidExt = file.name.endsWith('.md') || file.name.endsWith('.csv') || file.name.endsWith('.txt');
    
    if (!allowedTypes.includes(file.type) && !isValidExt) {
      alert("Unsupported format. Please upload a PDF, CSV, TXT, MD, or DOCX document.");
      e.target.value = '';
      return;
    }

    // 2. Check file size (4.5MB client limit to stay safely under 5MB server limit)
    if (file.size > 4.5 * 1024 * 1024) {
      alert("File is too large. Maximum size is 4.5MB.");
      e.target.value = '';
      return;
    }

    setIsUploading(true);
    const formData = new FormData();
    formData.append('file', file);
    formData.append('description', description);
    formData.append('type', file.type.includes('pdf') ? 'Legal' : 'Other');

    try {
      const res = await uploadToCabinet(formData);
      setIsUploading(false);
      
      if (res.success) {
        setDescription('');
        onUpdate();
      } else {
        alert(res.error || 'Upload failed');
      }
    } catch (err: any) {
      console.error(err);
      alert("Upload failed. Please try again.");
      setIsUploading(false);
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

  const getFileIcon = (filename: string) => {
    const lower = filename.toLowerCase();
    if (lower.endsWith('.md')) return '📝';
    if (lower.endsWith('.pdf')) return '📑';
    return '📄';
  };

  const getHumanReadableTitle = (filename: string) => {
    const withoutExt = filename.replace(/\.[^/.]+$/, "");
    return withoutExt.replace(/[_-]/g, ' ');
  };

  const getRoleAndContext = (desc: string = '') => {
    let role = "Available to attach";
    let context = desc.trim();
    
    if (desc.startsWith("Direct upload")) {
      role = "Reference for replies";
      if (desc.startsWith("Direct upload for context:")) {
        context = desc.replace("Direct upload for context:", "").trim();
      } else {
        context = desc.replace("Direct upload", "").trim();
      }
    }
    return { role, context };
  };

  const filteredItems = items.filter(item => {
    const title = getHumanReadableTitle(item.name);
    const matchesSearch = item.name.toLowerCase().includes(searchQuery.toLowerCase()) || 
                          title.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesSearch;
  });

  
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
              accept=".pdf,.csv,.txt,.md,.docx"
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
              {isUploading ? 'UPLOADING...' : 'Add files'}
              <input 
                type="file" 
                onChange={handleFileUpload} 
                disabled={isUploading || disabled} 
                accept=".pdf,.csv,.txt,.md,.docx"
                style={{ display: 'none' }}
              />
            </label>
          </div>
          
          <div className={styles.controls}>
            <input 
              type="text" 
              placeholder="Search files..." 
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className={styles.searchInput}
            />
            
          </div>

          <div className={styles.grid}>
            {filteredItems.map(item => {
              const title = getHumanReadableTitle(item.name);
              const { role, context } = getRoleAndContext(item.description);
              
              return (
                <div key={item.id} className={styles.item} title={item.name}>
                  <div className={styles.itemIcon}>
                    {getFileIcon(item.name)}
                  </div>
                  <div className={styles.itemInfo}>
                    <h4 className={styles.itemTitle}>{title}</h4>
                    <p className={styles.itemFilename}>{item.name}</p>
                    <p className={styles.itemMeta}>
                      {item.type} • {formatSize(item.size)} • {new Date(item.uploadedAt).toLocaleDateString()}
                    </p>
                    <p className={styles.itemRole}>Role: {role}</p>
                    {context && <p className={styles.itemDesc}>{context}</p>}
                  </div>
                  <button 
                    className={styles.deleteBtn}
                    onClick={() => handleDelete(item.id)}
                    title="Remove from Cabinet"
                  >
                    🗑️
                  </button>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

