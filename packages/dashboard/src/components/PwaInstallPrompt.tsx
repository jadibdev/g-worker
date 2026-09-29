"use client";

import { useEffect, useState } from "react";

export default function PwaInstallPrompt() {
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [isIOS, setIsIOS] = useState(false);
  const [isStandalone, setIsStandalone] = useState(true); // Default true to hide UI before check

  useEffect(() => {
    // 1. Register Service Worker
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch((err) => {
        console.error("Service Worker registration failed:", err);
      });
    }

    // 2. Check standalone mode (PWA installed)
    const isStandAloneMatch = window.matchMedia("(display-mode: standalone)").matches;
    const isIOSStandalone = (window.navigator as any).standalone === true;
    const currentlyStandalone = isStandAloneMatch || isIOSStandalone;
    setIsStandalone(currentlyStandalone);

    if (currentlyStandalone) return; // Already installed, do nothing

    // 3. Android/Chrome logic
    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      const isMobile = /android|iphone|ipad|ipod|blackberry|iemobile|opera mini/i.test(window.navigator.userAgent.toLowerCase());
      if (isMobile) {
        setDeferredPrompt(e);
      }
    };
    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);

    // 4. iOS Safari logic
    const userAgent = window.navigator.userAgent.toLowerCase();
    const isIOSDevice = /iphone|ipad|ipod/.test(userAgent);
    setIsIOS(isIOSDevice);

    return () => {
      window.removeEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    };
  }, []);

  const handleInstallClick = async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === "accepted") {
      setDeferredPrompt(null);
    }
  };

  if (isStandalone) return null;

  // Render for Android/Chrome
  if (deferredPrompt) {
    return (
      <div style={{
        position: 'fixed', bottom: '80px', left: '16px', right: '16px',
        backgroundColor: 'var(--color-card-surface)', border: '1px solid var(--color-primary-accent)',
        padding: '16px', borderRadius: '12px', zIndex: 9999, display: 'flex',
        justifyContent: 'space-between', alignItems: 'center',
        boxShadow: '0 4px 12px rgba(0,0,0,0.5)'
      }}>
        <div style={{ fontSize: '14px', color: 'var(--color-primary-ink)' }}>
          <strong>Install Plaintext Ops</strong>
          <p style={{ margin: '4px 0 0 0', fontSize: '12px', color: 'var(--color-support-copy)' }}>Add to your home screen for the full experience.</p>
        </div>
        <button 
          onClick={handleInstallClick}
          style={{
            backgroundColor: 'var(--color-primary-accent)', color: '#fff', border: 'none',
            padding: '8px 16px', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer'
          }}>
          Install
        </button>
      </div>
    );
  }

  // Render for iOS Safari
  if (isIOS) {
    return (
      <div style={{
        position: 'fixed', bottom: '80px', left: '16px', right: '16px',
        backgroundColor: 'var(--color-card-surface)', border: '1px solid var(--color-border-card)',
        padding: '16px', borderRadius: '12px', zIndex: 9999,
        boxShadow: '0 4px 12px rgba(0,0,0,0.5)'
      }}>
        <div style={{ fontSize: '14px', color: 'var(--color-primary-ink)', textAlign: 'center' }}>
          <strong>Install Plaintext Ops</strong>
          <p style={{ margin: '8px 0 0 0', fontSize: '13px', color: 'var(--color-support-copy)' }}>
            To install, tap the <span style={{display: 'inline-block', border: '1px solid #666', borderRadius: '4px', padding: '0 4px'}}>Share</span> icon at the bottom of your screen, then select <strong>Add to Home Screen</strong>.
          </p>
        </div>
        <button 
          onClick={() => setIsIOS(false)} 
          style={{
            width: '100%', marginTop: '12px', backgroundColor: 'transparent',
            color: 'var(--color-muted-copy)', border: 'none', cursor: 'pointer'
          }}>
          Dismiss
        </button>
      </div>
    );
  }

  return null;
}



