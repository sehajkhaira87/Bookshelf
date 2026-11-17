const themeButton = document.querySelector('.admin-theme');
const themeRoot = document.documentElement;
const darkPreference = window.matchMedia('(prefers-color-scheme: dark)');

function syncThemeButton() {
    const isDark = (themeRoot.dataset.theme || (darkPreference.matches ? 'dark' : 'light')) === 'dark';
    themeButton.setAttribute('aria-pressed', String(isDark));
}

themeButton.hidden = false;
syncThemeButton();
darkPreference.addEventListener('change', syncThemeButton);
themeButton.addEventListener('click', () => {
    const theme = themeButton.getAttribute('aria-pressed') === 'true' ? 'light' : 'dark';
    themeRoot.dataset.theme = theme;
    try { localStorage.setItem('bookshelf_admin_theme', theme); } catch (_) {}
    syncThemeButton();
});

const menu = document.querySelector('.admin-menu');
if (menu) {
    menu.hidden = false;
    menu.addEventListener('click', () => {
        menu.setAttribute('aria-expanded', String(menu.getAttribute('aria-expanded') === 'false'));
    });
    menu.closest('.admin-rail').addEventListener('keydown', event => {
        if (event.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true' && menu.offsetWidth) {
            menu.setAttribute('aria-expanded', 'false');
            menu.focus();
        }
    });
}
