// The homepage cat. Click or tap it on the shelf and it leaps down onto the cards, and every click after that
// moves its little story along, see touch() below. Phones and wider screens share everything but the layout and lines.
(() => {
    if (window.bookshelfCat) return; // Already here from the other layout.
    window.bookshelfCat = true;
    const mobile = window.matchMedia('(max-width: 820px)');
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const seat = document.querySelector('.cat'), picture = seat?.querySelector('img');
    const page = document.querySelector('.page1'), hero = document.querySelector('.hero');
    const cards = document.getElementById('featuresTrack'), panel = document.querySelector('.features-container');
    if (!picture || !cards || !panel || !page || !hero) return;

    const FOOT = [142, 162], MIDDLE = [142, 116]; // In the drawing's own 280 x 200 units.
    // What the cat says, click by click. Each list starts with its first line, and every line is used before any returns.
    const phone = {
        deck: cards, stage: 'position:fixed;inset:0;z-index:55', words: 56, type: 9, down: { air: .74, rise: 46 }, up: { air: .76, rise: 36 },
        lines: {
            hello: ['Purr...'],
            arrive: ['I only serve my masters.', 'You again.', 'This better be about books.'],
            shelf: ['Everything is where it belongs. Now you are too.', 'Psst. Desktop is cooler.', 'Your seniors left you everything except excuses.',
                'Other shelves hold books. This one holds your semester.', 'Four years of college. One shelf.'],
            joke: ['I have nine lives. You have one semester.', 'I sleep 16 hours and still know more.', 'My syllabus: eat, sleep, judge you.',
                'Curiosity never killed me. It made me a topper.', 'Open a book. I\u2019ll pretend not to be impressed.', 'Schr\u00f6dinger called. You\u2019ve passed and failed.'],
            refuse: ['I am not a toy you can play with.', 'Do I look like a button to you?'],
            agree: ['Fine. One last time.', 'Fine. But I\u2019m not happy about it.', 'Only because I was bored.'],
            order: ['You are not the one who can order me.', 'I sit because I want to.', 'I left because I decided to.']
        }
    };
    const desktop = {
        // Under the after-hours veil, so the cat dims with the room; its words stay above it.
        deck: panel, stage: 'position:absolute;inset:0;z-index:25', words: 35, type: 12.5, down: { air: .88, rise: 64 }, up: { air: .9, rise: 52 },
        lines: {
            hello: ['Purr...'],
            arrive: ['My masters gave me a bigger stage.', 'Back so soon?', 'You found me again.'],
            shelf: ['Seniors wrote it. I guard it.', 'One book here is not like the others.', 'One shelf. Every semester.'],
            joke: ['That\u2019s a mouse in your hand. Careful.', 'I chase mice. You chase deadlines.', 'Twenty tabs open. None of them notes.', 'Save your work. I walk on keyboards.'],
            refuse: ['Click the notes. Not the cat.', 'Double-clicking won\u2019t help.', 'I don\u2019t take orders from a cursor.'],
            agree: ['Fine. Watch closely.', 'One jump. No autographs.', 'Only because you clicked nicely.'],
            order: ['Your cursor has no power here.', 'I\u2019m bored now.', 'I was leaving anyway.'],
            // Leading the way to the creators' book, once per visit.
            invite: ['Want to meet my masters? Switch off the light.'],
            insist: ['The light. Not me.', 'That bulb up there. Click it.', 'I can wait. I have nine lives.'],
            giveup: ['Fine. Stay in the light.'],
            find: ['See the book beside me? Open it.'],
            urge: ['Go on. It doesn\u2019t bite. I do.'],
            // On top of the open book: first both pages, then whichever introduction is being read.
            meet: ['Six months. Two humans. One cat in charge.', 'Sehaj Khaira drew the painting and named the canvas \u201cBOOKSHELF\u201d\u2026',
                'And look at you\u2026 still staring?', 'But who holds it up\u2026 Santa Singh.'],
            again: ['A painting this beautiful needs more than one glance. Master Sehaj did his job.'],
            frontend: ['Read slowly. It took him six months.'],
            backend: ['Santa Singh built the frame for the canvas. Without it, the painting falls.', 'Everything works because of him.'],
            proud: ['Fools will say AI made this. AI never fed me.'],
            missed: ['You were so close.']
        }
    };
    let layout = mobile.matches ? phone : desktop, deck = layout.deck, lines = layout.lines;
    const dark = () => layout === desktop && hero.classList.contains('lights-off');
    // Everything is placed inside the first page, which may itself be moved.
    let scene = null; // The open creators' book while the cat is on it, see enter() below.
    const origin = () => scene ? { left: 0, top: 0 } : layout === desktop ? page.getBoundingClientRect() : { left: 0, top: 0 };
    const random = (low, high) => low + Math.random() * (high - low);
    const ramp = (value, from, to) => {
        const t = Math.max(0, Math.min(1, (value - from) / (to - from)));
        return t * t * t * (10 + t * (6 * t - 15));
    };

    // The same outline in four poses, cut at matching places: sitting, stretched out in flight, reaching to land,
    // and low to the ground, ready to pounce.
    const outline = [
        ['M117.6 106.4L117.6 82.77C117.6 70.28 127.82 60.06 140.3 60.06', 'M81 120C69 120 58 115 54 106C50 98 56 92 62 88C65 79 71 74 80 74', 'M84 124C72 124 61 119 57 110C53 102 59 96 65 92C68 83 74 78 83 78', 'M84 148C72 148 61 143 57 134C53 126 59 120 65 116C68 107 74 102 83 102'],
        ['M140.3 60.06C152.8 60.06 163.02 70.28 163.02 82.77L163.02 92.3', 'M80 74C91 74 98 81 104 88', 'M83 78C94 78 101 85 107 92', 'M83 102C94 102 101 109 107 116'],
        ['M163.02 92.3C173.1 100.66 179.98 116.14 180.14 133.85', 'M104 88C124 80 158 78 186 92', 'M107 92C127 83 158 82 178 98', 'M107 116C126 109 158 106 180 120'],
        ['M180.14 133.85C180.22 142.6 178.7 150.8 175.94 157.97C175 160.4 173.2 161.9 171.24 161.9', 'M186 92C202 101 222 116 240 131C246 136 243 143 236 142', 'M178 98C192 110 197 128 191 146C189 153 182 155 176 152', 'M180 120C195 130 199 146 194 156C192 160 189 162 184 162'],
        ['M171.24 161.9L149 161.9', 'M236 142C218 136 200 126 176 124', 'M176 152C169 149 168 140 162 130', 'M184 162L160 162'],
        ['M149 161.9L146.5 161.9', 'M176 124C156 127 130 127 110 122', 'M162 130C148 133 130 132 118 128', 'M160 162C148 158 132 157 120 159'],
        ['M146.5 161.9L143 161.9', 'M110 122C92 128 66 138 44 146C37 148 32 144 35 139', 'M118 128C108 138 92 152 78 162C72 166 66 163 69 157', 'M120 159C112 161 96 162 80 162C73 162 69 160 71 157'],
        ['M143 161.9L120.3 161.9', 'M35 139C37 136 40 135 44 133C56 128 66 123 81 120', 'M69 157C74 147 78 136 84 124', 'M71 157C73 153 78 150 84 148'],
        ['M120.3 161.9C118.35 161.9 116.5 160.4 115.6 158C112.9 151 111.4 143 111.39 134.5C111.39 124 113.7 114.3 117.6 106.4', 'M81 120L81.01 120', 'M84 124L84.01 124', 'M84 148L84.01 148']
    ];
    // The sitting outline again, cut from the other side, for leaping to the right with the flying poses mirrored.
    const sitRight = ['M163.02 92.3L163.02 82.77C163.02 70.28 152.8 60.06 140.3 60.06', 'M140.3 60.06C127.82 60.06 117.6 70.28 117.6 82.77L117.6 106.4',
        'M117.6 106.4C113.7 114.3 111.39 124 111.39 134.5', 'M111.39 134.5C111.4 143 112.9 151 115.6 158C116.5 160.4 118.35 161.9 120.3 161.9',
        'M120.3 161.9L142 161.9', 'M142 161.9L145 161.9', 'M145 161.9L149 161.9', 'M149 161.9L171.24 161.9',
        'M171.24 161.9C173.2 161.9 175 160.4 175.94 157.97C178.7 150.8 180.22 142.6 180.14 133.85C179.98 116.14 173.1 100.66 163.02 92.3'];
    const chest = [['M144.4 111C145.04 109.45 145.33 107.77 145.09 106.11C144.2 100.02 141.31 85.83 133.61 83.78C123.77 81.15 122.62 97.56 124.26 108.56C125.9 119.56 128.69 113.81 129.84 132.36C130.99 150.91 131.6 157.82 130.79 159.87C130.31 161.08 129.02 161.9 129.02 161.9L142.82 161.95C142.82 161.95 140.18 159.93 140.02 155.01C139.86 150.39 139.56 122.7 144.4 111',
        'M104 120C94 116 78 113 68 114C62 115 63 118 69 119C78 121 84 125 92 126C98 126 102 124 104 120', 'M110 126C101 121 84 118 75 119C69 120 70 123 76 124C84 126 89 131 98 132C104 132 108 130 110 126',
        'M106 148C100 144 92 141 84 142C79 143 80 146 85 148C90 154 95 157 100 157C106 156 108 152 106 148']];

    const space = 'http://www.w3.org/2000/svg';
    const probe = document.createElementNS(space, 'path');
    // Following an outline is slow work for a phone, so every line is followed only once and remembered.
    const followed = new Map();
    function outlinePoints(line, count) {
        const name = line + count;
        if (!followed.has(name)) {
            probe.setAttribute('d', line);
            const length = probe.getTotalLength();
            followed.set(name, Array.from({ length: count }, (_, i) => { const at = probe.getPointAtLength(length * i / count); return [at.x, at.y]; }));
        }
        return followed.get(name);
    }
    const trace = (rows, count) => rows[0].map((_, pose) => rows.flatMap(row => outlinePoints(row[pose], count)));
    // Done ahead, a line or two at a time behind the loading screen, so the first leap does not have to wait for it.
    function rehearse() {
        const todo = [...outline.flat(), ...sitRight].map(line => [line, POINTS]).concat(chest.flat().map(line => [line, 90]));
        const more = () => {
            const until = performance.now() + 4;
            while (todo.length && performance.now() < until) outlinePoints(...todo.shift());
            if (todo.length) setTimeout(more, 12); else shapes ||= prepare();
        };
        if (!reduced.matches) setTimeout(more, 0);
    }
    const mirror = points => points.map(([x, y]) => [284 - x, y]);
    function prepare() {
        const body = trace(outline, POINTS), bib = trace(chest, 90);
        const other = trace(outline.map((row, i) => [sitRight[i], ...row.slice(1)]), POINTS);
        // Walk the white chest the other way round, from its left edge.
        const start = bib[0].reduce((best, [x, y], i) => Math.hypot(x - 124.3, y - 108.6) < Math.hypot(bib[0][best][0] - 124.3, bib[0][best][1] - 108.6) ? i : best, 0);
        const turned = bib[0].map((_, i, all) => all[(start - i + all.length) % all.length]);
        return {
            left: { body, bib },
            right: { body: [other[0], ...other.slice(1).map(mirror)], bib: [turned, ...bib.slice(1).map(mirror)] }
        };
    }
    // Each pose pulls the sitting cat towards itself by its own weight.
    const blend = (values, weights) => weights.reduce((sum, weight, i) => sum + weight * (values[i + 1] - values[0]), values[0]);
    const mix = (poses, weights, settle) => 'M' + poses[0].map(([x, y], i) => {
        let across = x, down = y;
        weights.forEach((weight, k) => { if (weight) { across += (poses[k + 1][i][0] - x) * weight; down += (poses[k + 1][i][1] - y) * weight; } });
        return settle(across, down, i).map(value => value.toFixed(2)).join(' ');
    }).join('L') + 'Z';
    // How firmly each part of the outline belongs to the head: face and crown fully, the neck partly, the body not at all.
    const POINTS = 24;
    const firm = Array.from({ length: outline.length * POINTS }, (_, i) => {
        const part = Math.floor(i / POINTS), at = (i % POINTS) / POINTS;
        return part === 0 ? .7 + .3 * ramp(at, 0, .25) : part === 1 ? 1 - .6 * ramp(at, .55, 1) : part === 2 ? .4 * (1 - ramp(at, 0, .35))
            : part === 7 ? .7 * ramp(at, .4, 1) : part === 8 ? .7 : 0;
    });

    const holder = document.createElement('div');
    holder.innerHTML = `<div class="cat-stage" style="pointer-events:none;overflow:hidden">
        <i style="position:absolute;left:0;top:0;border-radius:50%;background:radial-gradient(closest-side,rgba(74,48,24,.42),rgba(74,48,24,0))"></i>
        <svg aria-hidden="true" viewBox="0 0 280 200" fill="none" style="position:absolute;left:0;top:0;overflow:visible"><g>
            <path stroke="#2A3042" stroke-width="10.5" stroke-linecap="round"/><path stroke="#2A3042" stroke-width="10.5" stroke-linecap="round"/>
            <path stroke="#333a4e" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"/>
            <path fill="#212432" d="M6.19,-12.905C6,-15.952,2.151,-17.025,0.681,-14.349L-7.607,-4.578L5.423,17.025C5.423,17.025,7.607,9.782,6.19,-12.905Z"/>
            <path fill="#212432" d="M6.957,-2.142L1.453,-8.288C0.011,-10.978,-4.07,-9.953,-4.07,-6.9L-6.957,10.978Z"/>
            <path fill="#333a4e"/><path fill="#d9deed"/>
            <path fill="#bac1d8" transform="translate(153.803 152.168)" d="M-3.946,9.749C-3.946,9.749,-0.511,7.996,-2.119,4.342C-2.661,3.017,-4.019,2.515,-4.019,2.515L-1.48,-9.227C-1.376,-9.707,-0.707,-9.749,-0.553,-9.282C0.246,-6.868,1.858,-2.42,3.824,0.746C4.019,1.06,3.822,1.46,3.452,1.477C2.316,1.529,0.408,1.89,0,3.685C-0.408,5.478,0.132,9.156,2.032,9.741Z"/>
            <path fill="#020100" d="M1.084,-0.346C-1.078,-1.629,-3.826,-0.507,-2.139,0.561C-0.451,1.629,3.826,1.28,1.084,-0.346Z"/>
            <g fill="none" stroke="#E0B25A" stroke-width="1.5" stroke-linecap="round" style="display:none"><path/><ellipse fill="#DDE8F0"/><ellipse fill="#DDE8F0"/><path stroke="#fff" stroke-width="1.2" opacity=".85"/></g>
            <g style="display:none">
                <path fill="#FFF8E7" d="M99 108.5Q119 103 139 108.5Q159 103 179 108.5V152H99Z"/><path fill="none" stroke="#D8CBAF" stroke-width=".8" d="M101 110.7Q120 105.4 139 110.7Q158 105.4 177 110.7"/>
                <path fill="#FFFDF6" stroke="#E3D8BF" stroke-width=".6"/>
                <path fill="#7A2E2A" d="M95 111.5Q95 109.5 97 109.5Q119 106.5 137 112V162Q118 157 97 160Q95 160 95 158Z"/><path fill="#8B3832" d="M183 111.5Q183 109.5 181 109.5Q159 106.5 141 112V162Q160 157 181 160Q183 160 183 158Z"/>
                <path fill="#5E211F" d="M136.5 111.8Q139 113.2 141.5 111.8V162Q139 163.3 136.5 162Z"/>
                <path fill="none" stroke="#E0B25A" stroke-width="1" d="M99.5 114.2Q118 111.6 133 116.2V156.6Q117 152.6 99.5 155.3ZM178.5 114.2Q160 111.6 145 116.2V156.6Q161 152.6 178.5 155.3Z"/>
                <text x="162" y="137.5" text-anchor="middle" font-family="Inter,system-ui,sans-serif" font-weight="700" font-size="10" letter-spacing=".9" fill="#F0CD85">PYQ</text>
                <path fill="#333a4e" d="M91 127Q97 124.5 101.5 128Q104 132.5 100 135.5Q94 137.5 90 134.5ZM187 127Q181 124.5 176.5 128Q174 132.5 178 135.5Q184 137.5 188 134.5Z"/>
            </g>
        </g></svg><button type="button" aria-label="Cat" style="position:absolute;left:0;top:0;padding:0;border:0;background:none;pointer-events:auto;cursor:pointer;-webkit-tap-highlight-color:transparent" hidden></button></div>`;
    const stage = holder.firstElementChild, shade = stage.querySelector('i'), drawing = stage.querySelector('svg'), back = stage.querySelector('button');
    const cat = drawing.querySelector('g');
    const [farFront, farHind, tail, rightEar, leftEar, body, bib, gap, nose, glasses, volume] = cat.children;
    const [rims, farLens, nearLens, shine] = glasses.children, leaf = volume.children[2];

    // Directions along the tail in degrees, root to tip: 0 points right, 90 points down.
    const tails = { sit: [10, -58, -100, -70, 14, 98], push: [12, 6, 0, -8, -26, -52], fly: [-24, -16, -4, 6, 4, -8], land: [-52, -62, -58, -40, -14, 16] };
    // Mirrored for the leap to the right; the tail swings over the back to get there.
    const tailsRight = { sit: tails.sit };
    for (const name of ['push', 'fly', 'land']) tailsRight[name] = tails[name].map(angle => -180 - angle);
    const curve = [...tails.sit], drift = curve.map(() => 0);

    let shapes, trip = null, settled = true, fade = 0, reading = 0, turnAt = 0, clock = 0, frame = 0, last = 0, beat = 0, flick = null, nextFlick = 0, nudge = -9, sunk = 0, tip = 0, tipTo = 0;

    // Where the cat's feet go, and how wide its drawing is, on the shelf and on the cards.
    function spot(name) {
        const { left, top } = origin();
        if (name === 'shelf') {
            const box = picture.getBoundingClientRect(), high = box.width / 1.4;
            return { width: box.width, x: box.left - left + box.width * FOOT[0] / 280, y: box.top - top + (box.height - high) / 2 + high * FOOT[1] / 200 };
        }
        if (scene && name !== 'card') {
            // The same size in every view, whatever the book is zoomed to: small enough for the room above the open spread
            // and for the space beside the headings.
            const zoom = Math.min(innerWidth / 1376, Math.max(1, innerHeight - 144) / 704), width = Math.min(196, 184 * zoom, 1.42 * (innerHeight / 2 - 293 * zoom));
            const box = scene[name].getBoundingClientRect();
            // On the book's top edge, a little left of the middle; or on a photo, between its clip and the heading above.
            if (name === 'book') return { width, x: box.left - box.width * .14, y: box.top - sunk + 3 };
            return { width, x: box.left + box.width * (name === 'frontend' ? .295 : .335), y: box.top + box.width * (name === 'frontend' ? .024 : .013) - sunk + 1 };
        }
        const board = deck.getBoundingClientRect(), y = board.top - top - sunk + 1;
        if (layout === desktop) {
            // In the clear space between the heading and the shelf.
            const shelf = document.querySelector('.hero-image img').getBoundingClientRect(), width = shelf.width * .365;
            return { width, x: Math.max(board.left + width * .4, shelf.left - shelf.width * .18) - left, y };
        }
        // The card starts 4% in; the cat sits near its left end, in the open space beside the shelf.
        return { width: Math.min(board.width * .36, 128), x: board.left + board.width * .235, y };
    }

    function drawTail(elapsed, pose, stiff, root) {
        const damp = 2 * Math.sqrt(stiff) * .78;
        beat += elapsed * 1.9;
        let [x, y] = root, line = `M${x.toFixed(2)} ${y.toFixed(2)}`;
        for (let i = 0; i < curve.length; i++) {
            const loose = stiff / (1 + i * .28); // The tip follows a little later than the root.
            drift[i] += ((((trip.right ? tailsRight : tails)[pose][i]) - curve[i]) * loose - drift[i] * damp) * elapsed;
            curve[i] += drift[i] * elapsed;
        }
        for (let i = 1; i <= 22; i++) {
            const along = i / 22, at = along * (curve.length - 1), low = Math.min(Math.floor(at), curve.length - 2), part = at - low;
            const ease = part * part * (3 - 2 * part), wave = Math.sin(beat - along * 2.4) * 10 * along;
            const angle = (curve[low] + (curve[low + 1] - curve[low]) * ease + wave) * Math.PI / 180;
            x += Math.cos(angle) * 3.2; y += Math.sin(angle) * 3.2;
            line += `L${x.toFixed(2)} ${y.toFixed(2)}`;
        }
        tail.setAttribute('d', line);
    }

    function render(t, elapsed, now) {
        const from = trip.start || spot(trip.from), to = spot(trip.to), card = trip.home ? from : to, AIR = trip.air;
        const poses = trip.right ? shapes.right : shapes.left;
        const wind = trip.wind, air = t - wind, u = Math.max(0, Math.min(1, air / AIR)), after = air - AIR;
        // How far the outline has moved from sitting towards each flying pose.
        const up = ramp(air, -.09, .15), reach = ramp(air, AIR * .46, AIR * .9);
        // Down come the front paws, the body folds low over them, then the cat sits up in its own time.
        const touch = ramp(after, -.05, .15), rise = ramp(after, .2, .78);
        const fly = up * (1 - reach) * (1 - touch), land = up * reach * (1 - touch), loose = fly + land;
        const crouched = ramp(t, 0, wind * .56) * (1 - up) + touch * (1 - rise);
        const weights = [fly, land, crouched];

        // One clean arc over a point a little above the higher of the two places.
        const peak = Math.min(from.y, to.y) - trip.rise, rising = Math.sqrt(from.y - peak), root = rising + Math.sqrt(to.y - peak);
        const x = from.x + (to.x - from.x) * u;
        const y = from.y - 2 * rising * root * u + root * root * u * u;
        const size = from.width + (to.width - from.width) * ramp(u, -.12, 1.06);

        // Gather, spring, and sink softly into the landing.
        const gather = ramp(t, wind * .5, wind * .9) * (1 - ramp(air, -.06, .08));
        // The little shuffle a cat does before it pounces.
        const shuffle = ramp(t, wind * .42, wind * .58) * (1 - ramp(t, wind * .8, wind * .96)) * Math.sin((t - wind * .42) * 38);
        const sink = after > 0 ? Math.exp(-6 * after) * Math.sin(after * 10.5) : 0;
        const bump = now - nudge, sway = bump > 0 && bump < 1.4 ? Math.exp(-5 * bump) * Math.sin(bump * 13) : 0;
        const breath = Math.sin(now * 2) * .011 * Math.max(0, 1 - loose - crouched);
        const tall = 1 - gather * .1 - sink * .2 - sway * .05 + breath;
        // The cards give a little when the cat lands on them or pushes off.
        const kick = trip.home && air > -.05 ? Math.exp(-7 * (air + .05)) * Math.sin((air + .05) * 13) * 4 : 0;
        const dip = trip.home ? kick : sink * 5 + sway * 1.5;
        sunk = Math.abs(dip) > .02 ? dip : 0;
        (scene ? scene.carrier : deck).style.translate = sunk ? `0 ${sunk.toFixed(2)}px` : '';

        // Resized rather than scaled, so its edges are drawn sharp at every size.
        const high = size / 1.4;
        drawing.style.width = `${size.toFixed(2)}px`; drawing.style.height = `${high.toFixed(2)}px`;
        const rest = !trip.home && after > 0 ? dip : 0;
        drawing.style.transform = `translate(${(x - size * FOOT[0] / 280).toFixed(2)}px, ${(y + rest - high * FOOT[1] / 200).toFixed(2)}px)`;
        const climb = to.y < from.y, tilt = (climb ? 38 - 44 * ramp(u, .1, .98) : 24 - 42 * ramp(u, .02, .98)) * (trip.right ? -1 : 1) * loose;
        tip += (tipTo - tip) * (1 - Math.exp(-elapsed * 5));
        cat.setAttribute('transform', `translate(${(FOOT[0] + shuffle * 2.6).toFixed(2)} ${FOOT[1]}) skewX(${(shuffle * 2.4 + tip * (1 - loose)).toFixed(2)}) translate(${-FOOT[0]} ${-FOOT[1]}) rotate(${tilt.toFixed(2)} ${MIDDLE[0]} ${MIDDLE[1]})`);

        const near = trip.home ? 1 - ramp(u, 0, .4) : ramp(u, .45, 1), wide = card.width * .36;
        shade.style.width = `${wide}px`; shade.style.height = `${wide * .13}px`;
        shade.style.opacity = scene ? 0 : near.toFixed(3);
        // It comes out of the dark around the book, and goes back into it.
        if (scene) drawing.style.opacity = (trip.home ? 1 - .9 * ramp(u, .25, 1) : trip.entering ? ramp(t, 0, .4) : 1).toFixed(3);
        shade.style.transform = `translate(${(card.x - wide / 2).toFixed(1)}px, ${(card.y + rest - wide * .065).toFixed(1)}px) scale(${(1.5 - near * .4).toFixed(3)})`;

        // The body gives under its own weight; the head rides on it without ever changing shape.
        const across = values => trip.right ? [values[0], ...values.slice(1).map(value => 284 - value)] : values;
        const broad = 1 + (1 - tall) * .55, press = (x, y) => [FOOT[0] + (x - FOOT[0]) * broad, FOOT[1] + (y - FOOT[1]) * tall];
        const head = [blend(across([140, 80, 83, 83]), weights), blend([84, 98, 102, 126], weights)], moved = press(...head);
        const carry = [moved[0] - head[0], moved[1] - head[1]], keep = Math.min(1, loose + crouched);
        const settle = (x, y, hold) => { const [px, py] = press(x, y); return [px + (x + carry[0] - px) * hold, py + (y + carry[1] - py) * hold]; };
        body.setAttribute('d', mix(poses.body, weights, (x, y, i) => settle(x, y, firm[i] * keep)));
        bib.setAttribute('d', mix(poses.bib, weights, (x, y) => settle(x, y, .45 * keep)));
        gap.setAttribute('opacity', Math.max(0, 1 - (loose + crouched) * 4).toFixed(2));
        // Swap in the mirrored value of a flying pose when heading right.
        const turn = values => trip.right ? [values[0], ...values.slice(1).map(value => -value)] : values;
        for (const path of [farFront, farHind]) path.setAttribute('opacity', Math.min(1, loose * 5).toFixed(2));
        const limb = (path, points) => path.setAttribute('d', `M${points.slice(0, 2).map((p, i) => blend(i % 2 ? p : across(p), weights).toFixed(1)).join(' ')}Q${points.slice(2).map((p, i) => blend(i % 2 ? p : across(p), weights).toFixed(1)).join(' ')}`);
        limb(farFront, [[133, 106, 108, 100], [140, 112, 116, 146], [133, 84, 96, 96], [148, 120, 136, 150], [133, 56, 90, 92], [154, 124, 157, 155]]);
        limb(farHind, [[162, 178, 172, 174], [140, 104, 112, 140], [162, 204, 186, 178], [148, 116, 128, 148], [162, 224, 176, 174], [154, 138, 140, 154]]);

        if (now > nextFlick) { flick = now; nextFlick = now + random(2.4, 6.5); }
        const age = flick === null ? 1 : (now - flick) / .28, twitch = age < 1 ? Math.sin(age * Math.PI) * 16 * (1 - loose) : 0;
        leftEar.setAttribute('transform', `translate(${settle(blend(across(trip.right ? [132.43, 91, 94, 94] : [132.43, 69, 72, 72]), weights), blend([63.71, 79, 82, 106], weights), keep).map(value => value.toFixed(2)).join(' ')}) rotate(${(blend(turn([0, 14, 6, 2]), weights) - twitch).toFixed(1)})`);
        rightEar.setAttribute('transform', `translate(${settle(blend(across(trip.right ? [156.59, 69, 72, 72] : [156.59, 91, 94, 94]), weights), blend([69.79, 80, 84, 108], weights), keep).map(value => value.toFixed(2)).join(' ')}) rotate(${(blend(turn([0, 24, 14, 10]), weights) + twitch).toFixed(1)})`);
        nose.setAttribute('transform', `translate(${settle(blend(across([137.44, 57, 60, 60]), weights), blend([69.22, 101, 105, 129], weights), keep).map(value => value.toFixed(2)).join(' ')})`);

        // For exams: glasses that ride on the head, seen from the front when it sits and from the side when it leaps.
        const extras = window.bookshelfSeason || {};
        glasses.style.display = extras.glasses ? '' : 'none';
        if (extras.glasses) {
            const aside = Math.min(1, loose + crouched), front = trip.right ? [127.6, 147.4, 118.6, 161] : [147.4, 127.6, 161, 118.6];
            const at = (xs, ys) => settle(blend(across(xs), weights), blend(ys, weights), keep);
            const [nx, ny] = at([front[0], 74, 77, 77], [69.5, 91, 95, 119]), [fx, fy] = at([front[1], 60.5, 63.5, 63.5], [69.5, 92, 96, 120]);
            const [ax, ay] = at([front[2], 96, 99, 99], [70.5, 89, 93, 117]), [bx, by] = at([front[3], 58, 61, 61], [70.5, 92, 96, 120]);
            const nr = 8 - aside * .7, fr = 8 - aside * 4.6, way = Math.sign(nx - fx) || 1;
            for (const [lens, x, y, rx, ry] of [[farLens, fx, fy, fr, 8 - aside * .9], [nearLens, nx, ny, nr, 8 - aside * .4]]) {
                lens.setAttribute('cx', x.toFixed(2)); lens.setAttribute('cy', y.toFixed(2)); lens.setAttribute('rx', rx.toFixed(2)); lens.setAttribute('ry', ry.toFixed(2));
            }
            const p = value => value.toFixed(2), inner = fx + way * fr, outer = nx - way * nr;
            rims.setAttribute('d', `M${p(inner)} ${p(fy - 2.5)}Q${p((inner + outer) / 2)} ${p((fy + ny) / 2 - 6.6)} ${p(outer)} ${p(ny - 2.5)}M${p(nx + way * nr)} ${p(ny - 1)}L${p(ax)} ${p(ay)}` + (aside < .5 ? `M${p(fx - way * fr)} ${p(fy - 1)}L${p(bx)} ${p(by)}` : ''));
            shine.setAttribute('d', `M${p(nx - 3.4)} ${p(ny + 1.8)}L${p(nx + 1)} ${p(ny - 4.4)}` + (aside < .6 ? `M${p(fx - 3.4)} ${p(fy + 1.8)}L${p(fx + 1)} ${p(fy - 4.4)}` : ''));
        }
        // And a book, opened once it has settled on the cards and shut again before it leaves.
        reading += ((extras.book && !scene && !trip.home && settled ? 1 : 0) - reading) * (1 - Math.exp(-elapsed * (trip.home ? 16 : 5.5)));
        volume.style.display = reading > .02 ? '' : 'none';
        if (reading > .02) {
            const spread = Math.min(1, reading * 1.08), lift = Math.min(1, reading * 1.5);
            volume.setAttribute('transform', `translate(139 ${(162 + (1 - lift) * 14).toFixed(2)}) scale(${(.12 + .88 * spread).toFixed(3)} ${(.55 + .45 * lift).toFixed(3)}) translate(-139 -162)`);
            volume.setAttribute('opacity', Math.min(1, reading * 4).toFixed(2));
            if (reading < .9) turnAt = now + 2.2;
            // A page lifts on the right, stands up, and comes down on the left.
            const t = (now - turnAt) / .95;
            if (t >= 1) turnAt = now + random(3.2, 6);
            const ease = ramp(t, 0, 1), over = Math.cos(ease * Math.PI), up = Math.sin(ease * Math.PI), tip = 139 + over * 38;
            leaf.setAttribute('d', t > 0 && t < 1 ? `M139 109Q${(139 + over * 17).toFixed(1)} ${(103.5 - up * 13).toFixed(1)} ${tip.toFixed(1)} ${(108 - up * 15).toFixed(1)}V${(150 - up * 6).toFixed(1)}L139 152Z` : '');
        }

        const pose = air < -.04 ? 'push' : air < AIR * .53 ? 'fly' : after < .12 ? 'land' : 'sit';
        drawTail(elapsed, t === 0 ? 'sit' : pose, pose === 'sit' ? 46 : 210, press(blend(across([171, 185, 178, 190]), weights), blend([146, 98, 104, 142], weights)));
    }

    // Loose notes that its paws send off the shelf. They flutter down, lie on the cards a while, and fade.
    const sheet = document.createElement('canvas'), pen = sheet.getContext('2d');
    let papers = [], falling = 0, wasAt = 0, dropped = false;

    function scatter() {
        const from = spot('shelf'), board = deck.getBoundingClientRect(), left = board.left - origin().left, few = layout === phone;
        const count = few ? 4 : 5, wide = few ? 26 : 150, middle = from.x + (few ? 50 : 0);
        papers = Array.from({ length: count }, (_, i) => {
            const side = (i + .5) / count * 2 - 1 + random(-.12, .12), way = i % 2 ? 1 : -1;
            return {
                x: from.x + side * from.width * .26, y: from.y - random(.01, .05) * from.width, age: 0,
                // They leave one after another, not all at once, and none falls quite like the next.
                wait: i * .17 + random(0, .1), time: random(2.5, 3.3) * (few ? .82 : 1),
                goal: Math.max(left + 30, Math.min(left + board.width - 34, middle + side * wide + random(-4, 4))),
                small: from.width * .2, big: spot('card').width * random(.17, .2), reach: random(.75, 1.15) * (few ? .7 : 1) * way, pace: random(2.7, 3.4), phase: random(-.35, .35),
                lean: random(.25, .6), flat: random(-.05, .05), bend: random(.08, .16), curl: random(.07, .14), turn: random(.35, 1.05) * -way, stay: random(4, 5.5), rules: 5 + i % 2, gold: i % 3 === 0
            };
        });
        const ratio = Math.min(devicePixelRatio || 1, 2);
        sheet.style.cssText = `${layout.stage};pointer-events:none;width:100%;height:100%`;
        if (stage.isConnected) stage.before(sheet); else page.append(sheet);
        sheet.width = sheet.clientWidth * ratio; sheet.height = sheet.clientHeight * ratio;
        pen.setTransform(ratio, 0, 0, ratio, 0, 0);
        cancelAnimationFrame(falling); wasAt = 0;
        falling = requestAnimationFrame(flutter);
    }

    function sweep() { cancelAnimationFrame(falling); falling = 0; papers = []; sheet.remove(); }

    function flutter(time) {
        falling = requestAnimationFrame(flutter);
        const elapsed = Math.min((time - (wasAt || time)) / 1000, .034), ground = spot('card').y + sunk;
        wasAt = time;
        pen.clearRect(0, 0, sheet.width, sheet.height);
        let left = 0;
        for (const paper of papers) {
            paper.age += elapsed;
            const t = paper.age - paper.wait, p = Math.max(0, Math.min(1, t / paper.time)), over = t - paper.time - paper.stay;
            if (over > 1.4) continue;
            left++;
            if (t < 0) continue;
            // It slides out lying flat, the air takes it in wide slow swings, and it glides down to rest. Every part of
            // this eases into the next, so there is never a jerk: the fall gathers speed, holds it, and lets it go.
            const START = .26, END = .42, whole = 1 - START / 2 - END / 2, rest = 1 - p;
            const drop = (p < START ? p * p / (2 * START) : rest < END ? whole - rest * rest / (2 * END) : p - START / 2) / whole;
            const loose = ramp(p, .02, .3), calm = ramp(p, .55, 1), flying = loose * (1 - calm), lying = 1 - flying;
            const angle = Math.min(t, paper.time) * paper.pace + paper.phase, swing = Math.sin(angle) * flying, glide = Math.cos(angle) * flying;
            const size = paper.small + (paper.big - paper.small) * ramp(p, 0, .75);
            const x = paper.x + (paper.goal - paper.x) * Math.sin(p * Math.PI / 2) ** 1.4 + swing * paper.reach * size;
            // Highest at the end of each swing, lowest as it sweeps through the middle.
            const y = paper.y + (ground - 1.5 - paper.y) * drop - swing * swing * size * .42 - size * .07 * calm;
            const pitch = 1.16 * lying + (paper.lean + glide * .42) * flying, roll = paper.flat * calm + swing * Math.sign(paper.reach) * -.5;
            const alpha = ramp(t, 0, .22) * (1 - ramp(over, 0, 1.4));
            if (calm > 0) { // Its shadow gathers under it as it comes down.
                const wideness = size * (.95 - calm * .3), depth = pen.createRadialGradient(0, 0, 0, 0, 0, wideness);
                depth.addColorStop(0, 'rgba(74,48,24,.26)'); depth.addColorStop(1, 'rgba(74,48,24,0)');
                pen.save(); pen.globalAlpha = alpha * calm; pen.translate(x, ground + 1); pen.scale(1, .13); pen.fillStyle = depth;
                pen.beginPath(); pen.arc(0, 0, wideness, 0, 6.2832); pen.fill(); pen.restore();
            }
            draw(paper, x, y, size, pitch, roll, paper.turn * (loose * .35 + calm * .65), (paper.bend + glide * .06) * flying - paper.curl * calm, alpha);
        }
        if (!left) sweep();
    }

    function draw(paper, x, y, size, pitch, roll, turn, bend, alpha) {
        const cos = Math.cos(pitch), sin = Math.sin(pitch), c = Math.cos(roll), s = Math.sin(roll), half = size * .37, tc = Math.cos(turn), ts = Math.sin(turn);
        // Across and along the sheet, both from -1 to 1, onto the screen.
        const at = (u, v) => { const m = u * half, n = v * size * .5, a = m * tc - n * ts, b = (m * ts + n * tc) * cos + bend * size * (v * v - .5) * sin; return [x + a * c - b * s, y + a * s + b * c]; };
        const steps = Array.from({ length: 13 }, (_, i) => i / 6 - 1);
        pen.globalAlpha = alpha;
        pen.beginPath();
        for (const v of steps) pen.lineTo(...at(-1, v));
        for (const v of [...steps].reverse()) pen.lineTo(...at(1, v));
        pen.closePath();
        const light = Math.abs(cos), front = cos > 0;
        pen.shadowColor = 'rgba(74,48,24,.28)'; pen.shadowBlur = size * .22; pen.shadowOffsetY = size * .09;
        const tone = shift => `rgb(${238 + light * 16 + shift | 0},${227 + light * 22 + shift | 0},${204 + light * 34 + shift | 0})`;
        const sheen = pen.createLinearGradient(...at(0, -1), ...at(0, 1)); // Light rolls over it as it bends.
        sheen.addColorStop(0, tone(1)); sheen.addColorStop(.5, tone(-7 * Math.min(1, Math.abs(bend) * 8))); sheen.addColorStop(1, tone(1));
        pen.fillStyle = front ? sheen : '#EADFC8';
        pen.fill();
        pen.shadowColor = 'transparent';
        pen.strokeStyle = 'rgba(120,92,56,.26)'; pen.lineWidth = .5; pen.stroke();
        const ink = ramp(light, .2, .5); // The writing comes and goes softly as the page tips.
        if (!front || !ink) return;
        pen.globalAlpha = alpha * ink;
        for (let i = 0; i < paper.rules; i++) {
            const v = -.66 + i * 1.3 / (paper.rules - 1), title = i === 0;
            pen.beginPath(); pen.moveTo(...at(-.7, v)); pen.lineTo(...at(title ? .15 : i === paper.rules - 1 ? .3 : .7, v));
            pen.strokeStyle = title ? (paper.gold ? '#B98A3A' : '#5A432D') : 'rgba(90,67,45,.42)'; pen.lineWidth = size * (title ? .055 : .032); pen.stroke();
        }
    }

    function tick(time) {
        frame = requestAnimationFrame(tick);
        const now = time / 1000, elapsed = Math.min(now - (last || now), .034);
        last = now;
        clock += elapsed;
        if (!dropped && !trip.home && clock > trip.wind - .04) { dropped = true; if (window.bookshelfSeason?.papers && !scene) scatter(); }
        if (layout === desktop && settled) {
            if (scrollY > innerHeight * 1.2 && !scene) return; // Covered by the next page.
            if (!trip.home) place();
        }
        render(clock, elapsed, now);
        const after = clock - trip.wind - trip.air;
        if (after > .62 && !settled) { settled = true; back.hidden = trip.home; if (!trip.home) { place(); landed(); } }
        if (trip.home && after > 1.35) {
            // Home again: bring the ordinary picture back underneath, then fade this drawing away.
            picture.style.visibility = '';
            fade += elapsed / .35;
            drawing.style.opacity = ((scene ? .1 : 1) * Math.max(0, 1 - fade)).toFixed(3);
            if (fade >= 1) home();
        }
    }

    function place() {
        const card = spot(scene ? trip.to : 'card'), wide = card.width * .5, high = card.width * .45;
        back.style.width = `${wide}px`; back.style.height = `${high}px`;
        back.style.transform = `translate(${(card.x - wide * .44).toFixed(1)}px, ${(card.y - high * .97).toFixed(1)}px)`;
    }

    // Small capitals inside one hairline, left open on the cat's side.
    const speech = document.createElement('div');
    speech.setAttribute('role', 'status');
    speech.style.cssText = 'left:0;top:0;pointer-events:none;opacity:0';
    speech.innerHTML = '<svg aria-hidden="true" style="position:absolute;inset:0;width:100%;height:100%;overflow:visible"><path fill="none" stroke="#9A7850" stroke-width=".7" stroke-linecap="round"/></svg>'
        + '<p style="box-sizing:border-box;margin:0;padding:.9em 1.45em;font:500 1em/1.7 Inter,system-ui,sans-serif;letter-spacing:.125em;text-transform:uppercase;text-wrap:balance;color:#5A432D"></p>';
    const hairline = speech.querySelector('path'), words = speech.querySelector('p');
    const waiting = {};
    let step = 0, hush = 0, pending = 0, purr = null, talking = false;

    function choose(kind) {
        const list = window.bookshelfSeason?.lines[kind] || lines[kind]; // A festival may bring its own.
        if (!waiting[kind]?.length || waiting[kind].list !== list) {
            // The jokes and shelf lines come in a new order each time; the short lists keep theirs.
            // On phones the word about the desktop always comes second.
            const opening = kind === 'shelf' && layout === phone ? 2 : 1, rest = list.slice(opening);
            if (kind === 'shelf' || kind === 'joke') for (let i = rest.length - 1; i > 0; i--) {
                const k = Math.floor(Math.random() * (i + 1));
                [rest[i], rest[k]] = [rest[k], rest[i]];
            }
            waiting[kind] = [...list.slice(0, opening), ...rest];
            waiting[kind].list = list;
        }
        return waiting[kind].shift();
    }

    function calm() {
        purr?.forEach(move => move.cancel());
        purr = null;
        speech.style.pointerEvents = 'none';
    }

    function quiet() {
        calm();
        talking = false;
        clearTimeout(hush);
        speech.style.opacity = 0;
    }

    // Highlighter strokes drawn behind these words, one after another, just after the text appears.
    function highlight(...marked) {
        const parts = words.textContent.split(new RegExp(`(${marked.join('|')})`)); // Every second part is a marked one.
        words.replaceChildren(...parts.map((part, i) => {
            if (i % 2 === 0) return part;
            const mark = document.createElement('span');
            mark.style.cssText = 'position:relative;z-index:0;display:inline-block';
            const stroke = document.createElement('i');
            // In the dark it covers the whole height of the capitals; on the light page it runs along their lower half.
            stroke.style.cssText = `position:absolute;z-index:-1;left:-.2em;right:-.06em;border-radius:.14em;background:#FFD966;transform:scaleX(0);transform-origin:0 50%;${dark() ? 'bottom:.34em;height:1.06em;opacity:.36' : 'bottom:.25em;height:.72em;opacity:.85'}`;
            mark.append(stroke, part);
            stroke.animate({ transform: ['scaleX(0)', 'none'] }, { duration: 600, delay: 600 + (i - 1) * 350, easing: 'cubic-bezier(.5,0,.2,1)', fill: 'forwards' });
            return mark;
        }));
    }

    function tint() {
        const [ink, line] = dark() ? ['#EADBC0', '#C9A873'] : layout === desktop ? ['#3D2B1B', '#7F6040'] : ['#5A432D', '#9A7850'];
        words.style.color = ink;
        hairline.setAttribute('stroke', line);
    }

    // The purr comes from right beside the cat, in the gap on its shelf, so newcomers know who it was.
    // Beside the cat on the cards. From the shelf, over the bookshelf on phones and to its left on wider screens.
    function say(kind, where, given) {
        const book = where === 'book', text = given || choose(kind), at = spot(book ? trip.to : where), unit = at.width / 280, card = book || where === 'card';
        calm();
        const near = kind === 'hello' && layout === desktop, type = near ? Math.max(9, Math.min(layout.type, (at.width * .78 - 8) / 6.4)) : layout.type, side = near ? .95 : 1.45;
        clearTimeout(hush);
        if (book) scene.reader.insertBefore(speech, scene.exit); else if (speech.parentNode !== page) page.append(speech);
        speech.style.transition = 'none';
        speech.style.opacity = 0;
        speech.style.position = layout === desktop && !book ? 'absolute' : 'fixed';
        speech.style.zIndex = layout.words; speech.style.fontSize = `${type}px`;
        tint();
        if (near) hairline.setAttribute('stroke', '#4A3523'); // Dark enough to show against the wood.
        words.textContent = text;
        if (kind === 'hello') { // Each dot on its own, so they can come and go.
            words.textContent = text.replace(/\.+$/, '');
            for (let i = 0; i < 3; i++) words.append(Object.assign(document.createElement('span'), { textContent: '.', style: 'display:inline-block' }));
        }
        if (text === lines.arrive[0]) highlight('masters\\.?');
        if (book) highlight('Sehaj Khaira', 'Santa Singh', 'Sehaj', 'BOOKSHELF');
        // Wrapped text leaves its box too wide, so fit the box to the words.
        words.style.padding = near ? `.5em ${side}em` : `.9em ${side}em`;
        words.style.width = 'max-content';
        const widest = layout.type * (book ? 31 : card ? 23.8 : layout === desktop ? 19 : 18);
        // Beside the cat on the book, only as wide as the room before the button that closes it.
        words.style.maxWidth = `${book && trip.to === 'book' ? Math.min(widest, innerWidth - 198 - at.x - 94 * unit) : widest}px`;
        const range = document.createRange();
        range.selectNodeContents(words);
        const wide = Math.ceil(range.getBoundingClientRect().width + type * side * 2) + 1;
        words.style.width = `${wide}px`;
        const high = words.offsetHeight, r = Math.min(type * 1.67, high / 2), corner = `A${r} ${r} 0 0 1 `;
        // On phones the shelf reaches in behind the words on the cards, so they bring their own piece of wall.
        words.style.background = card && layout === phone ? 'rgba(250,245,237,.94)' : 'none'; words.style.borderRadius = `${r}px`;
        let x, y;
        if (book && trip.to !== 'book') {
            // In the dark above the book, open towards the cat below it.
            x = Math.max(132, Math.min(at.x - wide * .3, innerWidth - wide - 196)); y = Math.max(5, scene.book.getBoundingClientRect().top - high - 7);
            const open = Math.max(r + 18, Math.min(wide - r - 18, at.x - x));
            hairline.setAttribute('d', `M${open + 16} ${high}H${wide - r}A${r} ${r} 0 0 0 ${wide} ${high - r}V${r}A${r} ${r} 0 0 0 ${wide - r} 0H${r}A${r} ${r} 0 0 0 0 ${r}V${high - r}A${r} ${r} 0 0 0 ${r} ${high}H${open - 16}`);
        } else if (card) {
            x = Math.min(at.x + 94 * unit, innerWidth - wide - (book ? 196 : 10)); // Clear of the button that closes the book.
            y = Math.min(at.y - 50 * unit - high / 2, at.y - high - 9);
            hairline.setAttribute('d', `M0 ${high * .42}V${r}${corner}${r} 0H${wide - r}${corner}${wide} ${r}V${high - r}${corner}${wide - r} ${high}H${wide * .3}`);
        } else if (layout === desktop) {
            const shelf = document.querySelector('.hero-image img').getBoundingClientRect(), { left, top } = origin();
            x = shelf.left - left - wide - 22; y = Math.max(shelf.top - top + 4, at.y - 50 * unit - high / 2);
            if (near) { x = at.x - 35 * unit - wide - 4; y = at.y - 60 * unit - high / 2; }
            // Stay clear of the heading on narrower screens.
            const heading = document.querySelector('.hero-text').getBoundingClientRect();
            if (x < heading.right - left && y + high > heading.top - top - 10) y = heading.top - top - 10 - high;
            hairline.setAttribute('d', `M${wide} ${high * .42}V${r}A${r} ${r} 0 0 0 ${wide - r} 0H${r}A${r} ${r} 0 0 0 0 ${r}V${high - r}A${r} ${r} 0 0 0 ${r} ${high}H${wide * .7}`);
        } else {
            y = picture.closest('.hero-visual').getBoundingClientRect().top - high - 6;
            // Keep to the right of whichever heading letters reach down this far.
            const title = document.createRange(), letters = document.createTreeWalker(document.querySelector('.hero-text h1'), NodeFilter.SHOW_TEXT);
            const heading = [];
            while (letters.nextNode()) {
                if (!letters.currentNode.data.trim()) continue;
                title.selectNodeContents(letters.currentNode);
                heading.push(...[...title.getClientRects()].filter(box => box.bottom - box.height * .2 > y));
            }
            const clear = Math.max(10, ...heading.map(box => box.right + 12));
            x = Math.min(innerWidth - wide - 10, Math.max(clear, at.x - wide / 2));
            const open = Math.max(r + 18, Math.min(wide - r - 18, at.x - x));
            hairline.setAttribute('d', `M${open + 16} ${high}H${wide - r}A${r} ${r} 0 0 0 ${wide} ${high - r}V${r}A${r} ${r} 0 0 0 ${wide - r} 0H${r}A${r} ${r} 0 0 0 0 ${r}V${high - r}A${r} ${r} 0 0 0 ${r} ${high}H${open - 16}`);
        }
        speech.style.left = `${x.toFixed(1)}px`; speech.style.top = `${y.toFixed(1)}px`;
        speech.offsetWidth; // Start the fade from nothing.
        speech.style.transition = 'opacity .45s ease';
        speech.style.opacity = 1;
        talking = true;
        const reading = book ? 1700 + text.length * 50 : 1300 + text.length * 48;
        // The purr goes on until it is answered, and so does the word about the light.
        if (kind !== 'hello' && !(asking && kind === 'invite')) hush = setTimeout(quiet, reading + 600);
        return reading;
    }

    // Leave after a pause, ignoring taps until then.
    function later(delay, right) {
        back.hidden = button.hidden = true;
        pending = setTimeout(() => { pending = 0; quiet(); leap(right); }, delay);
    }

    // 1 leaps down; 2 speaks of the shelf; 3 jokes, then goes home; 4 refuses; 5 gives in and leaps; 6 has had enough,
    // sits a while and goes home. Then it starts over with other lines.
    function touch() {
        met();
        if (scene) { react(); return; }
        if (guide === 'leading') { if (pointed) { say('urge', 'shelf'); lean(); } return; }
        if (pending || (trip && !settled)) return;
        if (asking) {
            // No jokes until the light is off. It insists three times, then lets them be.
            const enough = ++asked > lines.insist.length;
            if (enough) stopAsking();
            say(enough ? 'giveup' : 'insist', 'card');
            react();
            return;
        }
        if (unasked) { unasked = false; say('arrive', 'card'); react(); return; }
        const now = step;
        step = (step + 1) % 6;
        if (now === 0) { quiet(); leap(false); }
        else if (now === 1) {
            const invite = layout === desktop && guide === 'idle' && window.bookshelfSeason?.guide !== false && !invited && !dark() && book;
            if (invite) { invited = true; if (!knowsMasters()) ask(); }
            say(invite ? 'invite' : 'shelf', 'card');
            react();
        }
        else if (now === 2) { later(say('joke', 'card'), true); react(); }
        else if (now === 3) {
            say('refuse', 'shelf');
            shake();
        } else if (now === 4) { say('agree', 'shelf'); later(1500, false); }
        else { later(say('order', 'card') + 1500, true); react(); }
    }

    // The creators' book only shows itself in the dark, on the same shelf as the cat. Once per visit, when the light
    // goes off, the cat returns to the shelf, points the book out, and has a last word when it has been read.
    const book = document.getElementById('creators-shelf-trigger');
    let guide = 'idle', invited = false, pointed = false, watch = 0, nudger = 0;

    // Until someone has read the book once, the cat does not let go of the light: its words stay, they come back after
    // scrolling or a sharper remark, and the bulb swings once to show where the switch is.
    const MASTERS = 'bookshelf-cat-masters';
    let asking = 0, asked = 0, swing = 0;
    function knowsMasters() {
        try { return Boolean(localStorage.getItem(MASTERS)); } catch { return false; }
    }
    function ask() {
        asked = 0;
        swing = performance.now() + 1500;
        clearInterval(asking);
        asking = setInterval(() => {
            const now = performance.now(), y = spot('card').y + origin().top;
            if (document.hidden || !trip || trip.home || !settled || y < 60 || y > innerHeight) return;
            if (talking) rest = Math.max(rest, now + 500);
            else if (now > rest) say('invite', 'card');
            if (now > swing) {
                swing = Infinity; // Once is enough.
                window.dispatchEvent(new Event('bookshelf:bulbhint'));
            }
        }, 200);
    }
    function stopAsking() {
        clearInterval(asking);
        asking = 0;
    }

    function lean() {
        picture.style.transformOrigin = '50% 81%';
        picture.animate([{ transform: 'none' }, { transform: 'skewX(9deg) scaleY(.985)', offset: .22 }, { transform: 'skewX(8deg) scaleY(.99)', offset: .68 }, { transform: 'none' }],
            { duration: 1900, easing: 'cubic-bezier(.4,0,.2,1)' });
    }

    function lead() {
        guide = 'leading'; pointed = false;
        stopAsking();
        clearTimeout(pending); pending = 0;
        quiet();
        if (!trip) button.hidden = false;
        clearInterval(watch);
        const since = performance.now();
        watch = setInterval(() => {
            if (performance.now() - since < 600) return; // Let the room go dark first.
            if (trip) { if (!trip.home && settled) leap(true); return; }
            if (book.disabled || book.hidden) return;
            clearInterval(watch);
            pointed = true;
            say('find', 'shelf'); lean();
            nudger = setTimeout(() => { say('urge', 'shelf'); lean(); }, 7600);
        }, 120);
    }

    function follow(on) {
        if (layout !== desktop || reduced.matches || !book || guide === 'done') return;
        if (window.bookshelfSeason?.guide === false && guide === 'idle') return; // Busy with the festival.
        if (!on) { lead(); return; }
        if (guide === 'idle') return;
        clearInterval(watch); clearTimeout(nudger);
        const kind = guide === 'reading' ? 'proud' : 'missed';
        guide = 'done';
        // Pick the story up again from the shelf.
        if (step === 1 || step === 2) step = 3; else if (step === 5) step = 0;
        setTimeout(() => {
            if (trip) return;
            say(kind, 'shelf');
            if (kind === 'missed') shake();
        }, kind === 'proud' ? 1100 : 500);
    }

    // While the pages of the creators' book turn, the cat leaps onto its top edge and introduces its masters. Every line
    // is said once per visit; an introduction that is opened early is heard first, and then it goes on where it was.
    const told = { meet: 0, again: 0, frontend: 0, backend: 0 }, leans = { meet: [0, 8, 0, -8], again: [8], frontend: [0], backend: [0, 0] };
    let coming = 0, telling = 0, leaving = false, visits = 0;
    const bookView = () => scene?.reader.querySelector('.authors-screen').dataset.view;

    // Whoever takes the book off the shelf a second time hears one line for it, and nothing else. Closing its cover and
    // opening it again in between is still the same visit.
    const speaks = view => visits > 1 ? 'again' : view === 'frontend' || view === 'backend' ? view : 'meet';

    function enter() {
        const reader = document.getElementById('bookshelf-creators');
        if (!reader || layout !== desktop || reduced.matches || scene || (trip && !settled)) return;
        clearTimeout(pending); pending = 0;
        quiet(); sweep();
        // Its story goes on from the shelf afterwards.
        if (step === 1 || step === 2) step = 3; else if (step === 5) step = 0;
        leaving = false;
        deck.style.translate = ''; sunk = 0;
        scene = { reader, book: reader.querySelector('.authors-board'), frontend: reader.querySelector('[data-author="frontend"] .authors-portrait'),
            backend: reader.querySelector('[data-author="backend"] .authors-portrait'), perch: 'book', carrier: reader.querySelector('.creators-flight-carrier'), exit: reader.querySelector('.creators-return') };
        leap(false);
    }

    function arrived() {
        if (leaving) leap(true);
        else if (trip.to !== scene.perch) leap(false, scene.perch);
        else if (!scene.reader.querySelector('.authors-screen').hasAttribute('aria-busy')) tell(speaks(bookView()), 250);
    }

    // From the edge of the book onto a photo, and back, while the pages move to their places.
    let moving = 0;
    function move(perch, delay) {
        hold();
        if (!scene) return;
        scene.perch = perch;
        clearTimeout(moving);
        moving = setTimeout(() => { if (scene && !leaving && settled && trip.to !== scene.perch) leap(false, scene.perch); }, delay);
    }

    function tell(kind, delay) {
        clearTimeout(telling);
        telling = setTimeout(() => {
            const at = told[kind], text = lines[kind][at];
            if (!scene || leaving) return;
            tipTo = text ? leans[kind][at] : 0;
            if (!text) return;
            react();
            if (kind === 'again') told.again++; // Not repeated, even when it is cut short.
            telling = setTimeout(() => { if (kind !== 'again') told[kind]++; quiet(); tell(kind, 420); }, say(kind, 'book', text));
        }, delay);
    }

    function hold() { clearTimeout(telling); quiet(); tipTo = 0; }

    function leave() {
        clearTimeout(coming); clearTimeout(moving);
        if (!scene || leaving) return;
        leaving = true;
        hold();
        if (settled) leap(true);
    }

    const come = () => { clearTimeout(coming); coming = setTimeout(enter, 1600); }; // So that it lands as the pages come to rest.
    window.addEventListener('bookshelf:open', come, true);
    window.addEventListener('bookshelf:close', leave, true);
    window.addEventListener('bookshelf:view', event => {
        const { view } = event.detail;
        if (!scene || !settled || leaving || view === 'cover' || trip.to !== scene.perch) return; // Landing will do it.
        tell(speaks(view), 350);
    }, true);
    document.addEventListener('click', event => {
        const screen = event.target.closest?.('#bookshelf-creators .authors-screen');
        if (!screen || screen.hasAttribute('aria-busy')) return;
        if (event.target.closest('.authors-cover-front')) come();
        else if (event.target.closest('.authors-read')) move(event.target.closest('[data-author]').dataset.author, 1000);
        else if (event.target.closest('.authors-back')) { if (screen.dataset.view === 'spread') leave(); else move('book', 700); }
    }, true);

    function shake() { // A small, firm no.
        picture.animate({ transform: ['none', 'translateX(-1.6px)', 'translateX(1.6px)', 'translateX(-1.2px)', 'translateX(.8px)', 'none'] }, { duration: 420, easing: 'ease-in-out' });
    }

    function react() { nudge = flick = performance.now() / 1000; }

    function landed() {
        if (scene) { arrived(); return; }
        if (guide !== 'leading' && step === 1 && !unasked) say('arrive', 'card'); // After giving in, it lands in silence.
    }

    function leap(home, perch = 'book') {
        if (trip && !settled) return; // Already in the air.
        shapes ||= prepare();
        const from = trip && !trip.home ? trip.to : 'shelf';
        trip = home ? { home, right: true, from, to: 'shelf', wind: .62, ...layout.up } : { home, right: false, from, to: scene ? perch : 'card', wind: .5, ...layout.down };
        if (scene) {
            if (home) trip.start = spot(from); // The pages are already closing under it.
            else {
                trip.entering = from === 'shelf' || from === 'card';
                trip.right = spot(perch).x > spot(from).x;
                trip.rise = 34;
                if (!trip.entering) trip.air = .74;
            }
        }
        settled = false; back.hidden = true; button.hidden = true;
        clock = fade = 0; dropped = false;
        nudge = -9;
        nextFlick = performance.now() / 1000 + 3;
        settle();
        if (frame) return;
        last = 0;
        render(0, 0, performance.now() / 1000);
        picture.style.visibility = 'hidden';
        frame = requestAnimationFrame(tick);
    }

    // Its stage lies over the cards, or inside the book's own layer, where a warm edge lifts it from the dark.
    function settle() {
        const place = scene ? 'position:fixed;inset:0;z-index:3' : layout.stage;
        stage.style.cssText = `${place};pointer-events:none;overflow:hidden`;
        drawing.style.filter = scene ? 'drop-shadow(0 0 .7px rgba(255,220,168,.95)) drop-shadow(0 0 15px rgba(255,188,112,.3))' : '';
        if (scene) scene.reader.insertBefore(stage, scene.exit); else page.append(stage);
    }

    function home() {
        if (scene) scene.carrier.style.translate = '';
        scene = null; tip = tipTo = 0;
        drawing.style.filter = '';
        cancelAnimationFrame(frame);
        frame = 0; trip = null; settled = true;
        stage.remove();
        drawing.style.opacity = '';
        deck.style.translate = ''; sunk = 0;
        curve.splice(0, curve.length, ...tails.sit); drift.fill(0); reading = 0;
        picture.style.visibility = '';
        back.hidden = true;
        button.hidden = reduced.matches;
    }

    // Newcomers take the cat for a picture, so it sits there purring until they click it for the first time.
    const MEMORY = 'bookshelf-cat-met';
    let greeting = 0, rest = 0, unasked = false;
    function met() {
        clearInterval(greeting);
        try { localStorage.setItem(MEMORY, '1'); } catch { /* Then it purrs again next time. */ }
    }

    // Only while the cat can be seen sitting on its shelf, with nothing in front of it and the page at rest.
    function canPurr() {
        const box = picture.getBoundingClientRect(), x = box.left + box.width * .52, y = box.top + box.height / 2;
        return performance.now() > rest && !trip && !step && guide === 'idle' && !dark() && y > 0 && y < innerHeight && seat.contains(document.elementFromPoint(x, y));
    }

    function greet() {
        if (reduced.matches) return;
        let known = false;
        try { known = Boolean(localStorage.getItem(MEMORY)); } catch { /* It cannot remember, so it purrs. */ }
        if (layout === phone) { comeDown(known); return; }
        if (known) return;
        rest = performance.now() + 2500;
        greeting = setInterval(() => {
            if (document.hidden || canPurr() === Boolean(purr)) return;
            if (purr) quiet(); else hum('shelf');
        }, 250);
    }

    // On phones it does not wait to be asked: it leaps down as soon as the page is there. Newcomers hear it purr on the
    // cards until they tap it. Then it says its lines, one a tap, and goes home.
    function comeDown(known) {
        rest = performance.now() + 700;
        greeting = setInterval(() => {
            if (document.hidden || performance.now() < rest) return;
            if (!trip && !step) { step = 1; unasked = true; leap(false); return; }
            if (!unasked || known) { clearInterval(greeting); return; }
            if (settled && !purr) hum('card');
        }, 200);
    }

    function hum(where) {
        say('hello', where);
        speech.style.pointerEvents = 'auto'; speech.style.cursor = 'pointer';
        // One dot, two, three, and again. The word only sways a little, and the body rises and falls as it purrs.
        const soft = { iterations: Infinity, direction: 'alternate', easing: 'ease-in-out' }, hidden = { opacity: 0, transform: 'translateY(.18em)' }, shown = { opacity: 1, transform: 'none' };
        purr = [
            words.animate({ transform: ['translateX(-.6px) rotate(-.5deg)', 'translateX(.6px) rotate(.5deg)'] }, { ...soft, duration: 1050 }),
            ...[...words.children].slice(1).map((dot, i) => dot.animate(
                [{ ...hidden, offset: 0 }, { ...hidden, offset: .25 + i * .25 }, { ...shown, offset: .36 + i * .25 }, { ...shown, offset: .92 }, { ...hidden, offset: 1 }],
                { duration: 2100, iterations: Infinity }))
        ];
        if (where !== 'shelf') return; // On the cards it breathes anyway.
        picture.style.transformOrigin = '50% 81%';
        purr.push(picture.animate({ transform: ['none', 'scale(1.008, 1.03)'] }, { ...soft, duration: 1050 }));
    }
    speech.addEventListener('click', () => { if (purr) touch(); });

    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-label', 'Cat');
    button.addEventListener('click', touch);
    back.addEventListener('click', touch);
    seat.append(button);
    // A roomy target over the small cat on phones; just the cat itself on wider screens.
    function arrange() {
        layout = mobile.matches ? phone : desktop; deck = layout.deck; lines = layout.lines;
        for (const kind in waiting) delete waiting[kind];
        button.style.cssText = 'position:absolute;padding:0;border:0;background:none;cursor:pointer;-webkit-tap-highlight-color:transparent;'
            + (layout === phone ? 'left:50%;top:50%;width:52px;height:48px;margin:-24px 0 0 -26px' : 'left:36%;top:26%;width:44%;height:58%;border-radius:12px');
    }

    // A new card arriving underneath gives the cat a small bob.
    new MutationObserver(() => { if (layout === phone && trip && !trip.home && settled) nudge = performance.now() / 1000; })
        .observe(cards, { subtree: true, attributes: true, attributeFilter: ['class'] });
    document.addEventListener('visibilitychange', () => {
        cancelAnimationFrame(frame);
        last = 0;
        if (trip && !document.hidden) frame = requestAnimationFrame(tick);
    });
    window.addEventListener('resize', () => { quiet(); rest = Math.max(rest, performance.now() + 400); if (trip) place(); });
    const reset = () => { clearTimeout(coming); clearTimeout(telling); clearTimeout(moving); stopAsking(); clearInterval(greeting); unasked = false; clearTimeout(pending); pending = step = 0; quiet(); sweep(); home(); arrange(); };
    mobile.addEventListener('change', reset);
    reduced.addEventListener('change', reset);
    // The still picture on the shelf wears whatever the season brings, such as glasses at exam time.
    const plain = picture.src;
    let worn = '', dressed = '';
    async function dress() {
        const wear = window.bookshelfSeason?.glasses || '';
        if (wear === worn) return;
        worn = wear;
        if (!wear) { picture.src = plain; return; }
        if (!dressed) {
            const response = await fetch(plain);
            if (!response.ok) return;
            dressed = URL.createObjectURL(new Blob([(await response.text()).replace('</svg>', `${wear}</svg>`)], { type: 'image/svg+xml' }));
        }
        if (worn === wear) picture.src = dressed; // Unless it was switched off meanwhile.
    }
    const change = () => { dress().catch(() => { /* It simply goes without. */ }); };
    window.addEventListener('bookshelf:seasonchange', change);
    change();

    window.addEventListener('bookshelf:lightchange', event => { tint(); follow(event.detail.on); });
    window.addEventListener('bookshelf:creatorschange', event => {
        quiet();
        if (event.detail.active) try { localStorage.setItem(MASTERS, '1'); } catch { /* Then it asks again next time. */ }
        if (event.detail.active) { visits++; clearTimeout(pending); pending = 0; stopAsking(); }
        if (!event.detail.active || guide !== 'leading') return;
        guide = 'reading';
        clearInterval(watch); clearTimeout(nudger);
    });
    // The words are not carried along with the page.
    window.addEventListener('scroll', () => {
        if (layout === desktop || purr) quiet();
        rest = Math.max(rest, performance.now() + 500);
    }, { passive: true });
    arrange();
    home();
    rehearse();
    Promise.resolve(window.bookshelfLoader?.finished).then(greet);
})();
