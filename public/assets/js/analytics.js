function track(eventName, pathValue = location.pathname) {
  try {
    const payload = JSON.stringify({
      event: String(eventName || 'pageview'),
      path: String(pathValue || '/')
    });
    if (navigator.sendBeacon) {
      navigator.sendBeacon('/api/analytics/event', new Blob([payload], { type: 'application/json' }));
    }
  } catch {
    // Analytics must never block page interaction
  }
}

window.ZhiwriteTrack = track;
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => track('pageview', location.pathname));
} else {
  track('pageview', location.pathname);
}
