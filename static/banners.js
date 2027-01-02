(() => {
    'use strict';
    const folder = new URL('images/banners/', document.currentScript.src);
    // The plain coloured ribbons are free for everyone. Every other banner is unlocked by the badge with
    // the same key; a glow sits on the light in its scene.
    const BANNERS = [
        { key: '', name: 'Plain' },
        { key: 'ink', name: 'Ink blue', drawn: true },
        { key: 'sage', name: 'Sage', drawn: true },
        { key: 'maroon', name: 'Maroon', drawn: true },
        { key: 'marigold', name: 'Marigold', drawn: true },
        { key: 'cat', name: 'Cat’s corner', needs: '10 approved in a row' },
        { key: '25', name: 'Green study', needs: '25 contributions', rare: true, glow: ['59% 50%', '255 190 96'] },
        { key: '50', name: 'Night library', needs: '50 contributions', rare: true, glow: ['58.5% 45%', '120 170 255'] },
        { key: '100', name: 'Golden hall', needs: '100 contributions', rare: true, glow: ['58.5% 46%', '255 196 110'] },
        { key: 'throne', name: 'Broken throne', needs: 'Throne Breaker badge', rare: true, lightning: true },
    ];
    // 'streak-50' is the banner unlocked by a 50-day streak; its lights are drawn by streak-banners.js.
    const streakDays = key => Number(/^streak-(\d+)$/.exec(key)?.[1]) || 0;
    const find = key => {
        const days = streakDays(key);
        return days ? { key, name: days === 1 ? '1 day streak' : `${days} day streak`, days } : BANNERS.find(banner => banner.key === key);
    };
    // Banners that administrators uploaded come from the server with their own pictures.
    const add = items => items.filter(item => item.kind === 'banner').forEach(item => {
        const known = BANNERS.findIndex(banner => banner.key === item.key);
        BANNERS.splice(known < 0 ? BANNERS.length : known, 1, item);
    });
    const address = name => find(name)?.art || new URL(`${name}.${find(name)?.drawn ? 'svg' : 'webp'}?v=1`, folder).href;
    const file = name => `url("${address(name)}")`;

    function strip(key) {
        const { rare, glow, lightning, days, frame } = find(key), ribbon = document.createElement('div');
        if (days) {
            ribbon.className = 'banner-strip is-streak';
            ribbon.append(StreakBanners.make(days, { ribbon: true }));
            return ribbon;
        }
        const layer = name => {
            const element = document.createElement('span');
            element.className = name;
            ribbon.append(element);
            return element;
        };
        ribbon.className = `banner-strip${rare ? ' is-rare' : ''}`;
        ribbon.style.setProperty('--banner', file(key));
        if (glow) {
            const light = layer('banner-glow');
            light.style.setProperty('--at', glow[0]);
            light.style.setProperty('--tone', glow[1]);
        }
        if (lightning) layer('banner-lightning').style.setProperty('--lightning', file(`${key}-lightning`));
        if (rare) layer('banner-sheen').style.setProperty('--frame', frame ? `url("${frame}")` : file(`${key}-frame`));
        return ribbon;
    }

    // The ribbon rolls in from the card's edge with its tail leading, and rolls back the same way.
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
    const AWAY = 'translateX(-106%)';
    function rollIn(ribbon, key, delay = 0) {
        if (calm.matches) return;
        const roll = ribbon.animate({ transform: [AWAY, 'none'] }, { duration: 1150, delay, easing: 'cubic-bezier(0.22, 0.9, 0.24, 1)', fill: 'backwards' });
        if (streakDays(key)) return;
        // Wait for the picture, so slow internet never rolls in an empty ribbon.
        roll.pause();
        const picture = new Image();
        picture.src = address(key);
        Promise.race([picture.decode(), new Promise(resolve => setTimeout(resolve, 2500))]).catch(() => {}).then(() => {
            if (roll.playState === 'paused') roll.play();
        });
    }
    function rollOut(ribbon) {
        if (calm.matches) return ribbon.remove();
        const from = getComputedStyle(ribbon).transform;
        ribbon.getAnimations().forEach(roll => roll.cancel());
        ribbon.animate({ transform: [from, AWAY] }, { duration: 420, easing: 'cubic-bezier(0.5, 0, 0.75, 0.4)', fill: 'forwards' }).finished.finally(() => ribbon.remove());
    }

    const small = key => find(key).small || address(find(key).drawn ? key : `${key}-small`);
    window.BookshelfBanners = { all: BANNERS, add, find, strip, small, rollIn, rollOut, calm };
})();
