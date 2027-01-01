function attachPasswordEye(toggle, password) {
    const lifetime = new AbortController();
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
        // Forms that are replaced take their listeners with them.
        if (!toggle.isConnected) return lifetime.abort();
        if (event.pointerType !== 'mouse') return;
        pointer = event;
        if (open && !reducedMotion.matches) startMoving();
    }, { passive: true, signal: lifetime.signal });
    // Hide it again before sending, so browsers still offer to save it.
    toggle.form.addEventListener('submit', closeEye);
    toggle.form.addEventListener('reset', closeEye);
}

// Adds an eye to every password box inside root that does not have one yet.
function addPasswordEyes(root) {
    root.querySelectorAll('.login-password-toggle[hidden]').forEach(toggle => {
        attachPasswordEye(toggle, toggle.parentElement.querySelector('input'));
    });
}

addPasswordEyes(document);
