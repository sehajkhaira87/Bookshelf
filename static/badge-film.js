(() => {
    'use strict';
    const box = document.getElementById('badgeFilm'), avatar = document.getElementById('profileButton');
    if (!box?.showModal || !avatar) return;
    const folder = new URL('images/badges/film/', document.currentScript.src);
    const badge = box.querySelector('.film-badge'), film = box.querySelector('video'), photo = badge.querySelector('img');
    const calm = matchMedia('(prefers-reduced-motion: reduce)');
    // The turn plays once; from this second on the badge only sways, so that part can repeat.
    const SWAY = 3.4;
    const WORDS = {
        25: ['25 contributions', '#8A4B25'],
        50: ['50 contributions', '#465A78'],
        throne: ['Took 1st from someone who held it for 7 days', '#7A5517'],
        100: ['100 contributions', '#7A5517'],
    };
    const file = name => new URL(`${name}?v=1`, folder).href;
    let closing = false;

    // Wait for the loading screen to leave, and for the student to be looking.
    const ready = () => new Promise(resolve => {
        const check = () => {
            if (document.getElementById('loader') || document.hidden) return;
            leaving.disconnect();
            document.removeEventListener('visibilitychange', check);
            resolve();
        };
        const leaving = new MutationObserver(check);
        leaving.observe(document.body, { childList: true });
        document.addEventListener('visibilitychange', check);
        check();
    });

    // The whole film arrives before it starts, so slow internet can delay it but never make it stutter.
    async function load(key) {
        photo.src = file(`${key}.webp`);
        if (calm.matches) return null;
        try {
            const response = await fetch(file(`${key}.mp4`));
            return response.ok ? URL.createObjectURL(await response.blob()) : null;
        } catch {
            return null;
        }
    }

    const still = () => box.classList.add('is-still');

    // Each film carries the badge in its top half and the badge's transparency below; this joins them on the canvas.
    function projector() {
        const canvas = badge.querySelector('canvas'), gl = canvas.getContext('webgl', { antialias: false, depth: false });
        if (!gl) return null;
        const program = gl.createProgram();
        [[gl.VERTEX_SHADER, 'attribute vec2 p;varying vec2 v;void main(){v=vec2(p.x+1.,1.-p.y)*.5;gl_Position=vec4(p,0.,1.);}'],
            [gl.FRAGMENT_SHADER, 'precision mediump float;varying vec2 v;uniform sampler2D f;void main(){float a=texture2D(f,vec2(v.x,v.y*.5+.5)).r;vec3 c=texture2D(f,vec2(v.x,v.y*.5)).rgb;a=smoothstep(.02,.98,a);gl_FragColor=vec4(min(c,vec3(a)),a);}'],
        ].forEach(([type, source]) => {
            const shader = gl.createShader(type);
            gl.shaderSource(shader, source);
            gl.compileShader(shader);
            gl.attachShader(program, shader);
        });
        gl.bindAttribLocation(program, 0, 'p');
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
        gl.useProgram(program);
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
        [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]
            .forEach(([name, value]) => gl.texParameteri(gl.TEXTURE_2D, name, value));
        canvas.addEventListener('webglcontextlost', still);
        let shown = -1;
        return function draw() {
            if (!box.open) return;
            if (film.readyState > 1 && !film.seeking && film.currentTime !== shown) {
                shown = film.currentTime;
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, film);
                gl.drawArrays(gl.TRIANGLES, 0, 3);
            }
            requestAnimationFrame(draw);
        };
    }

    async function start() {
        const response = await fetch(box.dataset.url, { cache: 'no-store' });
        if (!response.ok) return;
        const { badges, given } = await response.json();
        if (!badges.length) return;
        const [key, ...others] = badges, [words, colour] = WORDS[key], name = BookshelfBadges.find(key).name;
        box.querySelector('h2').textContent = name;
        box.querySelector('p').textContent = given.includes(key) ? 'Given to you by Bookshelf' : words;
        box.style.setProperty('--line', colour);
        box.querySelector('.film-also').replaceChildren(...others.map(other => {
            const { name: also, art } = BookshelfBadges.find(other), item = document.createElement('span'), image = document.createElement('img');
            image.src = art;
            image.alt = '';
            item.append(image, also);
            return item;
        }));
        const source = await load(key);
        await ready();
        box.showModal();
        const draw = source && projector();
        if (draw) {
            film.src = source;
            draw();
            film.play().catch(still);
        } else still();
        const seen = new URLSearchParams({ _csrf_token: box.dataset.token });
        badges.forEach(watched => seen.append('badge', watched));
        fetch(box.dataset.seenUrl, { method: 'POST', body: seen, keepalive: true }).catch(() => {});
    }

    // Closing sends the badge to the round profile button, where it now lives.
    async function close() {
        if (closing || !box.open) return;
        closing = true;
        const moves = [];
        if (!calm.matches) {
            const from = badge.getBoundingClientRect(), to = avatar.getBoundingClientRect();
            const timing = { duration: 700, easing: 'cubic-bezier(0.5, 0, 0.15, 1)', fill: 'forwards' };
            const x = to.x + to.width / 2 - from.x - from.width / 2, y = to.y + to.height / 2 - from.y - from.height / 2;
            moves.push(badge.animate({ translate: ['0 0', `${x}px ${y}px`], scale: [1, to.width * 1.5 / from.width], opacity: [1, 1, 0] }, timing));
            moves.push(box.querySelector('.film-blur').animate({ opacity: [1, 0] }, timing));
            box.querySelectorAll('h2, p, .film-also, small').forEach(words => {
                moves.push(words.animate({ opacity: [getComputedStyle(words).opacity, 0] }, { duration: 220, fill: 'forwards' }));
            });
            await Promise.all(moves.map(move => move.finished));
            avatar.animate({ boxShadow: ['0 0 0 0 rgb(217 171 74 / 0.6)', '0 0 0 12px rgb(217 171 74 / 0)'] }, { duration: 700, easing: 'ease-out' });
        }
        film.pause();
        box.close();
        if (film.src) URL.revokeObjectURL(film.src);
        box.remove();
        avatar.focus({ preventScroll: true });
    }

    film.addEventListener('playing', () => box.classList.add('is-playing'));
    film.addEventListener('error', still);
    film.addEventListener('ended', () => {
        film.currentTime = SWAY;
        film.play().catch(still);
    });
    box.addEventListener('click', event => {
        event.stopPropagation();
        close();
    });
    box.addEventListener('cancel', event => {
        event.preventDefault();
        close();
    });
    ['wheel', 'touchmove'].forEach(type => box.addEventListener(type, event => event.preventDefault(), { passive: false }));
    start().catch(() => {});
})();
