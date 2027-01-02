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
    // A banner being saved; the profile is not read again until it is done.
    let bannerSaving = null;
    // The last profile that was read. It opens from here at once, always from the top, and is only drawn
    // again if something changed and the student has not moved on to something else in the meantime.
    let page = '';
    const isBusy = () => Boolean(panel.querySelector('[data-view]:not([data-view="summary"]):not([hidden]), .badge-back'));
    const remember = (name, value) => { page = page.replace(new RegExp(`data-${name}="[^"]*"`), `data-${name}="${value}"`); };

    function paint(celebrate) {
        clearTimeout(settling);
        panel.innerHTML = page;
        panel.classList.remove('is-choosing');
        panel.scrollTop = 0;
        draw(celebrate);
    }

    function load(celebrate) {
        // After saving details the profile must be read again, even if an earlier reading is still on its way.
        const mustDraw = celebrate !== undefined, earlier = loading;
        if (earlier && !mustDraw) return earlier;
        if (!panel.childElementCount) message('Loading your profile…');
        const reading = (async () => {
            try {
                await earlier;
                await bannerSaving;
                const before = page, response = await fetch(panel.dataset.url, { cache: 'no-store' });
                if (!response.ok) throw new Error(response.status);
                const latest = await response.text();
                if (!mustDraw && before && (latest === page || page !== before || bannerSaving || isBusy())) return;
                page = latest;
                paint(celebrate);
            } catch (error) {
                if (!mustDraw && isBusy()) return;
                page = '';
                message(error.message === '401' ? 'Please sign in again to see your profile.' : 'Your profile could not be loaded.', error.message !== '401');
            } finally {
                if (loading === reading) loading = null;
            }
        })();
        loading = reading;
        return reading;
    }

    function draw(celebrate) {
        const uploaded = JSON.parse(panel.querySelector('.profile-who').dataset.uploaded);
        BookshelfBadges.add(uploaded);
        BookshelfBanners.add(uploaded);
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
            // Ordinary badges, rare ones, then those that administrators made.
            const lines = [0, 1, 2].map(() => document.createElement('div'));
            lines.forEach(line => { line.className = 'badge-line'; });
            BookshelfBadges.buttons({ earned, mine: true, pick: showOne })
                .forEach(button => lines[button.classList.contains('is-custom') ? 2 : Number(button.classList.contains('is-rare'))].append(button));
            box.replaceChildren(...lines.filter(line => line.childElementCount));
            if (focused !== undefined) box.querySelectorAll('.badge-button')[focused]?.focus({ preventScroll: true });
        };
        const showOne = (key, button) => {
            const index = [...box.querySelectorAll('.badge-button')].indexOf(button), back = document.createElement('button');
            back.type = 'button';
            back.className = 'badge-back';
            back.title = 'Back to all badges';
            back.append(BookshelfBadges.detail(key, { earned: earned.includes(key), progress: progress[key] }));
            back.addEventListener('click', () => showAll(index));
            box.style.minHeight = `${box.offsetHeight}px`;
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
        const form = panel.querySelector('.profile-banners'), { banner: worn, banners, removed } = panel.querySelector('.profile-who').dataset;
        if (!form) return;
        const owned = banners.split(' '), taken = removed.split(' ');
        // Banners that administrators made come right after the plain profile, for the students who have them.
        const place = banner => (banner.custom ? 1 : banner.key ? 2 : 0);
        const shown = BookshelfBanners.all.filter(banner => !banner.custom || owned.includes(banner.key)).sort((a, b) => place(a) - place(b));
        const name = panel.querySelector('.banner-name'), initial = panel.querySelector('.profile-initial').firstChild.textContent;
        const make = (tag, className, text = '') => {
            const element = document.createElement(tag);
            element.className = className;
            element.textContent = text;
            return element;
        };
        form.querySelector('.banner-grid').append(...shown.map(banner => {
            const locked = Boolean(banner.key) && !owned.includes(banner.key), needs = taken.includes(banner.key) ? 'Removed by an administrator' : banner.needs;
            const choice = make('label', `banner-choice${locked ? ' is-locked' : ''}`);
            const input = make('input', '');
            input.type = 'radio';
            input.name = 'banner';
            input.value = banner.key;
            input.disabled = locked;
            input.defaultChecked = banner.key === worn;
            input.setAttribute('aria-label', banner.name + (locked ? `, locked, ${needs}` : ''));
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
                choice.append(make('small', '', needs), lock);
                choice.addEventListener('click', () => lock.animate?.({ rotate: ['0deg', '-11deg', '9deg', '0deg'] }, { duration: 400 }));
            } else if (banner.about) choice.append(make('small', '', banner.about));
            choice.append(tick);
            return choice;
        }));
        const streaks = form.querySelector('.streak-list'), best = Number(streaks.dataset.best), seen = Number(streaks.dataset.shown);
        streaks.append(...StreakBanners.levels.slice().reverse().map(days => {
            const key = `streak-${days}`, locked = !owned.includes(key), choice = make('label', 'streak-choice'), input = make('input', ''), tick = make('span', 'banner-tick');
            input.type = 'radio';
            input.name = 'banner';
            input.value = key;
            input.disabled = locked;
            input.defaultChecked = key === worn;
            input.setAttribute('aria-label', `${days} day streak banner${locked ? ', locked' : ''}`);
            tick.innerHTML = ICONS.tick;
            choice.append(input, tick);
            // The lights are only built when the chooser opens. A banner unlocked since the last look starts locked.
            choice.light = () => {
                const fresh = !locked && days <= best && days > seen, card = StreakBanners.make(days, { locked: locked || fresh });
                input.after(card);
                if (locked) choice.addEventListener('click', () => card.querySelector('em').animate({ rotate: ['0deg', '-14deg', '12deg', '0deg'] }, { duration: 380 }));
                return fresh ? card : null;
            };
            return choice;
        }));
        const inputs = [...form.querySelectorAll('input[name="banner"]')], chosen = () => inputs.find(input => input.checked);
        let current = worn, saved = worn;
        const put = (key, moving) => {
            current = key;
            inputs.forEach(input => { input.checked = input.defaultChecked = input.value === key; });
            name.textContent = BookshelfBanners.find(key).name;
            wear(key, moving);
        };
        put(worn);
        // A tap shows the banner at once and saves it. Quick taps wait their turn, and only the last one is sent.
        async function keep() {
            while (current !== saved) {
                const key = current, body = new URLSearchParams({ _csrf_token: form.elements._csrf_token.value, banner: key });
                try {
                    const response = await fetch(form.action, { method: 'POST', body, headers: { Accept: 'application/json' }, keepalive: true });
                    if (!response.ok) throw new Error((await response.json().catch(() => ({}))).message || 'That could not be saved. Please try again.');
                    saved = key;
                    remember('banner', key);
                } catch (error) {
                    if (current !== key) continue;
                    put(saved);
                    say(error instanceof TypeError ? 'You seem to be offline. Please try again.' : error.message, true);
                }
            }
            bannerSaving = null;
        }
        form.addEventListener('change', () => {
            if (chosen().value === current) return;
            panel.querySelector('.profile-status').hidden = true;
            put(chosen().value, true);
            bannerSaving ||= keep();
            // Bring the ribbon into view when it was picked further down the list.
            panel.scrollTo({ top: 0, behavior: BookshelfBanners.calm.matches ? 'auto' : 'smooth' });
        });
        form.addEventListener('submit', event => event.preventDefault());
    }

    // First look at the streak banners: build them, then let each new one break free, smallest first.
    async function lightStreaks() {
        const list = panel.querySelector('.streak-list');
        if (!list || list.dataset.lit) return;
        list.dataset.lit = 'true';
        const fresh = [...list.children].map(choice => choice.light()).filter(Boolean).reverse();
        if (!fresh.length) return;
        const seen = new IntersectionObserver(async ([entry]) => {
            if (!entry.isIntersecting) return;
            seen.disconnect();
            remember('shown', list.dataset.best);
            const token = panel.querySelector('input[name="_csrf_token"]').value;
            fetch(list.dataset.shownUrl, { method: 'POST', body: new URLSearchParams({ _csrf_token: token }), keepalive: true }).catch(() => {});
            for (const card of fresh) {
                card.unlock();
                await new Promise(resolve => setTimeout(resolve, 700));
            }
        }, { threshold: 0.3 });
        seen.observe(list);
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
            lightStreaks();
        }
        if (!focus) return;
        const current = views.find(view => !view.hidden);
        (name === 'summary' ? current.querySelector(`[data-show="${from}"]`) : current.querySelector('input:checked') || current.querySelector('input:not([type="hidden"]):not([hidden])'))
            ?.focus({ preventScroll: true });
        // The banner list starts from the top, with the banner being worn in view.
        if (name !== 'banner') current.scrollIntoView({ block: 'nearest' });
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
        if (page) paint();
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

    // Notifications and gift pages link to #profile. It opens once the loading screen has lifted.
    function openFromLink() {
        if (location.hash !== '#profile') return;
        history.replaceState(null, '', location.pathname + location.search);
        document.getElementById('closeNotifications')?.click();
        open(avatar);
    }
    window.addEventListener('hashchange', openFromLink);
    const cover = document.getElementById('loader'), lifted = new MutationObserver(() => {
        if (!cover.classList.contains('hide-loader')) return;
        lifted.disconnect();
        openFromLink();
    });
    if (cover) lifted.observe(cover, { attributes: true, attributeFilter: ['class'] });
    else openFromLink();

    avatar.addEventListener('click', () => (isOpen() ? close(true) : open(avatar)));
    // Tapping the flame opens the banners it can unlock, and tapping it again closes them.
    const flame = document.querySelector('.streak-chip');
    flame?.addEventListener('click', async () => {
        if (isOpen() && returnTo === flame) return close(true);
        open(flame);
        if (!page) await load();
        // The profile may have been closed, or opened from the photo, while it was loading.
        const title = panel.querySelector('.streak-title');
        if (!isOpen() || returnTo !== flame || !title) return;
        show('banner', false);
        panel.scrollTop += title.getBoundingClientRect().top - panel.getBoundingClientRect().top - 14;
    });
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
        if (!path.includes(panel) && !path.includes(avatar) && !path.includes(flame)) close();
    });
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape') close(true);
    });
})();
