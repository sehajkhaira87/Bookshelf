// Autumn: a few leaves drift down the homepage. Some rest a while on the bookshelf and the cards, and a few gather
// in a tiny pile, until a breeze takes them and the next pile forms somewhere else. The student dashboard gets only a
// handful, and one little pile.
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
                lean: random(-.5, .5), flip: random(.5, 1.1), lands: Math.random() < .5, rest: null, pile: null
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

        // Where a pile may form: along the shelf's top and the cards' edge, clear of the cat; on the dashboard, on any card.
        const GROUND = quiet ? [['.dept-card', .2, .86]]
            : phone.matches ? [['.hero-image img', .05, .58], ['.hero-image img', .05, .58], ['.features-container', .46, .92]]
                : [['.hero-image img', .05, .6], ['.hero-image img', .05, .6], ['.features-container', .08, .42], ['.features-container', .78, .94]];
        // Where the leaves lie in a pile, in leaf sizes: two across each other, one on top, and one that slid off.
        const SLOTS = [[-.2, 0, -1.2], [.24, .06, 1.95], [-.02, .2, -1.78], [.74, -.01, 1.32]].slice(0, quiet ? 3 : 4);
        const GONE = 1.5; // Seconds a leaf needs to be carried off.
        const piles = preview ? [] : Array.from({ length: quiet ? 1 : 3 }, () => ({ leaves: [], on: null }));
        const freeSlot = pile => SLOTS.findIndex((_, slot) => !pile.leaves.some(leaf => leaf.slot === slot));
        let opened = false;

        // On the dashboard the leaves only lie on what can be seen: never while the profile is open, nor on a card that has
        // a panel, a message or the menu in front of it.
        const open = ground => !quiet || (!document.querySelector('.student-profile:not(.is-closed)') && ground.on.contains(document.elementFromPoint(ground.x, ground.y + 7)));

        // A new place, well away from the last one and from the other piles.
        function settleIn(pile) {
            for (let tries = 0; tries < 12; tries++) {
                const [name, from, to] = GROUND[Math.floor(Math.random() * GROUND.length)], found = [...document.querySelectorAll(name)];
                const on = found[Math.floor(Math.random() * found.length)], box = on?.getBoundingClientRect(), at = random(from, to);
                if (!box?.width || box.top < 4 || box.top > height - 40) continue;
                const x = box.left + box.width * at, y = box.top, near = other => other && Math.hypot(other.x - x, other.y - y) < (small() ? 70 : 130);
                if (near(pile.spot) || piles.some(other => other !== pile && near(other.spot))) continue;
                if (!open({ on, x, y })) continue;
                Object.assign(pile, { on, at, drop: name.endsWith('img') ? 3 : 1 });
                return;
            }
        }

        function gather(now) {
            for (const pile of piles) {
                pile.leaves = pile.leaves.filter(leaf => now < pile.until + leaf.slot * .28 + GONE);
                if (!pile.on || (pile.leaves.length === 0 && pile.used)) { pile.on = null; settleIn(pile); pile.used = false; }
                const box = pile.on?.getBoundingClientRect();
                pile.spot = box?.width ? { x: box.left + box.width * pile.at, y: box.top + pile.drop } : null;
                if (pile.spot && !open({ on: pile.on, ...pile.spot })) Object.assign(pile, { leaves: [], on: null, spot: null }); // Covered: gone at once.
                // The page opens with two leaves in each; after that they all come down from above.
                if (!opened && pile.spot) { lay(pile, fresh(false)); lay(pile, fresh(false)); pile.until = now + random(6, 12); }
            }
            if (piles.some(pile => pile.leaves.length)) opened = true; // On the dashboard, once the loading screen has gone.
        }

        function lay(pile, leaf, from) {
            // The first leaf decides when the breeze comes; it takes them all, one just after the other.
            if (!pile.leaves.length) pile.until = last + random(11, 15);
            const slot = freeSlot(pile), [across, up, turn] = SLOTS[slot], size = (small() ? 19 : 27) + leaf.depth * (small() ? 6 : 9);
            pile.leaves.push({ ...leaf, slot, size, across: across + random(-.06, .06), up, turn: turn + random(-.13, .13), from, since: last });
            pile.leaves.sort((a, b) => a.up - b.up);
            pile.used = true;
        }

        function drawPiles(now, cover) {
            for (const pile of piles) {
                if (!pile.spot || pile.spot.y > cover || pile.spot.y < 4) continue;
                for (const leaf of pile.leaves) {
                    const age = now - leaf.since, start = leaf.from, ease = start ? 1 - (1 - Math.min(1, age / 1.1)) ** 3 : 1;
                    const mix = (a, b) => start ? a + (b - a) * ease : b, off = Math.max(0, (now - pile.until - leaf.slot * .28) / GONE); // A breeze lifts it, and it is gone.
                    ink.save();
                    ink.globalAlpha = shown * (1 - off) * (quiet ? .85 : 1) * (1 - night * .62);
                    ink.translate(pile.spot.x + mix(start?.x, leaf.across * leaf.size) + off * off * 42, pile.spot.y + mix(start?.y, -leaf.size * (.15 + leaf.up)) - Math.sin(off * 1.9) * 15);
                    // They lie nearly flat, and throw a thin shadow on whatever is under them.
                    ink.scale(1, mix(start?.tip, .5) + off * .4); ink.rotate(mix(start?.turn, leaf.turn) + off * 1.3);
                    ink.shadowColor = `rgba(70,38,12,${.34 * (1 - Math.min(1, off * 3))})`; ink.shadowBlur = 3; ink.shadowOffsetY = 1.5;
                    ink.drawImage(leaf.picture, -leaf.size / 2, -leaf.size / 2, leaf.size, leaf.size);
                    ink.restore();
                }
            }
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
            const places = quiet ? [] : ledges(), cover = below?.offsetHeight ? below.getBoundingClientRect().top : Infinity; // Phones have no second page.
            gather(now);
            drawPiles(now, cover);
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
                    // Now and then one is on its way to a pile, and lets the air carry it there.
if (leaf.pile === null && leaf.y > 0) {
                        // They come in small groups: a pile that has begun goes first, if there is still time to reach it.
                        const coming = pile => falling.filter(other => other.pile === pile).length, size = pile => pile.leaves.length + coming(pile);
                        const open = piles.filter(pile => pile.spot && pile.spot.y > 40 && freeSlot(pile) >= 0 && size(pile) < SLOTS.length && (!pile.leaves.length || pile.until - now > pile.spot.y / 34));
                        open.sort((a, b) => size(b) - size(a));
                        leaf.pile = open.length && Math.random() < (size(open[0]) || quiet ? .9 : .5) ? open[0] : false;
                        if (leaf.pile) leaf.speed = Math.max(leaf.speed, 42);
                    }
                    const goal = leaf.pile && leaf.pile.spot;
                    if (goal) leaf.x += Math.max(-46, Math.min(46, (goal.x - leaf.x * width) * .9)) * step / width;
                    x = leaf.x * width + sway * leaf.swing; y = leaf.y * height - Math.abs(sway) * 7;
                    turn = leaf.lean + Math.cos(beat) * .75; tip = .62 + .38 * Math.abs(Math.cos(now * leaf.flip + leaf.phase));
                    if (goal && y > goal.y - leaf.size * .3) {
                        if (Math.abs(x - goal.x) < 46 && freeSlot(leaf.pile) >= 0 && (!leaf.pile.leaves.length || leaf.pile.until - now > 2.5)) { lay(leaf.pile, leaf, { x: x - goal.x, y: y - goal.y, turn, tip }); falling[i] = fresh(false); return; }
                        leaf.pile = false;
                    }
                    if (leaf.lands && !leaf.pile && falling.filter(other => other.rest).length < (phone.matches ? 1 : 3)) {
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
            if (!enabled || still.matches) { canvas.remove(); falling = []; piles.forEach(pile => { pile.leaves = []; pile.on = null; }); opened = false; shown = 0; return; }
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
