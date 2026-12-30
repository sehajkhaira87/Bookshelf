// Paper pages for the phone homepage. Loaded only while they are switched on in the UI editor.
// The corner follows the finger, the paper folds over, and the page underneath appears.
window.bookshelfPaperPages = ({ cards, track, rail, selector, mobile, reduced, select, current, busy }) => {
    const paper = [[255, 255, 255], [250, 243, 231], [244, 233, 214], [236, 222, 196]];
    const ear = 26; // The corner that always stays folded up.
    const smooth = t => (1 - Math.cos(Math.PI * t)) / 2;
    const limit = (value, low = 0, high = 1) => Math.max(low, Math.min(high, value));
    const shade = (depth, p = 0) => `rgb(${paper[depth].map(value => Math.round(value + (255 - value) * p))})`;
    const element = (className, parent) => {
        const node = document.createElement('span');
        node.className = className;
        node.setAttribute('aria-hidden', 'true');
        parent.append(node);
        return node;
    };
    const flap = element('feature-flap', track);
    const back = element('feature-flap-paper', flap);
    const finger = element('feature-finger', track);
    const hint = element('feature-hint', rail);
    hint.innerHTML = '<svg viewBox="0 0 26 12"><path d="M22 1l-5 5 5 5"/><path d="M14 1L9 6l5 5"/><path d="M6 1L1 6l5 5"/></svg>Swipe to turn the page';
    rail.classList.add('show-hint');

    let front = 0, run = 0, timer, started = false, taught = false;
    // The page being moved: which corner is held, where it is, and how fast it is going.
    let turning = null;
    const beside = step => (front + step + cards.length) % cards.length;

    const size = () => ({ width: cards[0].offsetWidth, height: cards[0].offsetHeight });

    // Paper does not stretch, so the corner stays within reach of both ends of the spine.
    function within(corner, edge) {
        const { width, height } = size();
        let { x, y } = corner;
        for (let i = 0; i < 3; i++) {
            for (const [end, reach] of [[edge, width], [height - edge, Math.hypot(width, height)]]) {
                const far = Math.hypot(x, y - end);
                if (far > reach) { x *= reach / far; y = end + (y - end) * reach / far; }
            }
        }
        return { x, y };
    }

    // The path a page takes when nobody is holding it.
    function pathAt(t) {
        const { width, height } = size();
        const lift = ear * .85 * (1 - t) + height * .42 * Math.sin(Math.PI * t);
        return within({ x: width - ear - t * (2 * width - ear), y: height - lift }, height);
    }

    // Keep the part of a generous box on one side of the fold.
    function cut(middle, normal, side, width, height) {
        const room = 60;
        const box = [[-room, -room], [width + room, -room], [width + room, height + room], [-room, height + room]];
        const distance = ([x, y]) => ((x - middle.x) * normal.x + (y - middle.y) * normal.y) * side;
        const kept = [];
        box.forEach((point, i) => {
            const next = box[(i + 1) % 4], a = distance(point), b = distance(next);
            if (a >= 0) kept.push(point);
            if (a * b < 0) {
                const k = a / (a - b);
                kept.push([point[0] + (next[0] - point[0]) * k, point[1] + (next[1] - point[1]) * k]);
            }
        });
        return kept.length > 2
            ? `polygon(${kept.map(([x, y]) => `${x.toFixed(2)}px ${y.toFixed(2)}px`).join(',')})` : 'polygon(0 0,0 0,0 0)';
    }

    function fold(page, corner, edge) {
        const card = cards[page], { width, height } = size();
        if (!width) return;
        const dx = width - corner.x, dy = edge - corner.y, length = Math.hypot(dx, dy);
        if (length < 1) { card.style.clipPath = ''; flap.style.opacity = 0; return; }
        const normal = { x: dx / length, y: dy / length };
        const middle = { x: (width + corner.x) / 2, y: (edge + corner.y) / 2 };
        card.style.clipPath = cut(middle, normal, -1, width, height);
        back.style.clipPath = cut(middle, normal, 1, width, height);
        // Mirror the folded part across the fold line.
        const { x, y } = normal, offset = 2 * (middle.x * x + middle.y * y);
        back.style.transform = `matrix(${1 - 2 * x * x},${-2 * x * y},${-2 * x * y},${1 - 2 * y * y},${offset * x},${offset * y})`;
        // Light catches the curve next to the fold.
        const span = Math.abs(width * x) + Math.abs(height * y);
        const at = (middle.x - width / 2) * x + (middle.y - height / 2) * y + span / 2, half = length / 2;
        back.style.backgroundImage = `linear-gradient(${Math.atan2(x, -y)}rad,#D9C6A2 ${at}px,#F4E9D3 ${at + half * .1}px,#FFFAF0 ${at + half * .28}px,#F3E8D3 ${at + half * .62}px,#EADBBE ${at + half}px)`;
        flap.style.zIndex = Number(card.style.zIndex) + 1;
        flap.style.opacity = corner.x < 3 - width ? 0 : 1;
    }

    function stack() {
        cards.forEach((card, i) => {
            const depth = (i - front + cards.length) % cards.length;
            card.style.zIndex = cards.length - depth;
            card.style.clipPath = '';
            card.style.transform = `translate3d(0,${depth * 5}px,0)`;
            card.style.setProperty('--paper', shade(depth));
            card.style.removeProperty('--rise');
            card.classList.remove('is-rising');
            card.classList.toggle('card-active', depth === 0);
            card.classList.toggle('card-next', depth === 1);
            card.classList.toggle('card-hidden', depth > 1);
        });
        fold(front, pathAt(0), size().height);
    }

    function begin(page, under, forward, edge = size().height) {
        document.dispatchEvent(new Event('bookshelf:cardmove')); // Snow falls off a page that moves.
        stack();
        const { width, height } = size();
        const from = !forward ? { x: -width, y: edge } : edge ? pathAt(0) : { x: width, y: 0 };
        turning = { page, under, forward, edge, ...from, vx: 0, vy: 0 };
        cards.forEach((card, i) => {
            card.style.zIndex = i === page ? 8 : i === under ? 7 : card.style.zIndex;
        });
        const top = cards[page], next = cards[under];
        top.classList.add('card-active');
        top.style.transform = 'none';
        top.style.setProperty('--paper', shade(0));
        next.style.clipPath = '';
        if (forward) next.classList.add('is-rising');
    }

    function turn(corner) {
        Object.assign(turning, corner);
        if (turning.forward) {
            // The words come up as the page above them lifts away.
            const { width } = size(), t = (width - corner.x) / (2 * width);
            const p = limit((t - .1) / .62), next = cards[turning.under];
            next.style.setProperty('--rise', p);
            next.style.setProperty('--paper', shade(1, p));
            next.style.transform = `translate3d(0,${5 * (1 - p)}px,0)`;
        }
        fold(turning.page, corner, turning.edge);
    }

    // Pull the corner towards a moving target with a little weight. Stops once it arrives, unless held.
    function pull(id, speed, target, held = () => false) {
        return new Promise(done => {
            let last = performance.now();
            const next = now => {
                if (id !== run || !turning) return done(false);
                let left = Math.min(now - last, 40) / 1000;
                last = now;
                const goal = target(), at = turning;
                let { x, y, vx, vy } = at;
                while (left > 0) {
                    const dt = Math.min(left, .006);
                    vx += (speed * speed * (goal.x - x) - 2 * speed * vx) * dt;
                    vy += (speed * speed * (goal.y - y) - 2 * speed * vy) * dt;
                    x += vx * dt; y += vy * dt; left -= dt;
                }
                const there = Math.hypot(goal.x - x, goal.y - y) < 1.5 && Math.hypot(vx, vy) < 40;
                turn(there && !held() ? within(goal, at.edge) : within({ x, y }, at.edge));
                at.vx = vx; at.vy = vy;
                if (there && !held()) done(true); else requestAnimationFrame(next);
            };
            requestAnimationFrame(next);
        });
    }

    // Resolves false when something else took over the pages.
    function tween(duration, id, step) {
        return new Promise(done => {
            const from = performance.now();
            const next = now => {
                if (id !== run) return done(false);
                const t = limit((now - from) / duration);
                step(t);
                if (t < 1) requestAnimationFrame(next); else done(true);
            };
            requestAnimationFrame(next);
        });
    }

    // Hold a corner: whichever is nearer the finger, top or bottom.
    let touch = null;
    function drag(clientX, clientY) {
        const box = track.getBoundingClientRect(), left = box.left + cards[0].offsetLeft;
        const x = clientX - left, y = clientY - box.top;
        touch ||= { startX: x, startY: y, moved: 0 };
        const dx = x - touch.startX, dy = y - touch.startY, { width, height } = size();
        touch.moved = Math.max(touch.moved, Math.hypot(dx, dy));
        if (!touch.holding) {
            if (touch.moved < 5) return;
            // Pulling right from the inner part of the page brings the last one back.
            const forward = dx <= 0 || touch.startX > width * .6;
            touch.holding = true;
            begin(forward ? front : beside(-1), forward ? beside(1) : front, forward,
                touch.startY < height * .4 ? 0 : height);
            pull(++run, 26, () => touch?.goal || turning, () => Boolean(touch));
        }
        if (turning.forward) {
            // Ease the corner over to the finger, then keep it there.
            const caught = limit((touch.moved - 5) / 55);
            touch.goal = {
                x: width + (x - width) * caught,
                y: turning.edge + (y - turning.edge) * caught
            };
        } else {
            touch.goal = { x: Math.min(-width + Math.max(0, dx) * 2.2, x), y: turning.edge + dy };
        }
    }

    // Says which way the page should go once the finger lifts: -1 on, 1 back, 0 stay.
    function drop() {
        touch = null;
        if (!turning) return 0;
        const { width } = size(), { x, vx, forward } = turning;
        if (forward) return x < width * .45 || (vx < -350 && x < width * .9) ? -1 : 0;
        return x > -width * .45 || vx > 350 ? 1 : 0;
    }

    function reset(to = current()) {
        run++;
        clearTimeout(timer);
        finger.getAnimations().forEach(animation => animation.cancel());
        turning = touch = null;
        front = to;
        if (!mobile.matches) {
            cards.forEach(card => card.removeAttribute('style'));
            return;
        }
        stack();
    }

    async function show(goal, direction, glide) {
        if (goal === front || !glide || !mobile.matches || reduced.matches || document.hidden) {
            reset(goal); wait(); return;
        }
        const forward = direction < 0, { width, height } = size();
        const held = turning && turning.forward === forward && (forward ? turning.under : turning.page) === goal;
        if (!held) begin(forward ? front : goal, forward ? goal : front, forward);
        const id = ++run;
        clearTimeout(timer);
        const { edge } = turning;
        const arrived = held
            ? await pull(id, forward ? 9 : 11, () => forward ? { x: -width, y: edge } : edge ? pathAt(0) : { x: width, y: 0 })
            : await tween(900, id, t => turn(pathAt(forward ? smooth(t) : 1 - smooth(t))));
        if (!arrived) return;
        reset(goal);
        wait();
    }

    async function release() {
        if (!turning) { wait(); return; }
        const { forward, edge } = turning, { width } = size();
        const home = !forward ? { x: -width, y: edge } : edge ? pathAt(0) : { x: width, y: 0 };
        if (!await pull(++run, 13, () => home)) return;
        reset(front);
        wait();
    }

    // A fingertip pulls the corner so people can see what to do.
    async function demo() {
        const id = ++run;
        const show = t => {
            const corner = pathAt(t);
            turn(corner);
            finger.style.translate = `${cards[front].offsetLeft + corner.x}px ${corner.y}px`;
        };
        begin(front, beside(1), true);
        show(0);
        const shown = finger.animate([
            { opacity: 0, transform: 'scale(1.5)' }, { opacity: 1, transform: 'scale(1)' }
        ], { duration: 260, easing: 'ease-out', fill: 'forwards' });
        if (!await tween(320, id, () => {})) return;
        if (!await tween(1050, id, t => show(.42 * smooth(t)))) return;
        finger.animate([{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(1.35)' }], { duration: 240 })
            .finished.then(() => shown.cancel(), () => {});
        select((current() + 1) % cards.length, true, false, -1);
    }

    function wait() {
        clearTimeout(timer);
        if (!started || !mobile.matches || reduced.matches || document.hidden) return;
        timer = setTimeout(() => {
            if (busy() || document.activeElement === selector) wait();
            else if (taught) select((current() + 1) % cards.length, true, false, -1);
            else demo();
        }, taught ? 6000 : 2600);
    }

    // Let the opening animation finish first.
    Promise.resolve(window.bookshelfLoader?.finished).then(() => { started = true; wait(); });
    new ResizeObserver(() => { if (mobile.matches && !turning) stack(); }).observe(track);

    return {
        show, release, reset, wait,
        grab(x, y) { reset(); drag(x, y); },
        drag, drop,
        learned() {
            taught = true;
            rail.classList.remove('show-hint');
        }
    };
};
