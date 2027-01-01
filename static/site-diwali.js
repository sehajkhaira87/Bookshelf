// Diwali: clay diyas along the bookshelf and one on the homepage cards. When the room light goes off they catch,
// one after another, and now and then a quiet golden firework opens over the room. On phones, which have no room light,
// the diyas are lit from the start and a tap sends up a firework.
// The UI editor chooses the season; site-snowfall.js loads this file when it is Diwali.
(() => {
    const still = matchMedia('(prefers-reduced-motion: reduce)'), phone = matchMedia('(max-width: 820px)');
    const random = (low, high) => low + Math.random() * (high - low);
    // The cat stays by its diya and has its own lines.
    const season = {
        guide: false,
        get lines() {
            return phone.matches ? small : wide;
        }
    };
    const shared = {
        shelf: ['Only silent crackers. I have ears.'],
        joke: ['You cleaned the house. Now the syllabus.'],
        order: ['The dark lost today. So will your exams.']
    };
    const small = { arrive: ['Happy Diwali. Tap the diya.'], ...shared }, wide = { arrive: ['Happy Diwali. Switch off the light.'], ...shared };

    function create(host, preview = false) {
        const canvas = document.createElement('canvas'), ink = canvas.getContext('2d'), touch = document.createElement('button');
        canvas.className = 'site-snowfall' + (preview ? ' site-snowfall-preview' : '');
        canvas.setAttribute('aria-hidden', 'true');
        touch.type = 'button';
        touch.setAttribute('aria-label', 'Light the diyas');
        touch.style.cssText = 'position:fixed;left:0;top:0;z-index:31;padding:0;border:0;background:none;border-radius:40%;cursor:pointer;-webkit-tap-highlight-color:transparent';
        const hero = preview ? null : document.querySelector('.hero'), below = preview ? null : document.querySelector('.page2');
        let width = 0, height = 0, frame = 0, last = 0, shown = 0, night = 0, wave = 0, asked = false, enabled = false, leaving = false;
        let motes = [], sparks = [], rockets = [], stars = [], due = 0, haze = 0;
        // Fireworks are drawn here and left to fade, which gives them their long trails.
        const sky = document.createElement('canvas'), brush = sky.getContext('2d');
        const flames = []; // How far each diya is lit, and when it may change.

        // The first diya is the large one beside the cat; the rest follow in the order they catch.
        function places() {
            if (preview) {
                const shelf = Math.min(width * .58, 230), left = width - shelf;
                return [{ x: width * .26, y: height - 14, size: 34 }, ...[.1, .26, .42, .58].map(at => ({ x: left + shelf * at, y: 27, size: 13 }))];
            }
            const shelf = document.querySelector('.hero-image img')?.getBoundingClientRect();
            const card = document.querySelector(phone.matches ? '.card-active' : '.features-container')?.getBoundingClientRect();
            if (!shelf || !card) return [];
            if (phone.matches) return [{ x: card.left + 27, y: card.top + 2, size: 25 }, ...[.08, .24, .4, .56].map(at => ({ x: shelf.left + shelf.width * at, y: shelf.top + 2, size: 13 }))];
            const big = shelf.width * (width < 1400 ? .072 : .085);
            return [{ x: Math.max(card.left + big * 1.5, shelf.left - shelf.width * .37), y: card.top + 2, size: big },
                ...[.12, .216, .312, .408, .504, .6].map(at => ({ x: shelf.left + shelf.width * at, y: shelf.top + 3, size: shelf.width * .043 }))];
        }

        function resize() {
            if (!canvas.isConnected) return;
            width = preview ? host.clientWidth : innerWidth; height = preview ? host.clientHeight : innerHeight;
            const ratio = Math.min(devicePixelRatio || 1, 2);
            canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
            ink.setTransform(ratio, 0, 0, ratio, 0, 0);
            const fine = Math.min(ratio, 1.5);
            sky.width = Math.round(width * fine); sky.height = Math.round(height * fine);
            brush.setTransform(fine, 0, 0, fine, 0, 0); brush.lineCap = 'round';
        }

        // A small clay lamp seen from the side, with a pinched lip for the wick.
        function lamp(s, lit) {
            ink.fillStyle = `rgba(60,32,14,${.2 * (1 - night)})`; ink.beginPath(); ink.ellipse(0, 0, s * .5, s * .06, 0, 0, 6.3); ink.fill();
            const clay = ink.createLinearGradient(0, -s * .42, 0, 0);
            clay.addColorStop(0, '#D27A45'); clay.addColorStop(.5, '#B4572E'); clay.addColorStop(1, '#7E371C');
            const bowl = new Path2D();
            bowl.moveTo(-s * .5, -s * .36); bowl.quadraticCurveTo(-s * .44, -s * .06, -s * .17, -s * .02); bowl.lineTo(s * .17, -s * .02);
            bowl.quadraticCurveTo(s * .42, -s * .07, s * .56, -s * .42); bowl.quadraticCurveTo(s * .3, -s * .3, -s * .5, -s * .36);
            ink.fillStyle = clay; ink.fill(bowl);
            // Oil inside, just showing over the rim.
            ink.fillStyle = '#5A2814'; ink.beginPath(); ink.moveTo(-s * .5, -s * .36); ink.quadraticCurveTo(0, -s * .47, s * .56, -s * .42); ink.quadraticCurveTo(s * .3, -s * .3, -s * .5, -s * .36); ink.fill();
            ink.strokeStyle = '#E9A065'; ink.lineWidth = Math.max(.5, s * .028); ink.beginPath(); ink.moveTo(-s * .5, -s * .36); ink.quadraticCurveTo(s * .3, -s * .3, s * .56, -s * .42); ink.stroke();
            if (s > 18) { ink.fillStyle = '#F3CB7E'; for (const at of [-.28, -.1, .08, .26]) { ink.beginPath(); ink.arc(s * at, -s * (.17 + at * at * .35), s * .026, 0, 6.3); ink.fill(); } }
            if (night > .01) { ink.fillStyle = `rgba(24,13,8,${night * (.62 - lit * .4)})`; ink.fill(bowl); }
            ink.strokeStyle = lit > .3 ? '#5B3A22' : '#E8DCC4'; ink.lineWidth = Math.max(.8, s * .045); ink.lineCap = 'round';
            ink.beginPath(); ink.moveTo(s * .3, -s * .36); ink.lineTo(s * .47, -s * .47); ink.stroke();
        }

        function flame(s, lit, now, i) {
            const h = s * .74 * lit * (1 + wave * .35) * (.94 + .06 * Math.sin(now * 8.3 + i * 2.1)), w = s * .27 * Math.min(1, lit * 1.3), sway = s * .035 * Math.sin(now * 2.7 + i * 1.7) + s * .015 * Math.sin(now * 7.1 + i);
            ink.save(); ink.translate(s * .47, -s * .45);
            for (const [scale, top, bottom] of [[1, '#FFB23E', '#F07A24'], [.62, '#FFE9A6', '#FFC64F']]) {
                const fill = ink.createLinearGradient(0, -h * scale, 0, 0);
                fill.addColorStop(0, top); fill.addColorStop(1, bottom);
                ink.fillStyle = fill; ink.shadowColor = '#FFB23E'; ink.shadowBlur = s * .12;
                const a = w * scale, b = h * scale;
                ink.beginPath(); ink.moveTo(0, 0); ink.bezierCurveTo(-a * .95, -b * .14, -a * .5, -b * .5, sway * scale, -b); ink.bezierCurveTo(a * .5, -b * .5, a * .95, -b * .14, 0, 0); ink.fill();
            }
            ink.restore();
        }

        function glow(x, y, reach, strength, colour) {
            const light = ink.createRadialGradient(x, y, 0, x, y, reach);
            light.addColorStop(0, `rgba(${colour},${strength})`); light.addColorStop(.32, `rgba(${colour},${strength * .4})`); light.addColorStop(1, `rgba(${colour},0)`);
            ink.fillStyle = light; ink.fillRect(x - reach, y - reach, reach * 2, reach * 2);
        }

        function burst(at) {
            for (let i = 0; i < 14; i++) {
                const angle = random(-2.7, -.44), speed = random(26, 84);
                sparks.push({ x: at.x + at.size * .47, y: at.y - at.size * .8, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, age: 0, life: random(.7, 1.5), size: random(.8, 1.7) });
            }
        }

        // Gold above all, with a little rose and ivory. Deeper shades where the page behind is pale.
        const nightGold = [['#FFB02E', '#FFD27A'], ['#F79A1E', '#FFC45A'], ['#F2876A', '#FFC79A']], dayGold = [['#D9962B', '#EDB94F'], ['#C9762F', '#E6A650']];

        // Open sky: beside the shelf, above the cards.
        function launch(all) {
            const shelf = document.querySelector('.hero-image img')?.getBoundingClientRect();
            if (!shelf || rockets.length + new Set(stars.map(star => star.shell)).size > 2) return;
            const tiny = phone.matches, x = tiny ? random(.12, .34) * width : random(.13, Math.max(.3, (shelf.left - 205) / width)) * width;
            const y = tiny ? shelf.top + random(.12, .42) * shelf.height : random(.17, .4) * height, from = all[0].y;
            const choice = night > .5 ? nightGold : dayGold;
            rockets.push({ x, y, from, side: random(-26, 26) * (tiny ? .4 : 1), age: 0, life: random(.8, 1.05), colours: choice[Math.floor(Math.random() * choice.length)], reach: tiny ? random(48, 60) : random(130, 185) * Math.min(1.15, width / 1440) });
        }

        // A ball of stars seen from the side: thrown out evenly in every direction, so the middle fills in too.
        function open({ x, y, colours, reach }) {
            const shell = {}, many = phone.matches ? 58 : 128;
            for (let i = 0; i < many; i++) {
                const angle = i * 2.39996 + random(-.12, .12), depth = 1 - 2 * (i + .5) / many, across = Math.sqrt(1 - depth * depth), speed = reach * 2.35 * random(.88, 1.04);
                stars.push({ shell, x, y, vx: Math.cos(angle) * across * speed, vy: Math.sin(angle) * across * speed, age: 0, life: random(1.5, 2.5), colour: colours[Math.random() < .3 ? 1 : 0], wide: (phone.matches ? .8 : 1.15) * random(.7, 1.15), blink: random(0, 6.28) });
            }
            stars.push({ shell, flash: true, x, y, reach, age: 0, life: .7 });
        }

        function fireworks(step, now, all) {
            if (night > .9 && !preview) {
                due ||= now + 2.8; // Once the diyas have caught.
                if (now > due) { launch(all); due = now + random(5, 8); }
            } else due = 0;
            haze = rockets.length || stars.length ? 1 : Math.max(0, haze - step * 1.1);
            if (!haze) return;
            brush.globalCompositeOperation = 'destination-out';
            brush.globalAlpha = 1 - Math.exp(-step * 3.1);
            brush.fillRect(0, 0, width, height);
            brush.globalCompositeOperation = night > .5 ? 'lighter' : 'source-over';
            rockets = rockets.filter(one => {
                one.age += step;
                const t = Math.min(1, one.age / one.life), rise = 1 - (1 - t) ** 2.1, x = one.x + one.side * (1 - rise), y = one.from + (one.y - one.from) * rise;
                brush.globalAlpha = .75 * (1 - t * .5); brush.strokeStyle = one.colours[0]; brush.lineWidth = phone.matches ? .9 : 1.2;
                brush.beginPath(); brush.moveTo(one.px ?? x, one.py ?? y); brush.lineTo(x, y); brush.stroke();
                one.px = x; one.py = y;
                if (t === 1) open(one);
                return t < 1;
            });
            stars = stars.filter(one => {
                one.age += step;
                const left = 1 - one.age / one.life;
                if (left <= 0) return false;
                if (one.flash) { ink.globalAlpha = shown * left * left; if (night > .5) ink.globalCompositeOperation = 'lighter'; glow(one.x, one.y, one.reach * 2, night > .5 ? .3 : .22, '255,204,120'); ink.globalCompositeOperation = 'source-over'; return true; }
                // Quick at first, then hanging and drooping like a willow.
                const px = one.x, py = one.y, drag = Math.exp(-2.35 * step);
                one.vx *= drag; one.vy = one.vy * drag + (phone.matches ? 26 : 62) * step;
                one.x += one.vx * step; one.y += one.vy * step;
                const twinkle = left < .5 ? .35 + .65 * Math.abs(Math.sin(now * 10 + one.blink)) : 1;
                brush.globalAlpha = Math.min(1, left * 1.6) * twinkle; brush.strokeStyle = one.colour; brush.lineWidth = one.wide * (.5 + left * .7);
                brush.beginPath(); brush.moveTo(px, py); brush.lineTo(one.x, one.y); brush.stroke();
                return true;
            });
            if (night > .5) ink.globalCompositeOperation = 'lighter';
            ink.globalAlpha = shown * haze;
            ink.drawImage(sky, 0, 0, width, height);
            ink.globalCompositeOperation = 'source-over';
            if (haze < .02) { haze = 0; brush.clearRect(0, 0, width, height); }
        }

        function tick(time) {
            frame = requestAnimationFrame(tick);
            const now = time / 1000, step = Math.min(now - (last || now), .04);
            last = now; shown = Math.max(0, Math.min(1, shown + (leaving ? -step / 1.2 : step / 1.4)));
            if (leaving && !shown) { enabled = leaving = false; sync(); return; }
            const dark = Boolean(hero?.classList.contains('lights-off'));
            night += ((dark ? 1 : 0) - night) * Math.min(1, step * 2);
            wave = Math.max(0, wave - step * 1.1);
            if (!width || !height) { resize(); return; }
            ink.clearRect(0, 0, width, height);
            const all = places(), cover = below && !phone.matches ? below.getBoundingClientRect().top : Infinity;
            const first = all[0];
            touch.hidden = !first || first.y > cover;
            if (!first) return;
            const reach = Math.max(first.size * 1.5, 44);
            touch.style.width = touch.style.height = `${reach}px`;
            touch.style.transform = `translate(${(first.x - reach / 2).toFixed(1)}px, ${(first.y - reach).toFixed(1)}px)`;
            ink.save();
            if (cover < height) { ink.beginPath(); ink.rect(0, 0, width, Math.max(0, cover)); ink.clip(); }

            // The large one always burns; the others wait for the dark, or to be asked.
            const wanted = dark || asked || preview || phone.matches;
            all.forEach((place, i) => {
                const own = flames[i] ||= { lit: 0, since: 0, want: null }, want = i === 0 || wanted;
                if (own.want !== want) { own.want = want; own.since = now + (want ? (i ? .5 + i * .26 : .4) : (all.length - i) * .07); }
                if (now >= own.since) own.lit += ((want ? 1 : 0) - own.lit) * Math.min(1, step * (want ? 5 : 9));
                place.lit = own.lit < .01 ? 0 : own.lit;
            });

            ink.globalAlpha = shown;
            all.forEach((place, i) => {
                if (!place.lit) return;
                const x = place.x + place.size * .47, y = place.y - place.size * .75, flicker = .93 + .05 * Math.sin(now * 7.7 + i * 2.3) + .02 * Math.sin(now * 13 + i) + wave * .2;
                glow(x, y, place.size * 2.3 * flicker, .3 * place.lit * (1 - night * .5), '255,178,80');
                if (night > .01) {
                    ink.globalCompositeOperation = 'lighter';
                    ink.globalAlpha = shown * night * flicker * place.lit;
                    glow(x, y, i ? place.size * 8.5 : place.size * 8, i ? .2 : .34, '255,158,66');
                    glow(x, y, place.size * 2.6, .42, '255,196,104');
                    ink.globalCompositeOperation = 'source-over';
                    ink.globalAlpha = shown;
                }
            });
            all.forEach((place, i) => {
                ink.save(); ink.translate(place.x, place.y);
                lamp(place.size, place.lit);
                if (place.lit) flame(place.size, place.lit, now, i);
                ink.restore();
            });

            fireworks(step, now, all);

            // Golden specks, slow and few.
            const count = preview ? 7 : phone.matches ? 9 : 18;
            while (motes.length < count) motes.push({ x: Math.random(), y: Math.random(), size: random(.7, 1.6), pace: random(.5, 1.1), phase: random(0, 6.28), rise: random(5, 13) });
            for (const mote of motes) {
                mote.y -= mote.rise * step / height;
                if (mote.y < -.02) { mote.y = 1.02; mote.x = Math.random(); }
                const shine = .5 + .5 * Math.sin(now * mote.pace + mote.phase);
                ink.globalAlpha = shown * shine * (.55 + night * .3);
                ink.fillStyle = night > .5 ? '#FFD27A' : '#D99A2E';
                ink.beginPath(); ink.arc(mote.x * width + Math.sin(now * .4 + mote.phase) * 14, mote.y * height, mote.size, 0, 6.3); ink.fill();
            }
            sparks = sparks.filter(one => {
                one.age += step; one.vy += 46 * step; one.x += one.vx * step; one.y += one.vy * step;
                const left = 1 - one.age / one.life;
                if (left <= 0) return false;
                ink.globalAlpha = shown * left; ink.fillStyle = night > .5 ? '#FFDB8E' : '#EFA52F';
                ink.beginPath(); ink.arc(one.x, one.y, one.size, 0, 6.3); ink.fill();
                return true;
            });
            ink.restore();
        }

        function sync() {
            cancelAnimationFrame(frame);
            frame = last = 0;
            const lit = enabled && !still.matches;
            if (!preview) window.bookshelfSeason = lit ? season : undefined;
            if (!lit) { canvas.remove(); touch.remove(); sparks = []; rockets = []; stars = []; flames.length = 0; shown = 0; asked = false; return; }
            if (!canvas.isConnected) { host.append(canvas); if (!preview) host.append(touch); resize(); }
            if (!document.hidden) frame = requestAnimationFrame(tick);
        }

        touch.addEventListener('click', () => { const all = places(); if (all.length) { burst(all[0]); launch(all); } wave = 1; asked = true; });
        addEventListener('resize', resize);
        document.addEventListener('visibilitychange', sync);
        still.addEventListener('change', sync);
        window.addEventListener('bookshelf:lightchange', event => { if (event.detail.on) asked = false; });
        window.addEventListener('bookshelf:creatorschange', event => { touch.style.visibility = canvas.style.visibility = event.detail.active ? 'hidden' : ''; });
        return {
            setEnabled(value) { enabled = value === true; leaving = false; sync(); },
            fadeOut() { if (canvas.isConnected) leaving = true; else { enabled = false; sync(); } }
        };
    }

    window.BookshelfDiwali = { create };
})();
