(() => {
    const toggle = document.querySelector('.login-password-toggle');
    if (!toggle) return;
    const password = toggle.form.elements.password;
    const iris = toggle.querySelector('.login-eye-iris');
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const hasMouse = window.matchMedia('(hover: hover) and (pointer: fine)');
    const eye = { x: 0, y: 0 };
    let open = false;
    let openedAt = 0;
    let lastFrame = 0;
    let frame;
    let revealTimer;
    let pointer;

    function setType(type) {
        const { selectionStart, selectionEnd } = password;
        password.type = type;
        // Some browsers move the cursor when the type changes.
        if (document.activeElement === password) password.setSelectionRange(selectionStart, selectionEnd);
    }

    const ease = t => (1 - Math.cos(Math.PI * Math.min(Math.max(t, 0), 1))) / 2;

    // Where the eye wants to look, from -1 to 1 each way.
    function gaze(elapsed) {
        if (elapsed < 420) return [ease((elapsed - 140) / 280), 0];
        if (elapsed < 1250) {
            // Roll up and over from right to left.
            const angle = Math.PI * ease((elapsed - 420) / 480);
            return [Math.cos(angle), -Math.sin(angle)];
        }
        if (!hasMouse.matches || !pointer) return [0, 0];
        const box = toggle.getBoundingClientRect();
        const dx = pointer.clientX - box.left - box.width / 2;
        const dy = pointer.clientY - box.top - box.height / 2;
        const reach = Math.max(Math.hypot(dx, dy), 90);
        return [dx / reach, dy / reach];
    }

    function move(now) {
        const elapsed = now - openedAt;
        const [x, y] = gaze(elapsed);
        const rolling = elapsed < 1250;
        // Close part of the gap each frame, at the same speed on any screen.
        const step = 1 - Math.exp(-Math.min(now - lastFrame, 50) / (rolling ? 35 : 95));
        lastFrame = now;
        eye.x += (x - eye.x) * step;
        eye.y += (y - eye.y) * step;
        iris.style.transform = `translate(${eye.x * 3.6}px, ${eye.y * 1.3}px)`;
        const settled = Math.hypot(x - eye.x, y - eye.y) < 0.002;
        frame = open && (rolling || !settled) ? requestAnimationFrame(move) : undefined;
    }

    function startMoving() {
        if (frame) return;
        lastFrame = performance.now();
        frame = requestAnimationFrame(move);
    }

    function closeEye() {
        clearTimeout(revealTimer);
        cancelAnimationFrame(frame);
        frame = undefined;
        open = false;
        toggle.setAttribute('aria-pressed', 'false');
        if (password.type !== 'password') setType('password');
    }

    function openEye() {
        open = true;
        toggle.setAttribute('aria-pressed', 'true');
        eye.x = eye.y = 0;
        iris.style.transform = '';
        if (reducedMotion.matches) {
            setType('text');
            return;
        }
        openedAt = performance.now();
        startMoving();
        // The password appears as the eye reaches it.
        revealTimer = setTimeout(() => setType('text'), 860);
    }

    toggle.hidden = false;
    // Keep the keyboard open and the cursor in place on phones.
    toggle.addEventListener('pointerdown', event => event.preventDefault());
    toggle.addEventListener('mousedown', event => event.preventDefault());
    toggle.addEventListener('click', () => open ? closeEye() : openEye());
    document.addEventListener('pointermove', event => {
        if (event.pointerType !== 'mouse') return;
        pointer = event;
        if (open && !reducedMotion.matches) startMoving();
    }, { passive: true });
    // Hide it again before sending, so browsers still offer to save it.
    toggle.form.addEventListener('submit', closeEye);
})();

(() => {
    const form = document.querySelector('.login-custom-form');
    const feedback = document.getElementById('login-feedback');
    if (!form || !feedback || !window.fetch) return;

    const submit = form.querySelector('button[type="submit"]');
    const password = form.elements.password;

    function showError(message) {
        const alert = document.createElement('div');
        alert.className = 'login-alert login-alert--error';
        alert.textContent = message;
        feedback.replaceChildren(alert);
        password.value = '';
        password.focus();
    }

    form.addEventListener('submit', async event => {
        event.preventDefault();
        if (submit.disabled) return;
        submit.disabled = true;
        form.setAttribute('aria-busy', 'true');
        feedback.replaceChildren();

        try {
            const response = await fetch(form.action, {
                method: 'POST',
                headers: { Accept: 'application/json' },
                body: new URLSearchParams(new FormData(form)),
            });
            const isJson = response.headers.get('Content-Type')?.includes('application/json');
            const result = isJson ? await response.json() : null;
            if (response.ok && result?.redirect_url) {
                window.location.replace(result.redirect_url);
                return;
            }
            showError(result?.error || 'Sign-in could not be completed. Refresh this page and try again.');
        } catch {
            showError('Could not reach Bookshelf. Please try again.');
        } finally {
            submit.disabled = false;
            form.removeAttribute('aria-busy');
        }
    });
})();

document.addEventListener('DOMContentLoaded', () => {
    const googleBtn = document.getElementById('googleSignIn');
    
    if (googleBtn) {
        googleBtn.addEventListener('click', (e) => {
            e.preventDefault();
            
            const btn = e.currentTarget;
            const label = btn.querySelector('.login-google-label');
            const icon = btn.querySelector('.login-google-icon');
            const arrow = btn.querySelector('.login-google-arrow');
            const targetUrl = btn.getAttribute('href');

            
            btn.style.display = "flex";
            btn.style.pointerEvents = "none";
            
            btn.classList.add('bookshelf-loading-pulse');
            
            if (arrow) arrow.style.display = "none";
            if (label) label.innerText = "Authenticating...";

            setTimeout(() => {
                if (label) label.innerText = "Redirecting to Google...";
                if (icon) {
                    icon.innerHTML = `<span class="login-spinner"></span>`;
                }

                setTimeout(() => {
                    window.location.href = targetUrl;
                }, 800);
            }, 1200);
        });
    }
});


(function() {
    const visual = document.getElementById('loginVisual');
    if (!visual) return;

    const sign = document.createElement('span');
    sign.className = 'login-library-sign';
    sign.textContent = 'GNE LIBRARY';
    sign.setAttribute('aria-hidden', 'true');
    visual.appendChild(sign);

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const radius = 170;
    let gate = { x: 0, y: 0 };
    const target = { x: 0, y: 0, active: false };
    const current = { x: 0, y: 0, reveal: 0 };
    let frame = 0;
    let lastTime = 0;
    let touching = false;

    function measure() {
        // These coordinates use the original 1024 × 559 corridor image.
        const width = visual.clientWidth;
        const height = visual.clientHeight;
        const scale = Math.max(width / 1024, height / 559);
        gate = {
            x: 512 * scale + (width - 1024 * scale) / 2,
            y: 233.5 * scale + (height - 559 * scale) / 2,
        };
        sign.style.left = `${gate.x}px`;
        sign.style.top = `${gate.y}px`;
        sign.style.fontSize = `${11 * scale}px`;
        sign.style.letterSpacing = `${.15 * scale}px`;
        sign.style.transform = 'translate(-50%, -50%)';
        const availableWidth = 70 * scale;
        if (sign.offsetWidth > availableWidth) {
            sign.style.transform = `translate(-50%, -50%) scaleX(${availableWidth / sign.offsetWidth})`;
        }
        if (!target.active) {
            current.x = target.x = gate.x;
            current.y = target.y = gate.y;
        }
        paint();
        if (target.active) wake();
    }

    function paint() {
        visual.style.setProperty('--x', `${current.x}px`);
        visual.style.setProperty('--y', `${current.y}px`);
        visual.style.setProperty('--library-reveal', current.reveal.toFixed(4));
    }

    function animate(time) {
        frame = 0;
        const dt = Math.min(32, Math.max(1, lastTime ? time - lastTime : 16.7));
        lastTime = time;
        const follow = reducedMotion.matches ? 1 : 1 - Math.exp(-dt / 42);
        const fade = reducedMotion.matches ? 1 : 1 - Math.exp(-dt / (650 / 4.2));
        current.x += (target.x - current.x) * follow;
        current.y += (target.y - current.y) * follow;

        const distance = Math.hypot(current.x - gate.x, current.y - gate.y);
        const t = Math.max(0, Math.min(1, (distance - radius * .3) / (radius * .55)));
        const visibility = target.active ? 1 - t * t * (3 - 2 * t) : 0;
        current.reveal += (visibility - current.reveal) * fade;
        if (Math.abs(current.reveal - visibility) < .001) current.reveal = visibility;
        paint();

        const moving = Math.abs(current.x - target.x) + Math.abs(current.y - target.y) > .1;
        if (moving || current.reveal !== visibility) frame = requestAnimationFrame(animate);
        else lastTime = 0;
    }

    function wake() {
        if (!frame) {
            lastTime = 0;
            frame = requestAnimationFrame(animate);
        }
    }

    function point(event) {
        const rect = visual.getBoundingClientRect();
        // Convert pointer coordinates to the image's untransformed local space.
        target.x = (event.clientX - rect.left) * visual.clientWidth / rect.width;
        target.y = (event.clientY - rect.top) * visual.clientHeight / rect.height;
        target.active = true;
        wake();
    }

    function leave() {
        target.active = false;
        wake();
    }

    visual.addEventListener('pointerenter', event => { if (event.pointerType !== 'touch') point(event); });
    visual.addEventListener('pointermove', event => { if (event.pointerType !== 'touch' || touching) point(event); });
    visual.addEventListener('pointerleave', leave);
    visual.addEventListener('pointerdown', event => {
        if (event.pointerType === 'touch') { touching = true; point(event); }
    });
    visual.addEventListener('pointerup', event => {
        if (event.pointerType === 'touch') { touching = false; leave(); }
    });
    visual.addEventListener('pointercancel', () => { touching = false; leave(); });

    const resizeObserver = new ResizeObserver(measure);
    resizeObserver.observe(visual);
    document.fonts?.ready.then(measure);
    measure();
})();
