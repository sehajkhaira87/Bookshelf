(() => {
    'use strict';
    const { BookshelfBadges, BookshelfBanners } = window;
    const hall = document.querySelector('.hall');
    if (!hall) return;

    const { wreath, shimmer } = window.BookshelfLaurel;
    let stopGlow = () => {}, begun = false;

    function glow(first) {
        stopGlow();
        stopGlow = shimmer(hall.querySelectorAll('.hall-place:not(.is-open)'), first);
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
        const uploaded = JSON.parse(hall.querySelector('.hall-podium')?.dataset.uploaded || '[]');
        BookshelfBadges.add(uploaded);
        BookshelfBanners.add(uploaded);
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

    // Everyone's earned badges show in colour; only your own profile also shows the ones still to earn.
    function badgeRow(student, about) {
        const mine = 'me' in student.dataset, facts = [...about.childNodes], row = document.createElement('div');
        let open = null;
        const buttons = BookshelfBadges.buttons({
            earned: (student.dataset.badges || '').split(' '), mine,
            pick(key, button) {
                buttons.forEach(other => other.setAttribute('aria-pressed', 'false'));
                open = open === key ? null : key;
                if (!open) return about.replaceChildren(...facts);
                button.setAttribute('aria-pressed', 'true');
                about.replaceChildren(BookshelfBadges.detail(key, {
                    earned: !button.classList.contains('is-locked'), progress: JSON.parse(student.dataset.progress || '{}')[key],
                }));
            },
        });
        row.className = 'hall-badges';
        row.setAttribute('role', 'group');
        row.setAttribute('aria-label', mine ? 'Your badges' : 'Badges');
        row.append(...buttons);
        return row;
    }

    function openProfile(student) {
        closeProfile();
        const make = (tag, text) => {
            const element = document.createElement(tag);
            element.textContent = text;
            return element;
        };
        const { name, status, branch, year, crnEnding, banner } = student.dataset, details = make('dl', '');
        [['Branch', branch], ['Year', year], ['CRN ending', crnEnding]].forEach(([label, value]) => {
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
        const about = make('div', '');
        about.className = 'hall-about';
        about.append(make('h3', name), make('p', status), details);
        const row = badgeRow(student, about);
        const stand = [];
        if (banner) {
            const ribbon = make('div', ''), initial = make('span', name[0].toUpperCase());
            ribbon.className = 'banner-stand';
            initial.className = 'hall-initial';
            initial.setAttribute('aria-hidden', 'true');
            const strip = BookshelfBanners.strip(banner);
            ribbon.append(strip, initial);
            BookshelfBanners.rollIn(strip, banner, 140);
            stand.push(ribbon);
        }
        profile.classList.toggle('has-banner', Boolean(banner));
        profile.replaceChildren(...stand, about, ...(row.childElementCount ? [row] : []), close);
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
        } else stopGlow();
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
        if (event.composedPath().some(node => node.classList?.contains('hall-badges') || node.classList?.contains('badge-detail'))) return;
        const student = event.target.closest('.hall button[data-name]');
        if (student && student !== opener) openProfile(student);
        else closeProfile(Boolean(student) || profile.contains(event.target));
    });
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape') closeProfile(true);
    });
    window.addEventListener('resize', () => closeProfile());
})();
