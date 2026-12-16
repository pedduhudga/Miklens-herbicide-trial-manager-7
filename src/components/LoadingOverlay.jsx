import React, { useEffect, useState } from 'react';
import { loadingService } from '../services/loadingService.js';

export default function LoadingOverlay() {
  const [show, setShow] = useState(() => loadingService.isVisible());

  useEffect(() => {
    return loadingService.subscribe(setShow);
  }, []);

  if (!show) return null;

  return (
    <div className="fixed inset-0 bg-white/75 flex items-center justify-center z-[9999]">
      <div className="spinner"></div>
    </div>
  );
}
