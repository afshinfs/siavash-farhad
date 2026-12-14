(() => {
  const root = document.documentElement;
  const storageKey = 'siavash-farhad-theme';
  const systemTheme = matchMedia('(prefers-color-scheme: dark)');
  let preference;
  let toggle;

  try {
    preference = localStorage.getItem(storageKey);
  } catch {
    // The switch still works when storage is unavailable.
  }

  function applyTheme() {
    const dark = preference === 'dark' || (preference !== 'light' && systemTheme.matches);
    root.dataset.theme = dark ? 'dark' : 'light';
    toggle?.setAttribute('aria-pressed', String(dark));
  }

  function labelToggle() {
    const label = root.lang === 'fa' ? 'حالت تیره' : 'Dark mode';
    toggle.setAttribute('aria-label', label);
    toggle.title = label;
  }

  applyTheme();
  systemTheme.addEventListener('change', applyTheme);

  window.addEventListener('storage', event => {
    if (event.key === storageKey || event.key === null) {
      preference = event.newValue;
      applyTheme();
    }
  });

  document.addEventListener('DOMContentLoaded', () => {
    toggle = document.getElementById('theme-toggle');
    toggle.addEventListener('click', () => {
      preference = root.dataset.theme === 'dark' ? 'light' : 'dark';
      try {
        localStorage.setItem(storageKey, preference);
      } catch {
        // Keep the selection for this page.
      }
      applyTheme();
    });
    applyTheme();
    labelToggle();
    new MutationObserver(labelToggle).observe(root, { attributes: true, attributeFilter: ['lang'] });
    toggle.hidden = false;
  });
})();
