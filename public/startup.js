// Prevent flash of unstyled content
const savedTheme = localStorage.getItem('theme');
if (savedTheme === 'dark' || (!savedTheme && window.matchMedia('(prefers-color-scheme: dark)').matches)) {
  document.documentElement.classList.add('dark');
} else {
  document.documentElement.classList.add('light');
}

window.__luminaSplashStartedAt = performance.now();
window.__luminaMinStartupSplashMs = 0; // 0ms delay: Instant startup!

window.__luminaHideStartupSplash = (reason = 'ready') => {
  const splash = document.getElementById('lumina-startup-splash');
  if (!splash || splash.dataset.state === 'hidden' || splash.dataset.state === 'hiding') return;

  splash.dataset.state = 'hidden';
  splash.dataset.hideReason = reason;
  splash.classList.add('lumina-splash-hide');
  splash.setAttribute('aria-hidden', 'true');
  window.setTimeout(() => {
    if (splash.isConnected) splash.remove();
  }, 120);
};

window.__luminaSetStartupSplashStatus = (message) => {
  const subtitle = document.querySelector('.lumina-splash-subtitle');
  if (subtitle) subtitle.textContent = message;
};

// Watchdog failsafe
window.setTimeout(() => {
  window.__luminaHideStartupSplash?.('watchdog');
}, 2000);
