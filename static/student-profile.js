(() => {
    'use strict';
    const panel = document.getElementById('studentProfile'), avatar = document.getElementById('profileButton');
    if (!panel || !avatar) return;
    const settingsLink = document.getElementById('openProfile');
    let returnTo = avatar, loading = null, stopGlow = () => {};
    const isOpen = () => !panel.classList.contains('is-closed');

    function message(text, retry) {
        const line = document.createElement('p');
        line.className = 'profile-message';
        line.textContent = text;
        if (retry) {
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = 'Try again';
            button.addEventListener('click', () => load());
            line.append(button);
        }
        panel.replaceChildren(line);
    }

    // The profile is fetched when it is opened, so the dashboard itself stays as quick as before.
    async function load(celebrate) {
        if (loading) return loading;
        if (!panel.childElementCount) message('Loading your profile…');
        loading = (async () => {
            try {
                const response = await fetch(panel.dataset.url, { cache: 'no-store' });
                if (!response.ok) throw new Error(response.status);
                panel.innerHTML = await response.text();
                draw(celebrate);
            } catch (error) {
                message(error.message === '401' ? 'Please sign in again to see your profile.' : 'Your profile could not be loaded.', error.message !== '401');
            } finally {
                loading = null;
            }
        })();
        return loading;
    }

    function draw(celebrate) {
        panel.querySelectorAll('.profile-initial img').forEach(photo => photo.addEventListener('error', () => photo.remove()));
        const wreath = panel.querySelector('.hall-wreath');
        if (wreath) {
            wreath.innerHTML = BookshelfLaurel.wreath(wreath.dataset.place, true);
            panel.classList.add('is-drawn');
            panel.classList.toggle('is-live', isOpen());
        }
        rest();
        if (isOpen()) glow();
        drawBadges(celebrate);
        prepareForms(celebrate);
    }

    function glow() {
        stopGlow = BookshelfLaurel.shimmer(panel.querySelectorAll('.hall-place'), true);
    }

    function rest() {
        stopGlow();
        stopGlow = () => {};
    }

    function drawBadges(celebrate) {
        const box = panel.querySelector('.profile-badges');
        if (!box) return;
        const earned = box.dataset.earned.split(' '), progress = JSON.parse(box.dataset.progress);
        const showAll = focused => {
            const lines = [document.createElement('div'), document.createElement('div')];
            lines.forEach(line => { line.className = 'badge-line'; });
            BookshelfBadges.buttons({ earned, mine: true, pick: showOne })
                .forEach(button => lines[Number(button.classList.contains('is-rare'))].append(button));
            box.replaceChildren(...lines);
            if (focused !== undefined) box.querySelectorAll('.badge-button')[focused]?.focus({ preventScroll: true });
        };
        const showOne = (key, button) => {
            const index = [...box.querySelectorAll('.badge-button')].indexOf(button), back = document.createElement('button');
            back.type = 'button';
            back.className = 'badge-back';
            back.title = 'Back to all badges';
            back.append(BookshelfBadges.detail(key, { earned: earned.includes(key), progress: progress[key] }));
            back.addEventListener('click', () => showAll(index));
            box.replaceChildren(back);
            back.focus({ preventScroll: true });
        };
        showAll();
        if (celebrate) showOne(celebrate, box.querySelector('.badge-button'));
    }

    // One part shows at a time: the saved details, the branch and semester choices, or the password form.
    function show(name, focus = true) {
        const views = [...panel.querySelectorAll('[data-view]')], from = views.find(view => !view.hidden)?.dataset.view;
        views.forEach(view => {
            view.hidden = view.dataset.view !== name;
            if (view.hidden && view.tagName === 'FORM') {
                view.reset();
                view.dispatchEvent(new Event('change'));
            }
        });
        panel.querySelector('.profile-status').hidden = true;
        if (!focus) return;
        const current = views.find(view => !view.hidden);
        (name === 'summary' ? current.querySelector(`[data-show="${from}"]`) : current.querySelector('input:checked') || current.querySelector('input:not([type="hidden"]):not([hidden])'))
            ?.focus({ preventScroll: true });
        current.scrollIntoView({ block: 'nearest' });
    }

    function say(text, failed) {
        const status = panel.querySelector('.profile-status');
        status.textContent = text;
        status.classList.toggle('is-error', Boolean(failed));
        status.hidden = false;
        status.scrollIntoView({ block: 'nearest' });
    }

    async function send(form) {
        const save = form.querySelector('.profile-save');
        save.disabled = true;
        save.classList.add('is-saving');
        try {
            const response = await fetch(form.action, { method: 'POST', body: new URLSearchParams(new FormData(form)), headers: { Accept: 'application/json' } });
            const answer = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(answer.message || 'That could not be saved. Please try again.');
            return answer.message;
        } catch (error) {
            say(error instanceof TypeError ? 'You seem to be offline. Please try again.' : error.message, true);
            save.disabled = false;
            return null;
        } finally {
            save.classList.remove('is-saving');
        }
    }

    function prepareForms(celebrate) {
        panel.querySelectorAll('[data-show]').forEach(link => link.addEventListener('click', () => show(link.dataset.show)));
        if (celebrate !== undefined) say(celebrate ? 'Saved. You earned Library Card!' : 'Saved');

        const course = panel.querySelector('form[data-view="course"]'), choices = [...course.querySelectorAll('.profile-choice')];
        const read = () => choices.map(choice => choice.querySelector('input:checked')?.value || ''), saved = read();
        course.addEventListener('change', () => {
            const now = read();
            choices.forEach(choice => {
                choice.querySelector('.profile-chosen').textContent = choice.querySelector('input:checked')?.dataset.name || '';
            });
            course.querySelector('.profile-save').disabled = !now.every(Boolean) || now.every((value, index) => value === saved[index]);
        });
        course.addEventListener('submit', async event => {
            event.preventDefault();
            // Read the panel again so the details and badges all come from what was really saved.
            const wins = course.dataset.first === 'true' && panel.querySelector('.profile-badges');
            if (await send(course)) await load(wins ? 'card' : null);
        });

        addPasswordEyes(panel);
        const password = panel.querySelector('form[data-view="password"]');
        password?.addEventListener('submit', async event => {
            event.preventDefault();
            const fields = password.elements;
            if (fields.new_password.value !== fields.confirm_password.value) return say('The new passwords do not match.', true);
            const message = await send(password);
            if (!message) return;
            show('summary');
            say(message);
        });
    }

    function open(from) {
        returnTo = from;
        panel.classList.remove('is-closed');
        avatar.setAttribute('aria-expanded', 'true');
        panel.classList.add('is-live');
        load();
        panel.focus({ preventScroll: true });
    }

    function close(returnFocus) {
        if (!isOpen()) return;
        panel.classList.add('is-closed');
        panel.classList.remove('is-live');
        avatar.setAttribute('aria-expanded', 'false');
        rest();
        if (returnFocus) returnTo.focus({ preventScroll: true });
    }

    // The leaves around the dashboard's own button open each time, as the loading screen lifts.
    const crown = document.querySelector('.avatar-laurel');
    if (crown) {
        const wreath = crown.querySelector('.hall-wreath'), loader = document.getElementById('loader');
        const grow = () => {
            if (loader?.isConnected && !loader.classList.contains('hide-loader')) return;
            leaving.disconnect();
            wreath.innerHTML = BookshelfLaurel.wreath(wreath.dataset.place, true);
            crown.classList.add('is-drawn', 'is-live');
            BookshelfLaurel.shimmer([crown], true);
        };
        const leaving = new MutationObserver(grow);
        if (loader) leaving.observe(loader, { attributes: true, attributeFilter: ['class'] });
        grow();
    }

    avatar.addEventListener('click', () => (isOpen() ? close(true) : open(avatar)));
    settingsLink?.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        const settings = document.getElementById('settingsBtn');
        document.getElementById('settingsPopup')?.classList.add('hidden');
        settings?.setAttribute('aria-expanded', 'false');
        open(settings || avatar);
    });
    document.addEventListener('click', event => {
        const path = event.composedPath();
        if (!path.includes(panel) && !path.includes(avatar)) close();
    });
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape') close(true);
    });
})();
