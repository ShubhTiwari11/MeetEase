// Apply the saved theme before first paint. It defaults to the OS preference.
try {
  const stored = localStorage.getItem('meetease.theme');
  const theme = stored === 'light' || stored === 'dark' ? stored : 'system';
  const dark = theme === 'dark' ||
    (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#10121B' : '#F8FAFC');
} catch {
  // Local storage can be unavailable; the store applies the theme later.
}
