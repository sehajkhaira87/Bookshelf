// Autumn: a few leaves drift down the homepage, and some rest a while on the bookshelf and the cards.
// The student dashboard gets only a handful, so they never distract from the work there.
// The UI editor chooses the season; site-snowfall.js loads this file when it is autumn.
(() => {
    const still = matchMedia('(prefers-reduced-motion: reduce)'), phone = matchMedia('(max-width: 820px)');
    const random = (low, high) => low + Math.random() * (high - low);
    const colours = [['#EBA04A', '#CF7A2E'], ['#D9683A', '#B84A28'], ['#F2C262', '#D99B3C'], ['#C98A4E', '#A46A35'], ['#E3823F', '#C2612B']];
    const SIZE = 96; // Drawn large, shown small, so the edges stay crisp.

    // Two plain leaves, drawn once per colour: a slim one and a broader, softly toothed one.
    function draw(kind, [face, vein]) {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = SIZE;
        const ink = canvas.getContext('2d');
        ink.translate(SIZE / 2, SIZE / 2);
        const blade = new Path2D(kind
            ? 'M0 -40C5 -35 9 -33 15 -30C15 -25 19 -21 25 -17C23 -11 26 -5 29 1C24 5 24 11 23 17C16 18 10 23 0 29C-10 23 -16 18 -23 17C-24 11 -24 5 -29 1C-26 -5 -23 -11 -25 -17C-19 -21 -15 -25 -15 -30C-9 -33 -5 -35 0 -40Z'
            : 'M0 -42C13 -30 19 -14 17 2C15 16 8 25 0 31C-8 25 -15 16 -17 2C-19 -14 -13 -30 0 -42Z');
        const shade = ink.createLinearGradient(-22, -34, 22, 30);
        shade.addColorStop(0, face); shade.addColorStop(1, vein);
        ink.fillStyle = shade; ink.fill(blade);
        // One half catches a little more light.
        ink.save(); ink.clip(blade); ink.fillStyle = 'rgba(255,236,200,.13)'; ink.fillRect(-40, -46, 40, 90); ink.restore();
        ink.strokeStyle = 'rgba(92,46,18,.62)'; ink.lineCap = 'round'; ink.lineWidth = 2;
        ink.beginPath(); ink.moveTo(0, -34); ink.quadraticCurveTo(1, 8, -2, 43); ink.stroke();
        ink.lineWidth = 1; ink.globalAlpha = .55; ink.beginPath();
        for (const y of [-20, -7, 6]) for (const side of [-1, 1]) { ink.moveTo(0, y + 7); ink.quadraticCurveTo(side * 6, y + 2, side * (kind ? 17 : 11), y - 6); }
        ink.stroke();
        return canvas;
    }
    let leaves;
    const pictures = () => leaves ||= colours.flatMap(colour => [draw(0, colour), draw(1, colour)]);

    function create(host, preview = false) {
        const canvas = document.createElement('canvas'), ink = canvas.getContext('2d');
        canvas.className = 'site-snowfall' + (preview ? ' site-snowfall-preview' : '');
        canvas.setAttribute('aria-hidden', 'true');
        let width = 0, height = 0, falling = [], frame = 0, last = 0, shown = 0, night = 0, enabled = false, leaving = false;
        const hero = preview ? null : document.querySelector('.hero'), below = preview ? null : document.querySelector('.page2');
        const small = () => preview || phone.matches, quiet = !preview && Boolean(document.querySelector('.dashboard-flow'));

        const fresh = anywhere => {
            const depth = Math.random();
            return {
                picture: pictures()[Math.floor(Math.random() * leaves.length)], depth, x: random(.02, .98), y: anywhere ? random(-.5, .9) : random(-.35, -.06),
                size: (small() ? 17 : 24) + depth * (small() ? 11 : 18), speed: 26 + depth * 30, swing: random(22, 46), pace: random(.75, 1.25), phase: random(0, 6.28),
                lean: random(-.5, .5), flip: random(.5, 1.1), lands: Math.random() < .5, rest: null
            };
        };

        function resize() {
            if (!canvas.isConnected) return;
            width = preview ? host.clientWidth : innerWidth; height = preview ? host.clientHeight : innerHeight;
            if (!width || !height) return;
            const ratio = Math.min(devicePixelRatio || 1, 2);
            canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
            ink.setTransform(ratio, 0, 0, ratio, 0, 0);
            const count = quiet ? (phone.matches ? 4 : 8) : small() ? 9 : Math.round(Math.min(20, Math.max(13, width / 85)));
            while (falling.length < count) falling.push(fresh(true));
            falling.length = count;
        }

        // Flat edges a leaf can lie on: the level part of the shelf, and the top of the cards.
        function ledges() {
            if (preview) return [];
            const shelf = document.querySelector('.hero-image img'), card = document.querySelector(phone.matches ? '.card-active' : '.features-container');
            return [shelf && [shelf, .03, .63, 2], card && [card, .06, .94, 0]].filter(Boolean).map(([element, from, to, drop]) => {
                const box = element.getBoundingClientRect();
                return { element, left: box.left + box.width * from, right: box.left + box.width * to, top: box.top + drop, box };
            });
        }

        function tick(time) {
            frame = requestAnimationFrame(tick);
            const now = time / 1000, step = Math.min(now - (last || now), .05);
            last = now; shown = Math.max(0, Math.min(1, shown + (leaving ? -step / 1.4 : step / 2.5)));
            if (leaving && !shown) { enabled = leaving = false; sync(); return; }
            if (!width || !height) { resize(); return; }
            night += ((hero?.classList.contains('lights-off') ? 1 : 0) - night) * Math.min(1, step * 1.6);
            ink.clearRect(0, 0, width, height);
            const places = ledges(), cover = below ? below.getBoundingClientRect().top : Infinity;
            const breeze = Math.sin(now * .21) * 9 + Math.max(0, Math.sin(now * .13 + 1)) ** 5 * 26;
            falling.forEach((leaf, i) => {
                let x, y, turn, tip, alpha = 1;
                if (leaf.rest) {
                    const place = places.find(item => item.element === leaf.rest.element), age = now - leaf.rest.since;
                    if (!place || age > leaf.rest.stay + 1.4) { falling[i] = fresh(false); return; }
                    x = place.box.left + place.box.width * leaf.rest.at; y = place.top - leaf.size * .13;
                    const settle = Math.min(1, age / .7), ease = 1 - (1 - settle) ** 3;
                    turn = leaf.rest.turn + (leaf.rest.flat - leaf.rest.turn) * ease;
                    tip = leaf.rest.tip + (.62 - leaf.rest.tip) * ease;
                    alpha = Math.min(1, Math.max(0, (leaf.rest.stay + 1.4 - age) / 1.4));
                    if (y > cover) return;
                } else {
                    // It rocks from side to side, slowest at the end of each swing, leaning into the turn.
                    const beat = now * leaf.pace + leaf.phase, sway = Math.sin(beat);
                    const before = leaf.y * height;
                    leaf.y += leaf.speed * (.62 + .55 * Math.abs(Math.cos(beat))) * step / height;
                    leaf.x += breeze * (.4 + leaf.depth * .6) * step / width;
                    x = leaf.x * width + sway * leaf.swing; y = leaf.y * height - Math.abs(sway) * 7;
                    turn = leaf.lean + Math.cos(beat) * .75; tip = .62 + .38 * Math.abs(Math.cos(now * leaf.flip + leaf.phase));
                    if (leaf.lands && falling.filter(other => other.rest).length < (phone.matches ? 3 : 6)) {
                        const place = places.find(item => x > item.left && x < item.right && before <= item.top + 8 && y + leaf.size * .2 >= item.top && y < item.top + 14);
                        if (place) leaf.rest = { element: place.element, at: (x - place.box.left) / place.box.width, since: now, stay: random(9, 20), turn, tip, flat: Math.PI / 2 * (Math.random() < .5 ? -1 : 1) + random(-.16, .16) };
                    }
                    if (leaf.y > 1.08 || leaf.x < -.12 || leaf.x > 1.12) { falling[i] = fresh(false); return; }
                }
                ink.save();
                ink.globalAlpha = alpha * shown * (.82 + leaf.depth * .18) * (quiet ? .8 : 1) * (1 - night * .62);
                ink.translate(x, y);
                if (leaf.rest) { ink.scale(1, tip); ink.rotate(turn); } else { ink.rotate(turn); ink.scale(tip, 1); }
                ink.drawImage(leaf.picture, -leaf.size / 2, -leaf.size / 2, leaf.size, leaf.size);
                ink.restore();
            });
        }

        function sync() {
            cancelAnimationFrame(frame);
            frame = last = 0;
            if (!enabled || still.matches) { canvas.remove(); falling = []; shown = 0; return; }
            if (!canvas.isConnected) { host.append(canvas); resize(); }
            if (!document.hidden) frame = requestAnimationFrame(tick);
        }

        addEventListener('resize', resize);
        document.addEventListener('visibilitychange', sync);
        still.addEventListener('change', sync);
        return {
            setEnabled(value) { enabled = value === true; leaving = false; sync(); },
            fadeOut() { if (canvas.isConnected) leaving = true; else { enabled = false; sync(); } }
        };
    }

    window.BookshelfAutumn = { create };
})();
