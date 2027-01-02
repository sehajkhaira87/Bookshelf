// The page behind a gift link: the moving banner or badge, the countdown, and a moment of celebration.
(() => {
    'use strict';
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const stage = document.querySelector('[data-draw]');
    if (stage) {
        const { draw: key, kind, uploaded } = stage.dataset, still = stage.querySelector('img'), items = JSON.parse(uploaded);
        if (kind === 'badge') {
            BookshelfBadges.add(items);
            const art = BookshelfBadges.detail(key, { earned: true });
            // An uploaded badge has a sharper picture for this large view.
            art.querySelector('img').src = still.src;
            art.className = `${art.className} gift-badge`;
            still.replaceWith(art);
            art.replaceChildren(art.querySelector('.badge-art'));
        } else {
            BookshelfBanners.add(items);
            const strip = BookshelfBanners.strip(key);
            still.replaceWith(strip);
            BookshelfBanners.rollIn(strip, key, 500);
        }
    }

    // The gift opens or closes by itself when its time comes.
    const clocks = [...document.querySelectorAll('[data-countdown]')];
    function tick() {
        clocks.forEach(clock => {
            const seconds = Math.floor((Date.parse(clock.dataset.countdown) - Date.now()) / 1000);
            if (seconds <= 0) {
                if (seconds > -5) setTimeout(() => location.reload(), 1200);
                clock.textContent = '';
                return;
            }
            const parts = [[Math.floor(seconds / 86400), 'day'], [Math.floor(seconds / 3600) % 24, 'hour'], [Math.floor(seconds / 60) % 60, 'minute'], [seconds % 60, 'second']];
            const first = parts.findIndex(([count]) => count), shown = parts.slice(first, first + 2).filter(([count]) => count);
            clock.textContent = `${clock.dataset.before ? `${clock.dataset.before} ` : ''}${shown.map(([count, unit]) => `${count} ${unit}${count === 1 ? '' : 's'}`).join(' ')}${clock.dataset.after || ''}`;
        });
    }
    if (clocks.length) {
        tick();
        setInterval(tick, 1000);
    }

    if (document.body.classList.contains('is-new') && !calm) {
        const card = document.querySelector('.gift-card').getBoundingClientRect(), colours = ['#f2c14e', '#d99a2b', '#fff3cf', '#8f2f2f', '#35598a', '#3f7a5a'];
        for (let i = 0; i < 46; i += 1) {
            const fleck = document.createElement('i'), side = i % 2 ? 1 : -1, far = 60 + Math.random() * 240, high = 120 + Math.random() * 220;
            fleck.className = 'gift-fleck';
            fleck.style.background = colours[i % colours.length];
            const x = card.left + card.width / 2 + side * card.width * .18, y = card.top + card.height * .3, turn = Math.random() * 720 - 360;
            document.body.append(fleck);
            fleck.animate([
                { transform: `translate(${x}px, ${y}px) scale(.3)`, opacity: 0 },
                { transform: `translate(${x + side * far * .7}px, ${y - high}px) rotate(${turn / 2}deg) rotateY(160deg)`, opacity: 1, offset: .32, easing: 'cubic-bezier(.35, 0, .75, .6)' },
                { transform: `translate(${x + side * far}px, ${innerHeight + 30}px) rotate(${turn}deg) rotateY(700deg)`, opacity: 1 },
            ], { duration: 2300 + Math.random() * 1500, delay: 700 + Math.random() * 220, easing: 'cubic-bezier(.1, .8, .3, 1)', fill: 'both' }).finished.finally(() => fleck.remove());
        }
    }
})();
