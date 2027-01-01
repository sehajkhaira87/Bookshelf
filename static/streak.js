// The flame on the dashboard. On the first visit of a day it shows yesterday's flame, then grows into today's.
(() => {
    'use strict';
    const chip = document.querySelector('.streak-chip');
    if (!chip) return;
    const still = matchMedia('(prefers-reduced-motion: reduce)');
    const number = chip.querySelector('span'), days = Number(chip.dataset.days), from = Number(chip.dataset.from) || days;
    const flame = StreakFlame.light(chip.querySelector('i'), from), loader = document.getElementById('loader');

    // From day 25 the area around the flame glows in its colour.
    const warm = day => {
        const heat = [200, 100, 50, 25].find(level => day >= level);
        if (heat) chip.dataset.heat = heat;
    };

    warm(from);
    if (from === days) return;
    const grow = () => {
        flame.set(days);
        warm(days);
        // The ice needs a moment to break before the second day shows.
        setTimeout(() => {
            number.textContent = days;
            if (!still.matches) number.animate({ transform: ['translateY(9px) scale(0.6)', 'translateY(-2px) scale(1.3)', 'none'], opacity: [0, 1, 1] }, { duration: 520, easing: 'ease-out' });
        }, days === 2 ? 640 : 0);
    };
    const begin = () => {
        if (loader?.isConnected && !loader.classList.contains('hide-loader')) return;
        leaving.disconnect();
        setTimeout(grow, loader ? 1500 : 500);
    };
    const leaving = new MutationObserver(begin);
    if (loader) leaving.observe(loader, { attributes: true, attributeFilter: ['class'] });
    begin();
})();
