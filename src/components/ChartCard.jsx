import React, { useEffect, useRef, memo } from 'react';
import Chart from 'chart.js/auto';
import { Download } from 'lucide-react';

function ChartCard({ id, title, description, config, height = "300px" }) {
  const chartRef = useRef(null);
  const chartTypeRef = useRef(null);
  const canvasRef = useRef(null);

  useEffect(() => {
    if (!canvasRef.current || !config) return;

    // Update existing Chart.js instance in place when type matches (zero flicker & far lower CPU)
    if (chartRef.current && chartTypeRef.current === config.type) {
      try {
        chartRef.current.data = config.data;
        if (config.options) {
          chartRef.current.options = config.options;
        }
        chartRef.current.update('none');
        return;
      } catch {
        // Fall through to clean recreate if Chart.js rejects in-place mutation
      }
    }

    if (chartRef.current) {
      chartRef.current.destroy();
      chartRef.current = null;
    }

    try {
      chartRef.current = new Chart(canvasRef.current, config);
      chartTypeRef.current = config.type;
    } catch (e) {
      console.error(`Failed to create chart ${id}:`, e);
    }
  }, [config, id]);

  useEffect(() => {
    return () => {
      if (chartRef.current) {
        chartRef.current.destroy();
        chartRef.current = null;
        chartTypeRef.current = null;
      }
    };
  }, []);

  const handleExport = () => {
    try {
      if (chartRef.current) {
        const url = chartRef.current.toBase64Image();
        const link = document.createElement('a');
        link.download = `${title.toLowerCase().replace(/\s+/g, '_')}_chart.png`;
        link.href = url;
        link.click();
      } else if (canvasRef.current) {
        const url = canvasRef.current.toDataURL('image/png');
        const link = document.createElement('a');
        link.download = `${title.toLowerCase().replace(/\s+/g, '_')}_chart.png`;
        link.href = url;
        link.click();
      }
    } catch (err) {
      console.error('Failed to export chart:', err);
    }
  };

  return (
    <div className="bg-white rounded-xl shadow-lg border border-slate-100 p-5 dashboard-card">
      <div className="flex justify-between items-start mb-4">
        <div>
          <h3 className="font-bold text-slate-800 text-lg">{title}</h3>
          {description && <p className="text-sm text-slate-500">{description}</p>}
        </div>
        <button 
          onClick={handleExport}
          className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-50 transition shrink-0"
          title="Export as PNG"
        >
          <Download className="w-4 h-4" />
        </button>
      </div>
      <div style={{ height, position: 'relative', width: '100%' }}>
        <canvas id={id} ref={canvasRef}></canvas>
      </div>
    </div>
  );
}

// Fast bounded structural equality (avoids expensive JSON.stringify on every render)
function fastValueEqual(a, b, depth = 0) {
  if (a === b) return true;
  if (a == null || b == null || typeof a !== typeof b) return false;
  if (typeof a === 'function') return true;
  if (typeof a !== 'object') return false;
  if (depth >= 5) return false;

  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!fastValueEqual(a[i], b[i], depth + 1)) return false;
    }
    return true;
  }
  if (Array.isArray(b)) return false;

  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i++) {
    const k = keysA[i];
    if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
    if (!fastValueEqual(a[k], b[k], depth + 1)) return false;
  }
  return true;
}

function areEqual(prevProps, nextProps) {
  return prevProps.id === nextProps.id &&
         prevProps.title === nextProps.title &&
         prevProps.description === nextProps.description &&
         prevProps.height === nextProps.height &&
         fastValueEqual(prevProps.config, nextProps.config);
}

export default memo(ChartCard, areEqual);
