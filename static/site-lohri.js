// Lohri: a small bonfire on the homepage cards. Sparks rise from it, a click throws in popcorn and rewri,
// and with the room light off it lights the shelf.
// The UI editor chooses the season; site-snowfall.js loads this file when it is Lohri.
(() => {
    const still = matchMedia('(prefers-reduced-motion: reduce)'), phone = matchMedia('(max-width: 820px)');
    const random = (low, high) => low + Math.random() * (high - low);

    // While the fire burns, the cat stays beside it and has its own lines.
    const season = {
        guide: false,
        lines: {
            arrive: ['Happy Lohri. Sit. Warm your hands.'],
            shelf: ['Popcorn for the fire. Peanuts for me.'],
            joke: ['Burn the stress. Not the notes.'],
            order: ['Winter is leaving. Your syllabus isn\u2019t.']
        }
    };

    function create(host, preview = false) {
        const canvas = document.createElement('canvas'), ink = canvas.getContext('2d'), feed = document.createElement('button');
        canvas.className = 'site-snowfall' + (preview ? ' site-snowfall-preview' : '');
        canvas.setAttribute('aria-hidden', 'true');
        feed.type = 'button';
        feed.setAttribute('aria-label', 'Throw popcorn into the Lohri fire');
        feed.style.cssText = 'position:fixed;left:0;top:0;z-index:31;padding:0;border:0;background:none;border-radius:40%;cursor:pointer;-webkit-tap-highlight-color:transparent';
        const hero = preview ? null : document.querySelector('.hero'), below = preview ? null : document.querySelector('.page2');
        let width = 0, height = 0, frame = 0, last = 0, shown = 0, night = 0, boost = 0, enabled = false, leaving = false;
        let sparks = [], treats = [], due = 0;

        // Where the fire stands: left of the cat's landing place, in the clear space on the cards.
        function spot() {
            if (preview) return { x: width * .24, y: height - 16, size: 60 };
            if (phone.matches) {
                const card = document.querySelector('.card-active')?.getBoundingClientRect();
                return card && { x: card.left + 27, y: card.top + 2, size: 38 };
            }
            const card = document.querySelector('.features-container')?.getBoundingClientRect(), shelf = document.querySelector('.hero-image img')?.getBoundingClientRect();
            // Smaller on laptops, where the heading comes close.
            const [size, away] = width < 1400 ? [.122, .355] : [.165, .39];
            return card && shelf && { x: Math.max(card.left + shelf.width * .12, shelf.left - shelf.width * away), y: card.top + 2, size: shelf.width * size };
        }

        function resize() {
            if (!canvas.isConnected) return;
            width = preview ? host.clientWidth : innerWidth; height = preview ? host.clientHeight : innerHeight;
            const ratio = Math.min(devicePixelRatio || 1, 2);
            canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
            ink.setTransform(ratio, 0, 0, ratio, 0, 0);
        }

        function spark(at, lively) {
            sparks.push({ x: at.x + random(-.22, .22) * at.size, y: at.y - at.size * random(.3, .7), vx: random(-12, 12) * (lively ? 3.2 : 1), vy: -random(34, 78) * (lively ? 1.7 : 1),
                size: random(.9, 2.1) * (phone.matches ? .8 : 1.1), age: 0, life: random(1.6, 3.8), phase: random(0, 6.28), hot: Math.random() });
        }

        function log(x1, y1, x2, y2, r) {
            const along = Math.atan2(y2 - y1, x2 - x1), long = Math.hypot(x2 - x1, y2 - y1);
            ink.save(); ink.translate(x1, y1); ink.rotate(along);
            const bark = ink.createLinearGradient(0, -r, 0, r);
            bark.addColorStop(0, '#8A5A36'); bark.addColorStop(.45, '#6B4127'); bark.addColorStop(1, '#3E2415');
            ink.fillStyle = bark; ink.beginPath(); ink.roundRect(0, -r, long, r * 2, r * .7); ink.fill();
            ink.fillStyle = '#D9AE78'; ink.beginPath(); ink.ellipse(long - r * .35, 0, r * .55, r * .92, 0, 0, 6.3); ink.fill();
            ink.strokeStyle = '#A8763F'; ink.lineWidth = Math.max(.5, r * .13); ink.beginPath(); ink.ellipse(long - r * .35, 0, r * .28, r * .5, 0, 0, 6.3); ink.stroke();
            ink.restore();
        }

        const tongues = [[-.2, .4, .56, 1.3], [.2, .4, .64, 4.1], [-.03, .56, 1.08, 0], [.1, .36, .82, 2.6]];
        function flames(s, now) {
            const lift = 1 + boost * .5;
            for (const [scale, foot, top, bottom] of [[1, 0, '#F6A13A', '#E4582A'], [.74, .02, '#FFC24D', '#F58A2E'], [.46, .03, '#FFF3C4', '#FFD366']]) {
                const fill = ink.createLinearGradient(0, -s * scale * lift, 0, 0);
                fill.addColorStop(0, top); fill.addColorStop(1, bottom);
                ink.fillStyle = fill;
                // Each layer melts a little into the one behind it.
                ink.shadowColor = top; ink.shadowBlur = s * .1;
                for (const [offset, wide, tall, phase] of tongues) {
                    const flick = .5 + .5 * Math.sin(now * 7.3 + phase * 3), slow = Math.sin(now * 2.6 + phase * 2);
                    const h = s * tall * scale * lift * (.84 + .13 * flick + .07 * slow), w = s * wide * (scale * .72 + .28), x = s * offset * scale;
                    const sway = s * scale * (.07 * Math.sin(now * 3.4 + phase) + .045 * Math.sin(now * 6.1 + phase * 1.7));
                    ink.beginPath(); ink.moveTo(x - w / 2, -s * foot);
                    ink.bezierCurveTo(x - w * .92, -h * .3, x - w * .3 + sway * .2, -h * .56, x + sway, -h);
                    ink.bezierCurveTo(x + w * .06 + sway * .7, -h * .66, x + w * .96, -h * .4, x + w / 2, -s * foot);
                    ink.quadraticCurveTo(x, s * .07 * scale, x - w / 2, -s * foot); ink.fill();
                }
            }
            ink.shadowBlur = 0; ink.shadowColor = 'transparent';
        }

        function treat({ kind, x, y, turn, size }) {
            ink.save(); ink.translate(x, y); ink.rotate(turn);
            if (kind) { // Rewri: a small sesame sweet.
                ink.fillStyle = '#D9A866'; ink.beginPath(); ink.ellipse(0, 0, size * .62, size * .5, 0, 0, 6.3); ink.fill();
                ink.fillStyle = '#FFF3D6';
                for (const [a, b] of [[-.26, -.1], [.08, -.22], [.28, .06], [-.06, .2], [0, -.02]]) { ink.beginPath(); ink.ellipse(a * size, b * size, size * .09, size * .06, a * 4, 0, 6.3); ink.fill(); }
            } else {
                for (const [a, b, r, colour] of [[0, .22, .3, '#E9B95F'], [-.28, -.04, .34, '#FFF6E0'], [.26, 0, .33, '#FFF1D2'], [0, -.26, .35, '#FFFBEF']]) { ink.fillStyle = colour; ink.beginPath(); ink.arc(a * size, b * size, r * size, 0, 6.3); ink.fill(); }
            }
            ink.restore();
        }

        function toss() {
            const at = spot();
            if (!at || treats.length > 30) return;
            const from = phone.matches ? 1 : -1; // Thrown from the open side, away from the cat.
            for (let i = 0; i < (phone.matches ? 7 : 11); i++) {
                const time = random(.55, .8), x = at.x + from * at.size * random(1.2, 1.8) * (phone.matches ? .8 : 1), y = at.y - at.size * random(.45, .95), goal = at.x + random(-.2, .2) * at.size;
                treats.push({ kind: Math.random() < .38, x, y, vx: (goal - x) / time, vy: (at.y - at.size * .3 - y - 450 * time * time) / time, age: -i * .035, time, turn: random(0, 6), spin: random(-9, 9), size: at.size * random(.085, .115) + (phone.matches ? 2 : 0) });
            }
        }

        function tick(time) {
            frame = requestAnimationFrame(tick);
            const now = time / 1000, step = Math.min(now - (last || now), .04);
            last = now; shown = Math.max(0, Math.min(1, shown + (leaving ? -step / 1.2 : step / 1.6)));
            if (leaving && !shown) { enabled = leaving = false; sync(); return; }
            night += ((hero?.classList.contains('lights-off') ? 1 : 0) - night) * Math.min(1, step * 2);
            boost = Math.max(0, boost - step * .85);
            if (!width || !height) { resize(); return; }
            ink.clearRect(0, 0, width, height);
            const at = spot(), cover = below && !phone.matches ? below.getBoundingClientRect().top : Infinity;
            feed.hidden = !at || at.y > cover;
            if (!at) return;
            const s = at.size, button = [s * 1.15, s * 1.25];
            feed.style.width = `${button[0]}px`; feed.style.height = `${button[1]}px`;
            feed.style.transform = `translate(${(at.x - button[0] / 2).toFixed(1)}px, ${(at.y - button[1]).toFixed(1)}px)`;
            ink.save();
            if (cover < height) { ink.beginPath(); ink.rect(0, 0, width, Math.max(0, cover)); ink.clip(); }
            const flicker = .9 + .06 * Math.sin(now * 9.1) + .04 * Math.sin(now * 14.7 + 2) + boost * .22;

            // Its light: a small warm pool by day, the whole corner of the room by night.
            const glow = (reach, strength, colour, y) => {
                const light = ink.createRadialGradient(at.x, y, 0, at.x, y, reach);
                light.addColorStop(0, `rgba(${colour},${strength})`); light.addColorStop(.35, `rgba(${colour},${strength * .42})`); light.addColorStop(1, `rgba(${colour},0)`);
                ink.fillStyle = light; ink.fillRect(at.x - reach, y - reach, reach * 2, reach * 2);
            };
            ink.globalAlpha = shown;
            glow(s * 2.1 * flicker, .26 * (1 - night * .5), '255,150,60', at.y - s * .4);
            if (night > .01) {
                ink.globalCompositeOperation = 'lighter';
                ink.globalAlpha = shown * night * flicker;
                glow(Math.max(width * .5, 420), .36, '255,136,52', at.y - s * .6);
                glow(s * 3.4, .34, '255,176,84', at.y - s * .5);
                ink.globalCompositeOperation = 'source-over';
                ink.globalAlpha = shown;
            }

            ink.save(); ink.translate(at.x, at.y);
            ink.fillStyle = 'rgba(60,32,14,.2)'; ink.beginPath(); ink.ellipse(0, 0, s * .56, s * .055, 0, 0, 6.3); ink.fill();
            const r = s * .068;
            log(s * .3, -s * .05, -s * .47, -s * .25, r); log(-s * .3, -s * .05, s * .47, -s * .26, r);
            flames(s, now);
            log(-s * .4, -r * .95, s * .42, -r * .95, r * 1.05);
            ink.restore();

            due += step * (phone.matches ? 4 : 7);
            while (due > 1) { due--; spark(at, false); }
            sparks = sparks.filter(one => {
                one.age += step; one.vy *= 1 - step * .16; one.vx += Math.sin(now * 2 + one.phase) * 16 * step;
                one.x += one.vx * step; one.y += one.vy * step;
                const left = 1 - one.age / one.life;
                if (left <= 0) return false;
                ink.globalAlpha = shown * Math.min(1, left * 1.7) * (.7 + .3 * Math.sin(now * 11 + one.phase));
                ink.fillStyle = one.hot > .5 ? '#F0762B' : night > .5 ? '#FFC567' : '#E2591F';
                ink.beginPath(); ink.arc(one.x, one.y, one.size * (.5 + left * .5), 0, 6.3); ink.fill();
                return true;
            });

            ink.globalAlpha = shown;
            treats = treats.filter(one => {
                one.age += step;
                if (one.age < 0) return true;
                one.vy += 900 * step; one.x += one.vx * step; one.y += one.vy * step; one.turn += one.spin * step;
                if (one.age >= one.time) { boost = Math.min(1, boost + .16); for (let i = 0; i < 3; i++) spark(at, true); return false; }
                treat(one);
                return true;
            });
            ink.restore();
        }

        function sync() {
            cancelAnimationFrame(frame);
            frame = last = 0;
            const lit = enabled && !still.matches;
            if (!preview) window.bookshelfSeason = lit ? season : undefined;
            if (!lit) { canvas.remove(); feed.remove(); sparks = []; treats = []; shown = 0; return; }
            if (!canvas.isConnected) { host.append(canvas); if (!preview) host.append(feed); resize(); }
            if (!document.hidden) frame = requestAnimationFrame(tick);
        }

        feed.addEventListener('click', toss);
        addEventListener('resize', resize);
        document.addEventListener('visibilitychange', sync);
        still.addEventListener('change', sync);
        window.addEventListener('bookshelf:creatorschange', event => { feed.style.visibility = canvas.style.visibility = event.detail.active ? 'hidden' : ''; });
        return {
            setEnabled(value) { enabled = value === true; leaving = false; sync(); },
            fadeOut() { if (canvas.isConnected) leaving = true; else { enabled = false; sync(); } }
        };
    }

    window.BookshelfLohri = { create };
})();
