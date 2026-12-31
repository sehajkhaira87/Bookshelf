(() => {
    'use strict';
    const hall = document.querySelector('.hall');
    if (!hall) return;

    // For each metal: the lit half of a leaf, the shaded half, the number, the veins, and the two glow colours.
    const METALS = {
        1: [['#F5D77E', '#D8A537', '#FFE9A3', '#C98F1F', '#EBC25C'], ['#AE7615', '#875407', '#C98F28', '#774805', '#A66D10'],
            ['#8A5C14', '#C8962F', '#8F6016', '#D3A444', '#7E520F'], '#FFEDB5', ['#FFFAE0', '#FFD658']],
        2: [['#F4F5F7', '#C3C6CB', '#FFFFFF', '#B2B5BB', '#DDDFE3'], ['#8D9097', '#6D7077', '#A3A6AD', '#666970', '#888B92'],
            ['#62656C', '#9A9DA4', '#5F6269', '#A0A3AA', '#5A5D64'], '#FFFFFF', ['#FFFFFF', '#DCE4F0']],
        3: [['#F2C7A6', '#CF8E63', '#FBDCC2', '#BC774B', '#DFA57D'], ['#99572F', '#7A3F1D', '#AF6A40', '#6C3617', '#8E4E28'],
            ['#7F4320', '#BC7648', '#82451F', '#C27E51', '#733B1A'], '#FFE0C8', ['#FFEBDB', '#F2A878']],
    };
    const RADIUS = 38, PAIRS = 7, STEP = 19.4, PER_SIDE = PAIRS * 2 + 1;
    const VEINS = [[6.5, -0.6, 9.6, -4.5], [10, -1.2, 13.3, -4.5], [13.6, -1.5, 16.8, -4], [17.2, -1.6, 20, -2.9],
        [6.5, -0.6, 9.8, 3], [10, -1.2, 13.4, 3.1], [13.6, -1.5, 16.9, 2.4], [17.2, -1.6, 20, 1]];
    const radians = degrees => degrees * Math.PI / 180;
    const onRing = degrees => [50 + RADIUS * Math.cos(radians(degrees)), 50 + RADIUS * Math.sin(radians(degrees))];
    // Small differences between leaves that stay the same on every visit.
    const vary = (leaf, side) => {
        const value = Math.sin(leaf * 127.1 + side * 311.7 + 9.3) * 43758.5;
        return (value - Math.floor(value)) * 2 - 1;
    };

    function leafMarkup({ degrees, lean, size, index, curl, side, lit, shade, vein, glow }) {
        const id = Math.round(index * 2), flip = side ? -1 : 1, mirror = x => (side ? 100 - x : x);
        const [x, y] = onRing(degrees);
        const angle = degrees + 90 + lean + vary(id, side) * 7, turn = radians(angle);
        const scale = size * (1 + vary(id + 40, side) * 0.09), bend = vary(id + 80, side) * 0.8;
        const p = (along, across) => {
            const v = (across + bend * 2 * (along / 25) ** 2) * curl;
            const px = x + scale * (along * Math.cos(turn) - v * Math.sin(turn));
            const py = y + scale * (along * Math.sin(turn) + v * Math.cos(turn));
            return `${mirror(px).toFixed(2)} ${py.toFixed(2)}`;
        };
        // Light falls from the upper left, so the half of each leaf facing it is the bright one.
        const facesLight = flip * curl * Math.sin(turn) * -0.5 + curl * Math.cos(turn) * 0.86 > 0;
        const top = `M${p(3, 0)}C${p(5, -3.6)} ${p(9.5, -6.3)} ${p(14.5, -5.3)}C${p(18.5, -4.5)} ${p(21, -2.4)} ${p(25.5, -1.3)}`;
        const bottom = `C${p(21.8, 1)} ${p(18, 3.9)} ${p(13.5, 4.3)}C${p(9, 4.6)} ${p(5, 2.9)} ${p(3, 0)}Z`;
        const halves = (light, dark) => `<path d="${top}C${p(19, -1.9)} ${p(11, -1.5)} ${p(3, 0)}Z" fill="${facesLight ? light : dark}"/>`
            + `<path d="M${p(3, 0)}C${p(11, -1.5)} ${p(19, -1.9)} ${p(25.5, -1.3)}${bottom}" fill="${facesLight ? dark : light}"/>`;
        const spine = (from, width, colour) => `<path d="M${p(from, 0)}C${p(11, -1.5)} ${p(18, -1.8)} ${p(24, -1.4)}" fill="none" stroke="${colour}" stroke-width="${width}" stroke-linecap="round"/>`;
        const veins = VEINS.map(([a, b, c, d]) => `M${p(a, b)}Q${p((a + c) / 2 + 0.7, (b + d) / 2 + (d < 0 ? 0.3 : -0.3))} ${p(c, d)}`).join('');
        const outline = `${top}${bottom}`, [bright, warm] = glow || [];
        // The lit copy travels with its leaf; soft outlines stand in for a blur, which would be slow on phones.
        const lights = glow ? `<g class="hall-lit"><path d="${outline}" fill="none" stroke="${warm}" stroke-width="7" stroke-linejoin="round" opacity=".16"/>`
            + `<path d="${outline}" fill="none" stroke="${warm}" stroke-width="3.6" stroke-linejoin="round" opacity=".3"/>${halves(bright, warm)}${spine(3, 0.5, '#fff')}</g>` : '';
        const drawing = `<path d="${outline}" transform="translate(.5 1)" fill="#2E1B08" opacity=".2"/>`
            + `<path d="M${p(0, 0)}L${p(4, -0.2)}" stroke="${shade}" stroke-width="1.2" stroke-linecap="round"/>${halves(lit, shade)}`
            + `<path d="${veins}" fill="none" stroke="${vein}" stroke-width=".32" stroke-linecap="round" opacity=".6"/>${spine(2, 0.62, vein)}${lights}`;
        const style = `--i:${index.toFixed(2)};--r:${(side ? 180 - angle : angle).toFixed(1)}deg;--in:${flip * curl};`
            + `--s:${(flip * (6.5 + vary(id + 20, side) * 1.8)).toFixed(2)};--t:${(5.4 + vary(id + 60, side) * 0.8).toFixed(2)}s;`
            + `transform-origin:${mirror(x).toFixed(2)}px ${y.toFixed(2)}px`;
        return `<g class="hall-leaf" style="${style}"><g class="hall-sway" style="transform-origin:inherit">${drawing}</g></g>`;
    }

    function branches(colours) {
        const last = 103 + PAIRS * STEP - 2, [startX, startY] = onRing(90), [endX, endY] = onRing(last);
        return [0, 1].map(side => {
            const leaf = (degrees, lean, size, index, curl) => leafMarkup({ degrees, lean, size, index, curl, side, ...colours });
            const mirror = x => (side ? 100 - x : x);
            let markup = `<path class="hall-stem" pathLength="1" d="M${mirror(startX)} ${startY}A${RADIUS} ${RADIUS} 0 0 ${side ? 0 : 1} ${mirror(endX)} ${endY}" fill="none" stroke="${colours.shade}" stroke-width="1.5" stroke-linecap="round"/>`;
            for (let i = 0; i < PAIRS; i += 1) {
                const degrees = 103 + i * STEP, size = 1 - i * 0.052;
                markup += leaf(degrees, -27, size, i, -1) + leaf(degrees + STEP / 2, 23, size * 0.87, i + 0.5, 1);
            }
            return markup + leaf(last, 2, 0.66, PAIRS, -1);
        }).join('');
    }

    function wreath(place, won) {
        const [lit, shade, number, vein, glow] = METALS[place];
        const gradient = (name, colours) => `<linearGradient id="hall-${place}-${name}" gradientUnits="userSpaceOnUse" x1="8" y1="0" x2="92" y2="100">${colours.map((colour, i) => `<stop offset="${i / 4}" stop-color="${colour}"/>`).join('')}</linearGradient>`;
        const fill = name => `url(#hall-${place}-${name})`;
        return (won ? '<span class="hall-halo"></span>' : '')
            + `<svg viewBox="0 0 100 100"><defs>${gradient('lit', lit)}${gradient('shade', shade)}${gradient('number', number)}</defs>`
            + `${branches({ lit: fill('lit'), shade: fill('shade'), vein, glow: won && glow })}<text class="hall-digit" x="50" y="64" fill="${fill('number')}">${place}</text></svg>`;
    }

    const still = window.matchMedia('(prefers-reduced-motion: reduce)');
    let timers = [], begun = false;

    // Now and then a random pair of leaves warms up and fades, never the same spot twice in a row.
    // Silver and bronze do this less often and less brightly than gold.
    function glow(first) {
        timers.forEach(clearTimeout);
        timers = [];
        if (still.matches) return;
        hall.querySelectorAll('.hall-place:not(.is-open)').forEach((layer, slot) => {
            const gold = layer.classList.contains('place-1'), all = [...layer.querySelectorAll('.hall-lit')], spots = [], recent = [];
            for (let side = 0; side < 2; side += 1) {
                for (let i = 0; i < PER_SIDE; i += 2) spots.push(all.slice(side * PER_SIDE + i, side * PER_SIDE + Math.min(i + 2, PER_SIDE)));
            }
            const next = () => {
                let pick, tries = 0;
                do pick = Math.floor(Math.random() * spots.length);
                while (recent.some(old => Math.abs(old - pick) < 2) && (tries += 1) < 20);
                recent.push(pick);
                if (recent.length > 4) recent.shift();
                const peak = (gold ? 0.8 : 0.62) + Math.random() * 0.2, duration = 3800 + Math.random() * 1600;
                spots[pick].forEach(leaf => leaf.animate([{ opacity: 0, visibility: 'visible', easing: 'ease-in-out' },
                    { opacity: peak, visibility: 'visible', offset: 0.42, easing: 'ease-in-out' }, { opacity: 0, visibility: 'visible' }], { duration }));
                timers[slot] = setTimeout(next, gold ? 950 + Math.random() * 900 : 1900 + Math.random() * 1500);
            };
            timers[slot] = setTimeout(next, (first ? 3200 : 300) + (gold ? 0 : 500 + Math.random() * 1200));
        });
    }

    // Long first names shrink a little so they stay on one line.
    function fitNames() {
        hall.querySelectorAll('.hall-name').forEach(name => {
            name.style.cssText = 'white-space:nowrap';
            let size = parseFloat(getComputedStyle(name).fontSize);
            const text = document.createRange();
            text.selectNodeContents(name);
            while (text.getBoundingClientRect().width > name.clientWidth - 1 && size > 11) name.style.fontSize = `${size -= 0.5}px`;
            name.style.whiteSpace = '';
        });
    }

    // The fade at the bottom of a long list goes away at the last student.
    function markMore() {
        const list = hall.querySelector('.hall-others');
        if (!list) return;
        const room = list.scrollHeight - list.clientHeight;
        list.classList.toggle('has-more', room - list.scrollTop > 4);
        if (room > 4) list.tabIndex = 0;
        else list.removeAttribute('tabindex');
    }

    function draw() {
        hall.querySelectorAll('.hall-wreath').forEach(holder => {
            holder.innerHTML = wreath(holder.dataset.place, !holder.closest('.is-open'));
        });
        hall.classList.add('is-drawn');
        hall.querySelector('.hall-others')?.addEventListener('scroll', markMore, { passive: true });
        fitNames();
        markMore();
    }

    const panel = hall.parentElement, profile = document.createElement('div');
    profile.className = 'hall-profile is-closed';
    profile.setAttribute('role', 'dialog');
    profile.tabIndex = -1;
    panel.append(profile);
    let opener = null;

    function closeProfile(returnFocus) {
        if (!opener) return;
        const student = opener, list = hall.querySelector('.hall-others');
        opener = null;
        student.setAttribute('aria-expanded', 'false');
        profile.classList.add('is-closed');
        panel.classList.remove('is-viewing');
        if (list) list.inert = false;
        hall.style.minHeight = '';
        if (returnFocus) student.focus({ preventScroll: true });
    }

    function openProfile(student) {
        closeProfile();
        const make = (tag, text) => {
            const element = document.createElement(tag);
            element.textContent = text;
            return element;
        };
        const { name, status, branch, year, crn } = student.dataset, details = make('dl', '');
        [['Branch', branch], ['Year', year], ['CRN', crn]].forEach(([label, value]) => {
            if (!value) return;
            const item = make('div', '');
            item.append(make('dt', label), make('dd', value));
            details.append(item);
        });
        const close = make('button', '');
        close.type = 'button';
        close.className = 'hall-close';
        close.setAttribute('aria-label', 'Close profile');
        close.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19"/></svg>';
        profile.replaceChildren(make('h3', name), make('p', status), details, close);
        profile.setAttribute('aria-label', name);

        // Sit in the middle of the part of the list that is on screen, below the wreaths.
        const list = hall.querySelector('.hall-others'), height = profile.offsetHeight;
        const start = (list || hall.lastElementChild).getBoundingClientRect()[list ? 'top' : 'bottom'];
        hall.style.minHeight = `${start - hall.getBoundingClientRect().top + height}px`;
        const end = list ? Math.max(list.getBoundingClientRect().bottom, start + height) : start + height;
        const middle = (Math.max(start, 0) + Math.min(end, window.innerHeight)) / 2;
        const top = Math.min(Math.max(middle - height / 2, start), end - height);
        profile.style.top = `${top - panel.getBoundingClientRect().top - panel.clientTop}px`;

        opener = student;
        student.setAttribute('aria-expanded', 'true');
        panel.classList.add('is-viewing');
        profile.classList.remove('is-closed');
        if (list) list.inert = true;
        profile.focus({ preventScroll: true });
    }

    let onScreen = false;
    function update() {
        const live = onScreen && !document.hidden;
        if (live === hall.classList.contains('is-live')) return;
        hall.classList.toggle('is-live', live);
        if (live) {
            glow(!begun);
            begun = true;
        } else timers.forEach(clearTimeout);
    }

    draw();
    document.fonts?.ready.then(fitNames);
    window.addEventListener('resize', () => {
        fitNames();
        markMore();
    });
    document.addEventListener('visibilitychange', update);
    new IntersectionObserver(entries => {
        onScreen = entries[entries.length - 1].isIntersecting;
        update();
    }, { threshold: 0.25 }).observe(hall);
    document.addEventListener('bookshelf:rankings', () => {
        closeProfile();
        draw();
        if (hall.classList.contains('is-live')) glow(true);
    });

    document.addEventListener('click', event => {
        const student = event.target.closest('.hall button[data-name]');
        if (student && student !== opener) openProfile(student);
        else closeProfile(Boolean(student) || profile.contains(event.target));
    });
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape') closeProfile(true);
    });
    window.addEventListener('resize', () => closeProfile());
})();
