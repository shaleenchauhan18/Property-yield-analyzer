const STORAGE_KEY = 'pya.theme';
const PREFS = ['light', 'dark', 'auto'];
const systemLight = window.matchMedia('(prefers-color-scheme: light)');

const readPref = () => {
  const stored = localStorage.getItem(STORAGE_KEY);
  return PREFS.includes(stored) ? stored : 'auto';
};

const resolve = (pref) => (pref === 'auto' ? (systemLight.matches ? 'light' : 'dark') : pref);

export function initTheme() {
  const root = document.documentElement;
  const buttons = [...document.querySelectorAll('[data-theme-option]')];
  let pref = readPref();

  function apply(nextPref, persist = false) {
    pref = nextPref;
    const theme = resolve(pref);
    const changed = root.dataset.theme !== theme;
    if (changed) {
      root.classList.add('theme-switching');
      requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('theme-switching')));
    }
    root.dataset.theme = theme;
    root.dataset.themePref = pref;
    if (persist) localStorage.setItem(STORAGE_KEY, pref);
    for (const button of buttons) {
      const on = button.dataset.themeOption === pref;
      button.setAttribute('aria-checked', String(on));
      button.tabIndex = on ? 0 : -1;
    }
    if (changed) window.dispatchEvent(new CustomEvent('themechange', { detail: { theme, pref } }));
  }

  buttons.forEach((button, index) => {
    button.addEventListener('click', () => apply(button.dataset.themeOption, true));
    button.addEventListener('keydown', (event) => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
      if (!step) return;
      event.preventDefault();
      const next = buttons[(index + step + buttons.length) % buttons.length];
      next.focus();
      apply(next.dataset.themeOption, true);
    });
  });

  systemLight.addEventListener('change', () => {
    if (pref === 'auto') apply('auto');
  });

  apply(pref);
}
