// Streak banners: a moving light show for each level. Needs streak-flame.js.
(() => {
    'use strict';
    // One light show per streak level. Everything is drawn for one half and mirrored around the flame.
    const SHOWS = {
        1: { dark: ['#123049', '#1E4D70'], glow: '#9BDCFF', lights: ['#DFF5FF', '#8CCBEA', '#FFFFFF'], show: 'snow', gap: 26, chevrons: 0 },
        7: { dark: ['#3A1F05', '#6B3B07'], glow: '#FFC93F', lights: ['#FFD95A', '#FFF3B8', '#FF9F1A'], show: 'bars', gap: 20, chevrons: 1 },
        15: { dark: ['#3D1406', '#7A2B08'], glow: '#FF8A2A', lights: ['#FF7414', '#FFB02E', '#FFE58A'], show: 'towers', gap: 30, chevrons: 2 },
        25: { dark: ['#35060D', '#74101A'], glow: '#FF4B33', lights: ['#FFD9A0', '#FFB01F', '#FF5A3C'], show: 'dots', gap: 12, chevrons: 3 },
        50: { dark: ['#07123F', '#122C8C'], glow: '#3F8CFF', lights: ['#FFFFFF', '#5FE6FF', '#2E7BFF'], show: 'diamonds', gap: 6, chevrons: 3 },
        100: { dark: ['#1B0745', '#451290'], glow: '#B45CFF', lights: ['#FF7BE5', '#FFD84A', '#7CE8FF', '#A743FF', '#FFFFFF'], show: 'disco', gap: 24, chevrons: 3 },
        200: { dark: ['#150C04', '#4A2706'], glow: '#FFB31F', lights: ['#FFD95A', '#FFFFFF', '#FF9A12', '#FFF0A8', '#F26A0A'], show: 'confetti', gap: 22, chevrons: 4, bolts: true },
    };
    const wait = ms => new Promise(done => setTimeout(done, ms));
    const TAU = Math.PI * 2, LOOP = 2.1, PACE = .62, clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v)), ease = v => { v = clamp(v); return v * v * (3 - 2 * v); };
    const seed = (n, k = 1) => { const v = Math.sin(n * 127.1 + k * 311.7) * 43758.5453; return v - Math.floor(v); };
    const bell = v => Math.exp(-v * v);

    // each show gets: c (canvas, origin at the card's middle), w (half width), h (height), t (seconds), s (its colours)
    const draw = {
        snow(c, w, h, t, s) {
            for (let i = 0; i < 24; i += 1) { c.globalAlpha = .10 + .10 * seed(i, 4); c.fillStyle = s.lights[1]; slant(c, 26 + i * 14, 0, 7, h); }
            const shine = (t * .22 % 1) * (w + 160) - 60; c.globalAlpha = .30; c.fillStyle = '#fff'; slant(c, shine, 0, 30, h);
            for (let i = 0; i < 20; i += 1) { const y = ((t * (.07 + .07 * seed(i)) + seed(i, 2)) % 1) * (h + 14) - 7, x = 46 + seed(i, 3) * (w - 52) + Math.sin(t * .8 + i) * 5; c.globalAlpha = .45 + .5 * seed(i, 5); disc(c, x, y, 1.1 + seed(i, 6) * 2, '#fff'); }
        },
        bars(c, w, h, t, s) {
            for (let i = 0; i < 30; i += 1) {
                const x = 18 + i * 12, p = x / w; c.globalAlpha = .13; c.fillStyle = s.lights[0]; slant(c, x, 0, 6, h);
                const lit = Math.max(Math.pow(Math.max(0, Math.sin(TAU * (t / LOOP - p * .85 + seed(i) * .16))), 7), .8 * Math.pow(Math.max(0, Math.sin(TAU * (t / LOOP * 1.5 - p * 1.3 + .4 + seed(i, 2) * .2))), 14));
                if (lit > .03) { const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, s.lights[1]); g.addColorStop(1, s.lights[2]); c.fillStyle = g; c.globalAlpha = lit * .28; slant(c, x - 4, 0, 14, h); c.globalAlpha = lit; slant(c, x, 0, 6.5, h); }
            }
        },
        towers(c, w, h, t, s) {
            const step = 13, block = 8.2;
            for (let i = 0; i < w / step; i += 1) {
                const x = 30 + i * step, beat = .5 + .5 * Math.sin(TAU * (t / LOOP * 1.5 - i * .115)), jump = .5 + .5 * Math.sin(TAU * (t / LOOP * 2 + seed(i) * .9)), high = (.12 + .62 * beat * beat + .30 * jump * beat) * (h / block);
                for (let j = 0; j < h / block; j += 1) { const on = clamp(high - j), k = j / (h / block); c.fillStyle = k < .34 ? s.lights[0] : k < .68 ? s.lights[1] : s.lights[2]; c.globalAlpha = .07 + on * .93; round(c, x, h - (j + 1) * block + 1, step - 3.5, block - 2.4, 1.8); }
            }
        },
        dots(c, w, h, t, s) {
            const gap = 14.5, turn = t / LOOP % 1;
            for (let i = 0; i < w / gap + 1; i += 1) for (let j = 0; j < h / gap; j += 1) {
                const x = 12 + i * gap, y = h - 7 - j * gap, u = x / w, late = j / (h / gap) * .42 + Math.abs(Math.sin(u * 5.2 + .6)) * .22, up = ease((turn * 1.75 - late) * 4.2), off = ease((turn * 1.75 - late - .74) * 3.4), on = up * (1 - off);
                c.globalAlpha = .34 + .14 * Math.sin(t * 2.4 + i * .7 + j); disc(c, x, y, 2.3, s.lights[2]); if (on < .02) continue;
                const small = seed(i * 7 + j, 3) > .66, colour = off > .25 ? s.lights[1] : small ? s.lights[1] : up < .8 ? s.lights[2] : s.lights[0], r = (small ? 3.4 : 5.4) * on;
                c.globalAlpha = .24 * on; disc(c, x, y, r * 1.750, s.lights[2]); c.globalAlpha = 1; disc(c, x, y, r, colour);
            }
        },
        diamonds(c, w, h, t, s) {
            const turn = t / LOOP % 1, front = 1.45 - turn * 1.9, size = 21;
            const g = c.createLinearGradient((front - .1) * w, 0, (front + .55) * w, 0); g.addColorStop(0, 'rgba(46,123,255,0)'); g.addColorStop(.35, 'rgba(60,140,255,.75)'); g.addColorStop(1, 'rgba(46,123,255,0)'); c.globalAlpha = 1; c.fillStyle = g; c.fillRect(0, 0, w, h);
            for (let i = 0; i < w / size * 2 + 2; i += 1) for (let j = -1; j < h / size + 1; j += 1) {
                const x = i * size / 2 + 6, y = j * size + (i % 2 ? size / 2 : 0), u = x / w, d = u - front; if (d < -.12 || d > .62) continue;
                const on = ease((d + .10) * 7) * (1 - ease((d - .22) * 3)), r = size * .385 * on; if (r < .8) continue;
                c.globalAlpha = 1; c.fillStyle = d < .08 ? s.lights[1] : d < .24 ? s.lights[0] : seed(i, j + 3) > .5 ? s.lights[1] : '#9FC4FF'; c.beginPath(); c.moveTo(x, y - r); c.lineTo(x + r, y); c.lineTo(x, y + r); c.lineTo(x - r, y); c.fill();
            }
            c.lineJoin = 'miter';
            for (let i = 0; i < 3; i += 1) { const k = (t / LOOP + .45 + i * .16) % 1, x = 34 + k * w * .62; c.globalAlpha = (1 - k) * (i ? .75 : 1); c.strokeStyle = s.lights[i === 1 ? 0 : 1]; c.lineWidth = 4.5 - k * 3; c.beginPath(); c.moveTo(x - h * .5, 0); c.lineTo(x, h / 2); c.lineTo(x - h * .5, h); c.stroke(); }
        },
        disco(c, w, h, t, s) {
            for (let i = 0; i < 3; i += 1) { const k = (t / LOOP * .5 + i / 3) % 1, r = 30 + k * w * 1.05; c.globalAlpha = .55 * Math.sin(k * Math.PI); c.strokeStyle = s.lights[3]; c.lineWidth = 2 + k * 5; c.beginPath(); c.arc(0, h / 2, r, -1.2, 1.2); c.stroke(); }
            for (let i = 0; i < 30; i += 1) {
                const k = (t / LOOP * .62 + seed(i)) % 1, far = Math.pow(k, 1.55), lane = (seed(i, 2) - .5) * 2, x = 26 + far * w * 1.06, y = h / 2 + lane * h * (.16 + far * .52), r = 1.5 + far * 10.5 * (.6 + seed(i, 3) * .6), colour = s.lights[Math.floor(t / LOOP * 2 + seed(i, 4) * 9) % s.lights.length], on = ease(k * 7) * (1 - ease((k - .9) * 10));
                c.globalAlpha = .22 * on; disc(c, x, y, r * 1.7, colour); c.globalAlpha = (seed(i, 6) > .72 ? .45 : 1) * on; disc(c, x, y, r, colour);
            }
        },
        confetti(c, w, h, t, s) {
            for (let i = 0; i < 9; i += 1) { const x = 30 + i / 9 * w, lit = .5 + .5 * Math.sin(TAU * (t / LOOP + seed(i))); const g = c.createLinearGradient(0, h, 0, 0); g.addColorStop(0, '#FFA51F'); g.addColorStop(1, 'rgba(255,165,31,0)'); c.fillStyle = g; c.globalAlpha = .10 + .42 * lit; slant(c, x, 0, 20 + seed(i, 2) * 16, h); }
            for (let i = 0; i < 64; i += 1) {
                const fast = .34 + seed(i, 2) * .5, k = (t / LOOP * fast + seed(i)) % 1, x = 22 + seed(i, 3) * (w - 18) + Math.sin(t * 1.4 + i) * 4, y = h + 12 - k * (h + 26), flip = Math.abs(Math.cos(t * (2.4 + seed(i, 4) * 2.6) + i)), size = (4 + seed(i, 5) * 8) * (.55 + .45 * Math.sin(k * Math.PI)), colour = s.lights[i % s.lights.length];
                c.save(); c.translate(x, y); c.transform(1, -.32, 0, 1, 0, 0); c.globalAlpha = .20 * flip; c.fillStyle = colour; c.fillRect(-size * .95 * flip, -size * 1.1, size * 1.9 * flip, size * 2.2); c.globalAlpha = .35 + .65 * flip; c.fillRect(-size * .5 * flip - .4, -size * .66, size * flip + .8, size * 1.320); c.restore();
            }
        },
    };
    function disc(c, x, y, r, colour) { c.fillStyle = colour; c.beginPath(); c.arc(x, y, Math.max(0, r), 0, TAU); c.fill(); }
    function slant(c, x, y, w, h) { const lean = h * .17; c.beginPath(); c.moveTo(x + lean, y); c.lineTo(x + w + lean, y); c.lineTo(x + w, y + h); c.lineTo(x, y + h); c.fill(); }
    function round(c, x, y, w, h, r) { c.beginPath(); c.roundRect(x, y, w, h, r); c.fill(); }

    const cards = new Set(), still = matchMedia('(prefers-reduced-motion: reduce)');
    function paint(card, now) {
        const { canvas, c, s, level, open } = card, shut = 1 - open, scale = Math.min(devicePixelRatio || 1, 2), W = canvas.clientWidth, H = canvas.clientHeight; if (!W) return;
        if (canvas.width !== Math.round(W * scale)) { canvas.width = Math.round(W * scale); canvas.height = Math.round(H * scale); }
        const t = now / 1000 * PACE + card.shift, half = W * card.mid, reach = Math.max(half, W - half); c.setTransform(scale, 0, 0, scale, 0, 0); c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
        let g = c.createLinearGradient(0, 0, 0, H); g.addColorStop(0, s.dark[1]); g.addColorStop(1, s.dark[0]); c.fillStyle = g; c.fillRect(0, 0, W, H);
        for (const side of [-1, 1]) { c.save(); c.setTransform(scale * side, 0, 0, scale, half * scale, 0); c.beginPath(); c.rect(0, 0, reach, H); c.clip(); c.translate(-s.gap * open, 0); draw[s.show](c, reach + s.gap * open, H, t, s); c.restore(); }
        // the middle stays calm and glows, so the flame and its number are always clear
        const beat = .84 + .16 * Math.sin(t * 4.2); c.globalAlpha = shut;
        g = c.createRadialGradient(half, H / 2, 6, half, H / 2, H * 1.25); g.addColorStop(0, s.dark[0] + 'F2'); g.addColorStop(.42, s.dark[0] + 'B8'); g.addColorStop(1, s.dark[0] + '00'); c.fillStyle = g; c.fillRect(0, 0, W, H);
        g = c.createRadialGradient(half, H * .55, 4, half, H * .55, H * .95); g.addColorStop(0, s.glow + 'AA'); g.addColorStop(1, s.glow + '00'); c.globalAlpha = (level === 1 ? .5 : .8) * beat * (.34 + .66 * shut); c.fillStyle = g; c.fillRect(0, 0, W, H);
        for (const side of shut > .01 ? [-1, 1] : []) {
            c.setTransform(scale * side, 0, 0, scale, half * scale, 0); c.lineJoin = 'round'; c.lineCap = 'round';
            const arrows = s.chevrons;
            for (let i = 0; i < arrows; i += 1) { const push = Math.pow(Math.max(0, Math.sin(TAU * (t / LOOP * 1.5 - i * .13))), 3), x = 48 + i * 12 + push * 4, high = (13 - i * 2.1); c.globalAlpha = (.62 + .38 * push) * shut; for (const [colour, wide] of [['#120803', 7.5], [[s.glow, s.lights[0], s.lights[1], s.lights[2]][i % 4], 3.8]]) { c.strokeStyle = colour; c.lineWidth = wide; c.beginPath(); c.moveTo(x, H / 2 - high); c.lineTo(x + high * .62, H / 2); c.lineTo(x, H / 2 + high); c.stroke(); } }
            if (s.bolts) for (const up of [-1, 1]) { const hit = .6 + .4 * Math.sin(t * 9 + up); c.globalAlpha = hit * shut; for (const [colour, wide] of [['#120803', 6.5], [s.lights[1], 2.8]]) { c.strokeStyle = colour; c.lineWidth = wide; c.beginPath(); c.moveTo(36, H / 2 + up * 18); c.lineTo(48, H / 2 + up * 21); c.lineTo(46, H / 2 + up * 27); c.lineTo(62, H / 2 + up * 34); c.stroke(); } }
        }
        c.setTransform(scale, 0, 0, scale, 0, 0); c.globalAlpha = 1; g = c.createLinearGradient(0, 0, 0, H); g.addColorStop(0, 'rgba(255,255,255,.13)'); g.addColorStop(.10, 'rgba(255,255,255,0)'); g.addColorStop(.7, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,.34)'); c.fillStyle = g; c.fillRect(0, 0, W, H);
    }
    let running = false;
    const loop = now => { running = false; cards.forEach(card => card.seen && paint(card, now)); start(); };
    const start = () => { if (!running && !still.matches && !document.hidden && [...cards].some(card => card.seen)) { running = true; requestAnimationFrame(loop); } };
    const eye = new IntersectionObserver(list => { list.forEach(entry => cards.forEach(card => { if (card.canvas !== entry.target) return; card.seen = entry.isIntersecting; if (card.seen) paint(card, performance.now()); else if (!card.canvas.isConnected) { cards.delete(card); eye.unobserve(card.canvas); } })); start(); });
    document.addEventListener('visibilitychange', start);
    window.StreakBanners = {
        levels: Object.keys(SHOWS).map(Number),
        make(level, { locked = false, ribbon = false } = {}) {
            const s = SHOWS[level], box = document.createElement('div'); box.className = `streak-card${locked ? ' is-locked' : ''}${ribbon ? ' is-ribbon' : ''}`; box.style.setProperty('--dark', s.dark[0]); box.style.setProperty('--edge', s.glow);
            box.innerHTML = `<div class="cloth"><canvas></canvas></div>${ribbon ? '' : `<span>${level} ${level === 1 ? 'DAY' : 'DAYS'}</span>`}${locked ? `<div class="goal"><i class="fl"></i><b>${level}</b></div><div class="veil" style="--late:${(-level * .73 % 9.5).toFixed(2)}s"></div><em><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><rect x="4.5" y="10.5" width="15" height="10.5" rx="2.5" fill="currentColor" stroke="none"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg></em>` : ''}`;
            const canvas = box.querySelector('canvas'), card = { mid: ribbon ? .615 : .5, canvas, c: canvas.getContext('2d'), s, level, shift: level * .37, seen: false, open: locked ? 0 : 1 }; cards.add(card); eye.observe(canvas); if (locked) StreakFlame.light(box.querySelector('.fl'), level);
            // the streak is done: the lock drops off, the flame swells and flies away, and the lights take over
            box.unlock = async () => {
                if (!box.classList.contains('is-locked')) return; const flame = box.querySelector('.fl'), number = box.querySelector('b'), lock = box.querySelector('em'), goal = box.querySelector('.goal'), veil = box.querySelector('.veil');
                const finish = () => { card.open = 1; goal.remove(); veil.remove(); lock.remove(); box.classList.remove('is-locked', 'is-opening'); paint(card, performance.now()); };
                if (still.matches) return finish();
                lock.animate({ rotate: ['0deg', '-16deg', '14deg', '-10deg', '0deg'] }, { duration: 420 }); await wait(400);
                lock.animate([{ transform: 'none', opacity: 1 }, { transform: 'translate(-10px,-16px) rotate(-24deg)', opacity: 1, offset: .3 }, { transform: 'translate(-26px,64px) rotate(-120deg)', opacity: 0 }], { duration: 620, easing: 'cubic-bezier(.4,0,.8,.6)', fill: 'forwards' });
                // the colour comes back first, while the flame gathers itself
                box.classList.add('is-opening'); veil.animate({ opacity: [1, 0] }, { duration: 380, easing: 'ease-in', fill: 'forwards' });
                flame.animate({ transform: ['none', 'scale(1.1,.86) translateY(5px)', 'scale(1.34)'] }, { duration: 430, easing: 'ease-in-out', fill: 'forwards' }); number.animate({ transform: ['none', 'scale(1.25)', 'scale(.3)'], opacity: [1, 1, 0] }, { duration: 430, fill: 'forwards' }); await wait(430);
                const flash = document.createElement('u'); flash.style.cssText = `position:absolute;inset:0;border-radius:inherit;background:radial-gradient(circle at 50% 55%,#fff,${s.glow} 22%,transparent 62%);pointer-events:none`; box.append(flash); flash.animate({ opacity: [1, 0], transform: ['scaleX(.35)', 'scaleX(1.05)'] }, { duration: 620, easing: 'ease-out', fill: 'forwards' });
                flame.animate([{ transform: 'scale(1.34)', opacity: 1 }, { transform: 'translateY(-34px) scale(1.15,1.45)', opacity: 1, offset: .35 }, { transform: 'translateY(-130px) scale(.35,.8)', opacity: 0 }], { duration: 760, easing: 'cubic-bezier(.45,0,.8,.5)', fill: 'forwards' });
                const from = performance.now(); await new Promise(done => { const grow = now => { card.open = ease((now - from) / 900); if (now - from < 900 && !document.hidden) requestAnimationFrame(grow); else done(); }; requestAnimationFrame(grow); });
                flash.remove(); finish();
            };
            return box;
        },
    };
})();
