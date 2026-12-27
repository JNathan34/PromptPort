(() => {
  const key = 'promptport.appearance';
  const system = matchMedia('(prefers-color-scheme: dark)');
  const choices = ['system', 'light', 'dark'];
  let preference = 'system';
  try {
    const saved = localStorage.getItem(key);
    if (choices.includes(saved)) preference = saved;
  } catch {}
  function apply() {
    const root = document.documentElement;
    const colour = preference === 'system' ? (system.matches ? 'dark' : 'light') : preference;
    if (root.dataset.colour === colour) return;
    // Swap foreground and background together. Hover transitions would
    // otherwise leave light text on a light canvas during a theme change.
    root.dataset.switchingTheme = '';
    root.dataset.colour = colour;
    requestAnimationFrame(() => requestAnimationFrame(() => delete root.dataset.switchingTheme));
  }
  function set(value) {
    if (!choices.includes(value)) return;
    preference = value;
    apply();
    try {
      localStorage.setItem(key, value);
    } catch {}
  }
  apply();
  system.addEventListener('change', apply);
  window.addEventListener('storage', (e) => {
    if (e.key !== key) return;
    preference = choices.includes(e.newValue) ? e.newValue : 'system';
    apply();
    const choice = document.querySelector('#theme-picker');
    if (choice) choice.value = preference;
  });
  window.promptportTheme = { get: () => preference, set };
})();
