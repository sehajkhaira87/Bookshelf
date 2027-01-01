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
                clearTimeout(settling);
                panel.innerHTML = await response.text();
                panel.classList.remove('is-choosing');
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
        drawBanners();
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

    // The profile wears this banner, or none for the plain look. The ribbon rolls in, and the photo
    // and everything below glide to their new places.
    let settling = 0;
    function wear(key, glide) {
        const who = panel.querySelector('.profile-who'), stand = who.querySelector('.profile-stand');
        const face = stand.querySelector('.profile-face'), old = stand.querySelector('.banner-strip:not(.is-leaving)');
        clearTimeout(settling);
        if (!key && old && glide && !BookshelfBanners.calm.matches) {
            // Going back to plain: the ribbon rolls away first, then the photo returns to the middle.
            old.classList.add('is-leaving');
            BookshelfBanners.rollOut(old);
            settling = setTimeout(() => wear('', true), 400);
            return;
        }
        const moving = glide && !BookshelfBanners.calm.matches ? [face, ...who.querySelectorAll('h2, p'), ...[...panel.children].filter(part => part !== who && !part.hidden)] : [];
        const before = moving.map(part => part.getBoundingClientRect());
        who.classList.toggle('has-banner', Boolean(key));
        if (old && key) {
            old.classList.add('is-leaving');
            BookshelfBanners.rollOut(old);
        } else old?.remove();
        if (!key) stand.querySelectorAll('.banner-strip').forEach(strip => strip.remove());
        if (key) {
            const strip = BookshelfBanners.strip(key);
            strip.addEventListener('click', () => {
                if (panel.querySelector('.profile-banners').hidden) show('banner');
            });
            stand.insertBefore(strip, face);
            BookshelfBanners.rollIn(strip, key, old ? 260 : 120);
        }
        moving.forEach(part => part.getAnimations().forEach(move => move.id === 'glide' && move.cancel()));
        moving.forEach((part, index) => {
            const was = before[index], now = part.getBoundingClientRect();
            const x = was.x + was.width / 2 - now.x - now.width / 2, y = was.y + was.height / 2 - now.y - now.height / 2;
            if (part !== face && Math.abs(was.y - now.y) < 1) return;
            const from = part === face ? `translate(${x}px, ${y}px) scale(${was.width / now.width})` : `translateY(${was.y - now.y}px)`;
            part.animate({ transform: [from, 'none'] }, { id: 'glide', duration: 750, easing: 'cubic-bezier(0.22, 0.9, 0.24, 1)' });
        });
    }

    const ICONS = {
        tick: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
        lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2.2" fill="currentColor" stroke="none"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
    };

    function drawBanners() {
        const form = panel.querySelector('.profile-banners'), worn = panel.querySelector('.profile-who').dataset.banner;
        if (!form) return;
        const earned = panel.querySelector('.profile-badges').dataset.earned.split(' '), save = form.querySelector('.profile-save');
        const name = panel.querySelector('.banner-name'), initial = panel.querySelector('.profile-initial').firstChild.textContent;
        const make = (tag, className, text = '') => {
            const element = document.createElement(tag);
            element.className = className;
            element.textContent = text;
            return element;
        };
        form.querySelector('.banner-grid').append(...BookshelfBanners.all.map(banner => {
            const locked = Boolean(banner.needs) && !earned.includes(banner.key), choice = make('label', `banner-choice${locked ? ' is-locked' : ''}`);
            const input = make('input', '');
            input.type = 'radio';
            input.name = 'banner';
            input.value = banner.key;
            input.disabled = locked;
            input.defaultChecked = banner.key === worn;
            input.setAttribute('aria-label', banner.name + (locked ? `, locked, needs ${banner.needs}` : ''));
            let art;
            if (banner.key) {
                art = make('img', '');
                art.dataset.src = BookshelfBanners.small(banner.key);
                art.alt = '';
            } else {
                art = make('span', 'banner-plain');
                art.append(make('i', '', initial));
            }
            const tick = make('span', 'banner-tick');
            tick.innerHTML = ICONS.tick;
            choice.append(input, art, make('b', '', banner.name));
            if (locked) {
                const lock = make('span', 'banner-lock');
                lock.innerHTML = ICONS.lock;
                choice.append(make('small', '', banner.needs), lock);
                choice.addEventListener('click', () => lock.animate?.({ rotate: ['0deg', '-11deg', '9deg', '0deg'] }, { duration: 400 }));
            }
            choice.append(tick);
            return choice;
        }));
        const chosen = () => form.querySelector('input:checked');
        let shown = worn;
        wear(worn);
        name.textContent = BookshelfBanners.find(worn).name;
        // A choice shows on the profile at once; leaving without saving puts the old one back.
        form.addEventListener('change', () => {
            save.disabled = chosen().defaultChecked;
            if (chosen().value !== shown) {
                wear(shown = chosen().value, true);
                // Bring the ribbon into view when it was picked further down the list.
                panel.scrollTo({ top: 0, behavior: BookshelfBanners.calm.matches ? 'auto' : 'smooth' });
            }
        });
        form.addEventListener('submit', async event => {
            event.preventDefault();
            const choice = chosen(), message = await send(form);
            if (!message) return;
            form.querySelectorAll('input[name="banner"]').forEach(input => { input.defaultChecked = input === choice; });
            name.textContent = BookshelfBanners.find(choice.value).name;
            show('summary');
            say(message);
        });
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
        // The badges make room while a banner is being chosen; its small pictures load only then.
        panel.classList.toggle('is-choosing', name === 'banner');
        if (name === 'banner') {
            panel.querySelectorAll('.banner-choice img:not([src])').forEach(image => { image.src = image.dataset.src; });
            panel.scrollTop = 0;
        }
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
