'use client';

import { useEffect } from 'react';

export default function ErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // If the error is a ChunkLoadError or a failed fetch due to deployment skew,
    // force a hard reload of the window to fetch the new Next.js build.
    if (
      error.name === 'ChunkLoadError' ||
      error.message.includes('Loading chunk') ||
      error.message.includes('fetch failed') ||
      error.message.includes('not found on the server') ||
      error.message.includes('UnrecognizedActionError')
    ) {
      console.warn("Deployment skew detected. Forcing a hard reload...");
      window.location.reload();
    } else {
      console.error("Unhandled Error:", error);
    }
  }, [error]);

  return (
    <div style={{ padding: '2rem', textAlign: 'center', fontFamily: 'sans-serif' }}>
      <h2>Something went wrong!</h2>
      <p style={{ color: '#666', marginBottom: '1rem' }}>We encountered an unexpected error while loading the application.</p>
      <button 
        onClick={() => reset()}
        style={{
          padding: '10px 20px',
          backgroundColor: '#0070f3',
          color: 'white',
          border: 'none',
          borderRadius: '5px',
          cursor: 'pointer'
        }}
      >
        Try again
      </button>
    </div>
  );
}
