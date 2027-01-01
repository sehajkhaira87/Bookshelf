// The streak flame: frozen on the first day, then hotter and brighter as the streak grows.
(() => {
    'use strict';
    // Every outline stays simple, with three points at most. Higher levels grow through colour, glow,
    // a second pale border and, at the very end, twinkling stars.
    const LEVELS = [
        { from: 1, name: 'Frozen', line: '#86C6E8', top: '#FFFFFF', low: '#BDE5F6', bowl: '#5FA9D2', glow: 0, embers: 0, ice: true, path: 'M25 92C25 85 26 79 28 73L31 58Q33 50 41 54L48 59L61 37Q66 29 71 37L85 62C92 73 96 82 96 92C96 112 80 127 60 127C40 127 25 112 25 92Z' },
        { from: 2, name: 'Spark', line: '#FFA81A', top: '#FFE566', low: '#FFBE2E', bowl: '#EE8208', glow: .10, embers: 0, path: 'M25 92C25 85 26 79 28 73L31 58Q33 50 41 54L48 59L61 37Q66 29 71 37L85 62C92 73 96 82 96 92C96 112 80 127 60 127C40 127 25 112 25 92Z' },
        { from: 15, name: 'Warm flame', line: '#FF7414', top: '#FFCE45', low: '#FF9330', bowl: '#E85F0A', glow: .16, embers: 1, path: 'M24 90C24 78 30 68 37 57L53 32Q57 26 61 32L73 50L84 44Q91 41 92 49L96 90C96 111 80 127 60 127C40 127 24 111 24 90Z' },
        { from: 25, name: 'Blaze', line: '#E92C1C', top: '#FFA928', low: '#FF5038', bowl: '#BE1524', glow: .24, embers: 1, path: 'M19 88C19 76 23 66 27 57L30 46Q32 39 39 43L45 47L56 21Q60 14 65 21L78 42L84 37Q90 33 92 41L94 55C98 66 101 77 101 88C101 111 83 129 60 129C37 129 19 111 19 88Z' },
        { from: 50, name: 'Blue fire', line: '#1F55F0', top: '#5FE6FF', low: '#2E92FF', bowl: '#123BBE', glow: .30, embers: 1, path: 'M18 87C18 75 23 64 30 53L53 18Q59 10 65 18L78 38L87 32Q94 28 95 37L97 58C100 68 102 77 102 87C102 111 83 130 60 130C37 130 18 111 18 87Z' },
        { from: 100, name: 'Violet fire', line: '#7420DC', top: '#FF8BEA', low: '#A743FF', bowl: '#4C0FA6', glow: .38, embers: 1, ring: '#D9A8FF', path: 'M17 87C17 77 19 68 21 58L24 38Q26 29 34 34L43 40L57 12Q62 4 68 12L90 48C98 62 103 74 103 87C103 112 84 131 60 131C36 131 17 112 17 87Z' },
        { from: 200, name: 'Eternal flame', line: '#1D120A', top: '#FFF7CF', low: '#FFA31A', bowl: '#C04400', glow: .55, embers: 1, stars: 4, legend: true, path: 'M16 87C16 75 21 64 28 53L52 11Q58 2 65 11L80 36L89 29Q97 24 98 34L100 56C103 67 104 77 104 87C104 112 84 131 60 131C36 131 16 112 16 87Z' },
    ];
    const CORE = 'M45 102C45 95 50 90 54 85L58 80Q60 77.5 62 80L66 85C70 90 75 95 75 102C75 111 68.500 117 60 117C51.500 117 45 111 45 102Z';
    const GLOSS = 'M36 78C35 68 40 60 48 53Q54 47 59 52Q64 58 56 63C48 68 45 73 44 80Q42 88 38 86Q36 84 36 78Z';
    // Molten gold runs around the last flame, in light and dark bands that keep flowing upwards.
    const FLOW = ['#FFF3B8', '#F7B928', '#B46A00', '#F2A90F', '#FFD95A', '#FFF3B8'];
    const parse = d => d.match(/[A-Z][^A-Z]*/g).map(part => [part[0], (part.slice(1).match(/-?[\d.]+/g) || []).map(Number)]);
    const write = (shape, move) => shape.map(([command, n]) => { let o = command; for (let i = 0; i < n.length; i += 2) { const [x, y] = move(n[i], n[i + 1]); o += `${x.toFixed(2)} ${y.toFixed(2)} `; } return o; }).join('');
    LEVELS.forEach(level => { level.shape = parse(level.path); });
    const core = parse(CORE), gloss = parse(GLOSS), flames = new Set(), still = matchMedia('(prefers-reduced-motion: reduce)');
    const levelFor = day => LEVELS.filter(level => day >= level.from).pop() || LEVELS[0];
    let count = 0;

    function build(flame, level) {
        flame.level = level; flame.cut = false; const id = flame.id, box = flame.box, line = level.legend ? `url(#m${id})` : level.line;
        box.innerHTML = `<svg viewBox="${level.legend ? '-18 -36 156 182' : '-8 -16 136 162'}" aria-hidden="true"><defs><linearGradient id="g${id}" gradientUnits="userSpaceOnUse" x1="42" y1="38" x2="76" y2="122"><stop offset=".05" stop-color="${level.top}"/><stop offset=".72" stop-color="${level.low}"/></linearGradient>`
            + `<radialGradient id="h${id}"><stop offset=".25" stop-color="${level.low}" stop-opacity="${level.glow}"/><stop offset="1" stop-color="${level.low}" stop-opacity="0"/></radialGradient><radialGradient id="w${id}"><stop offset=".45" stop-color="#fff" stop-opacity=".75"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>`
            + (level.legend ? `<linearGradient id="r${id}" gradientUnits="userSpaceOnUse" x1="50" y1="0" x2="70" y2="150" spreadMethod="repeat">${FLOW.map((c, i) => `<stop offset="${i / 5}" stop-color="${c}"/>`).join('')}</linearGradient><linearGradient id="m${id}" gradientUnits="userSpaceOnUse" x1="66" y1="2" x2="54" y2="134"><stop offset="0" stop-color="#FFB42A"/><stop offset=".24" stop-color="#EE8A12"/><stop offset=".50" stop-color="#A84E0A"/><stop offset=".76" stop-color="#4A230A"/><stop offset=".92" stop-color="#2C170A"/><stop offset="1" stop-color="#5A2C0A"/></linearGradient><linearGradient id="a${id}" gradientUnits="userSpaceOnUse" x1="60" y1="-34" x2="60" y2="128"><stop offset="0" stop-color="#FFD84A"/><stop offset=".45" stop-color="#FFA11A"/><stop offset="1" stop-color="#F26A0A"/></linearGradient>` : '')
            + `<clipPath id="c${id}"><path class="in"/></clipPath></defs>`
            + (level.glow ? `<ellipse class="halo" cx="60" cy="76" rx="76" ry="84" fill="url(#h${id})"/>` : '')
            + `<ellipse class="shade" cx="60" cy="130" rx="${level.from < 15 ? 32 : 38}" ry="10" fill="${level.bowl}" opacity=".26"/><g class="embers">${'<path/>'.repeat(level.embers)}</g>`
            + (level.legend ? `<path class="aura far" fill="url(#a${id})" stroke="url(#a${id})" stroke-width="8" stroke-linejoin="round" opacity=".30"/><path class="aura" fill="url(#a${id})" stroke="url(#a${id})" stroke-width="7" stroke-linejoin="round" opacity=".92"/><path class="ring" fill="url(#r${id})" stroke="url(#r${id})" stroke-width="19" stroke-linejoin="round"/>` : '')
            + (level.ring ? `<path class="ring" fill="${level.ring}" stroke="${level.ring}" stroke-width="21" stroke-linejoin="round"/>` : '')
            + `<path class="out" fill="${line}" stroke="${line}" stroke-width="9" stroke-linejoin="round"/>${level.legend ? '<path class="in" fill="none" stroke="#9A4A08" stroke-width="17" stroke-linejoin="round" opacity=".50"/><path class="in" fill="none" stroke="#E07F10" stroke-width="11" stroke-linejoin="round" opacity=".75"/>' : ''}<path class="in" fill="url(#g${id})" stroke="url(#g${id})" stroke-width="5" stroke-linejoin="round"/>`
            + `<g clip-path="url(#c${id})"><ellipse cx="60" cy="128" rx="44" ry="19" fill="${level.bowl}" opacity=".42"/></g>${level.legend ? '<path class="lick" fill="#FFF3A0" stroke="#FFF3A0" stroke-width="4" stroke-linejoin="round" opacity=".62"/>' : ''}<path class="gloss" fill="#fff" opacity=".36"/><circle class="shine" cx="60" cy="101" r="27" fill="url(#w${id})"/><path class="core" fill="${level.ice ? '#FFD08A' : '#fff'}"/>` + (level.ice ? `<g clip-path="url(#c${id})" fill="none" stroke="#fff" stroke-linejoin="round" stroke-linecap="round"><path d="M30 76L46 86L40 112M46 86L62 52M86 66L76 90L92 104M76 90L62 52M46 86L60 124L76 90" stroke-width="2.4" opacity=".62"/><path class="gleam" d="M0 0L60 130" stroke-width="13" opacity=".55"/></g><path d="M14 131Q16 121 27 123Q31 114 42 120Q51 113 61 120Q71 113 79 120Q90 115 94 123Q105 121 107 131Q106 137 60 137Q15 137 14 131Z" fill="#fff" stroke="#BFE3F3" stroke-width="2"/>` : '') + `<g class="stars">${'<path/>'.repeat(level.stars || 0)}</g></svg>`;
        flame.part = name => box.querySelectorAll(`.${name}`); flame.out = box.querySelector('.out'); flame.ring = box.querySelector('.ring'); flame.stars = [...box.querySelectorAll('.stars path')]; flame.ins = box.querySelectorAll('.in'); flame.glossy = box.querySelector('.gloss'); flame.heart = box.querySelector('.core'); flame.halo = box.querySelector('.halo'); flame.shade = box.querySelector('.shade'); flame.shine = box.querySelector('.shine'); flame.embers = [...box.querySelectorAll('.embers path')]; flame.gold = box.querySelector(`#r${id}`); flame.lick = box.querySelector('.lick'); flame.auras = box.querySelectorAll('.aura'); flame.gleam = box.querySelector('.gleam');
        draw(flame, 900);
    }

    function draw(flame, now) {
        const level = flame.level, young = level.from < 15, t = now / 1000 * (young ? 1.35 : level.legend ? 1.25 : 1) + flame.seed, strong = young || level.legend ? 1.35 : 1;
        if (level.ice) {
            const slide = (t * .2 % 1) * 420 - 110, breathe = .5 + .5 * Math.sin(t * 1.5);
            if (!flame.cut) { flame.cut = true; flame.out.setAttribute('d', level.path); const d = write(level.shape, (x, y) => [60 + (x - 60) * .75, 96.5 + (y - 95) * .75]); flame.ins.forEach(path => path.setAttribute('d', d)); flame.heart.setAttribute('d', write(core, (x, y) => [60 + (x - 60) * .5, 112 + (y - 116) * .5])); flame.glossy.setAttribute('d', write(gloss, (x, y) => [60 + (x - 60) * .8, 92 + (y - 92) * .68])); }
            flame.gleam.setAttribute('transform', `translate(${slide.toFixed(1)} 0)`); flame.heart.setAttribute('opacity', (.55 + breathe * .45).toFixed(2)); flame.shine.setAttribute('r', (15 + breathe * 5).toFixed(1)); flame.shine.setAttribute('cy', 105);
            return;
        }
        // squash and stretch from the foot, while the points lag behind and curl
        const beat = Math.sin(t * 4.2) * .026 * strong, hop = (lag, pull) => (x, y) => {
            const up = Math.max(0, 128 - y) / 120, sway = (Math.sin(t * 2.1 - lag) * 5.2 + Math.sin(t * 4.2 - lag - up * 2.4) * 3.4) * up * up * pull * strong;
            return [60 + (x - 60) * (1 + beat * .9) + sway, 128 - (128 - y) * (1 - beat) + Math.sin(t * 4.2 - lag - x * .05) * 1.5 * up * strong];
        };
        const outline = write(level.shape, hop(0, 1));
        flame.out.setAttribute('d', outline);
        flame.ring?.setAttribute('d', outline);
        const inner = hop(.35, .92), size = young ? .75 : level.legend ? .80 : .775, d = write(level.shape, (x, y) => inner(60 + (x - 60) * size, 95 + (y - 95) * size + 1.5));
        flame.ins.forEach(path => path.setAttribute('d', d));
        const k = young ? .78 : 1, rise = Math.sin(t * 4.2 - 1.1) * 1.6, swell = 1 + Math.sin(t * 4.2 - .6) * .045, soft = hop(.8, .5);
        flame.heart.setAttribute('d', write(core, (x, y) => soft(60 + (x - 60) * k * swell, 116 + (y - 116) * k / swell - rise * .5 - 1)));
        flame.shine.setAttribute('r', (27 * k * swell).toFixed(2));
        flame.glossy.setAttribute('d', write(gloss, (x, y) => inner(60 + (x - 60) * (k < 1 ? .80 : 1), 92 + (y - 92) * (k < 1 ? .68 : 1))));
        flame.shade.setAttribute('transform', `translate(60 130) scale(${(1 + beat * 1.6).toFixed(3)} 1) translate(-60 -130)`);
        flame.halo?.setAttribute('opacity', (.86 + Math.sin(t * 4.2) * .14).toFixed(3));
        flame.gold?.setAttribute('gradientTransform', `translate(${(-t * 7.2 % 20).toFixed(1)} ${(-t * 54 % 150).toFixed(1)})`);
        // a second, paler flame licks about inside the last one
        if (flame.lick) { const inside = hop(1.1, 1.7); flame.lick.setAttribute('d', write(level.shape, (x, y) => inside(60 + (x - 60) * .52, 112 + (y - 112) * (.60 + Math.sin(t * 5.1) * .03)))); }
        // the burning air around the last flame: two bigger shadows of it that lash about behind
        flame.auras.forEach((aura, i) => {
            const big = i ? 1.25 : 1.42, wild = hop(i ? .8 : 1.5, i ? 1.7 : 2.1);
            aura.setAttribute('d', write(level.shape, (x, y) => wild(60 + (x - 60) * (big - .05), 104 + (y - 104) * (big + Math.sin(t * 6.1 + x * .10 + i * 2) * .075))));
        });
        twinkle(flame, t);
        flame.embers.forEach((ember, i) => {
            const pace = .42 + i % 3 * .07, turn = t * pace + i * .37, life = turn % 1, side = (i + Math.floor(turn)) % 2 ? 1 : -1, x = 60 + side * ((level.legend ? 62 : 52) + Math.sin(Math.floor(turn) * 12.9) * 5) + Math.sin(life * 6 + i) * 2.5, y = 50 - life * 50, r = (4.4 + i % 2 * 1.5) * Math.sin(Math.PI * Math.min(1, life * 1.04));
            ember.setAttribute('d', r > .3 ? `M${x} ${y - r * 1.55}Q${x + r * 1.1} ${y - r * .2} ${x + r} ${y + r * .2}A${r} ${r} 0 1 1 ${x - r} ${y + r * .2}Q${x - r * 1.1} ${y - r * .2} ${x} ${y - r * 1.55}Z` : 'M0 0');
            ember.setAttribute('fill', level.legend ? '#FF7A1C' : i % 2 ? level.line : level.low);
        });
    }
    const FAR = [[-9, 40, 8], [131, 52, 9], [4, -12, 6], [116, -14, 7.5], [135, 100, 5.5]];
    const PLACES = [[-1, 30, 7.5], [121, 46, 9], [6, 2, 6], [110, 2, 7], [126, 96, 5.5]];
    function twinkle(flame, t) {
        flame.stars.forEach((star, i) => {
            const [x, y, big] = (flame.level.legend ? FAR : PLACES)[i], r = big * Math.max(0, Math.sin(t * 1.7 + i * 2.3)) ** .7, n = r * .26;
            star.setAttribute('d', r > .4 ? `M${x} ${y - r}Q${x + n * .5} ${y - n * .5} ${x + r} ${y}Q${x + n * .5} ${y + n * .5} ${x} ${y + r}Q${x - n * .5} ${y + n * .5} ${x - r} ${y}Q${x - n * .5} ${y - n * .5} ${x} ${y - r}Z` : 'M0 0');
            star.setAttribute('fill', ['#F2A90F', '#FFC93A', '#F7B928', '#F2A90F', '#FFC93A'][i]);
        });
    }
    function ignite(flame, level) {
        if (still.matches) return build(flame, level);
        const svg = flame.box.firstElementChild;
        flame.box.style.position = 'relative';
        svg.animate({ transform: ['translate(0)', 'translate(-3%) rotate(-3deg)', 'translate(3%) rotate(3deg)', 'translate(-4%) rotate(-4deg)', 'translate(4%) rotate(4deg)', 'translate(0) scale(1.06)'] }, { duration: 620 }).finished.then(() => {
            build(flame, level);
            flame.box.firstElementChild.animate({ transform: ['scale(.55)', 'scale(1.28)', 'scale(.94)', 'scale(1.04)', 'scale(1)'] }, { duration: 760, easing: 'ease-out' });
            const wide = flame.box.clientWidth, flash = document.createElement('span');
            flash.style.cssText = `position:absolute;left:50%;top:60%;width:${wide * 1.5}px;height:${wide * 1.5}px;margin:${-wide * .75}px;border-radius:50%;background:radial-gradient(closest-side,#fff,#ffe9a8aa 45%,#ffc93f00);pointer-events:none`;
            flame.box.append(flash);
            flash.animate({ transform: ['scale(.2)', 'scale(1)'], opacity: [1, 0] }, { duration: 480, easing: 'ease-out' }).finished.then(() => flash.remove());
            for (let i = 0; i < 11; i += 1) {
                const shard = document.createElement('span'), turn = -Math.PI * (.04 + i / 10 * .92), far = wide * (.55 + (i * 7 % 5) * .09), size = wide * (.085 + (i * 3 % 4) * .022);
                shard.style.cssText = `position:absolute;left:50%;top:62%;width:${size}px;height:${size * 1.3}px;background:linear-gradient(135deg,#fff,#a9dcf3);clip-path:polygon(50% 0,100% 62%,38% 100%,0 34%);pointer-events:none`;
                flame.box.append(shard);
                const x = Math.cos(turn) * far, y = Math.sin(turn) * far;
                shard.animate([{ transform: 'translate(-50%,-50%) scale(1)', opacity: 1, easing: 'cubic-bezier(.1,.7,.4,1)' }, { transform: `translate(calc(-50% + ${x}px),calc(-50% + ${y}px)) rotate(${i * 50 - 200}deg)`, opacity: 1, offset: .45, easing: 'cubic-bezier(.5,0,1,.7)' }, { transform: `translate(calc(-50% + ${x * 1.25}px),calc(-50% + ${y + wide * .9}px)) rotate(${i * 110 - 400}deg) scale(.5)`, opacity: 0 }], { duration: 950 + i % 3 * 90, fill: 'forwards' }).finished.then(() => shard.remove());
            }
        });
    }
    let running = false;
    const loop = now => { running = false; flames.forEach(flame => { if (flame.seen) draw(flame, now); }); start(); };
    const start = () => { if (running || still.matches || document.hidden || ![...flames].some(flame => flame.seen)) return; running = true; requestAnimationFrame(loop); };
    const eye = new IntersectionObserver(list => { list.forEach(entry => flames.forEach(flame => { if (flame.box !== entry.target) return; flame.seen = entry.isIntersecting; if (!flame.seen && !flame.box.isConnected) { flames.delete(flame); eye.unobserve(flame.box); } })); start(); });
    document.addEventListener('visibilitychange', start);
    window.StreakFlame = { light(box, day) { const flame = { box, id: count += 1, seed: count * 1.7, seen: false }; flames.add(flame); build(flame, levelFor(day)); eye.observe(box); return { set(next) { const level = levelFor(next); if (level === flame.level) return; if (flame.level.ice && level.from === 2) ignite(flame, level); else build(flame, level); } }; } };
})();
