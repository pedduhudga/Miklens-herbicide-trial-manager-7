// Self-healing fallback: If initial loader is still present after 7s due to stale cache/chunk error
setTimeout(function () {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  var loader = document.querySelector('.initial-loader');
  if (loader && !window.__appMounted) {
    console.warn('[Self-Healing] Initial load timeout detected. Clearing stale service worker & cache...');
    var cleanupPromises = [];
    if ('serviceWorker' in navigator) {
      cleanupPromises.push(
        navigator.serviceWorker.getRegistrations().then(function (regs) {
          return Promise.allSettled(
            regs.map(function (reg) {
              return reg.unregister();
            })
          );
        })
      );
    }
    if ('caches' in window) {
      cleanupPromises.push(
        caches.keys().then(function (keys) {
          return Promise.allSettled(
            keys.map(function (k) {
              return caches.delete(k);
            })
          );
        })
      );
    }
    Promise.allSettled(cleanupPromises).finally(function () {
      if (!sessionStorage.getItem('loader_auto_recovered')) {
        sessionStorage.setItem('loader_auto_recovered', 'true');
        window.location.reload();
      }
    });
  }
}, 7000);
