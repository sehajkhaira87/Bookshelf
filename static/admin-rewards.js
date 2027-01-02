// Banners & badges in the admin panel. Every form also works as an ordinary form without this script.
(() => {
    'use strict';
    const toast = document.querySelector('.reward-toast'), dialog = document.getElementById('rewardDialog');
    if (!toast || !dialog) return;
    const make = (tag, text = '', className = '') => {
        const element = document.createElement(tag);
        element.textContent = text;
        if (className) element.className = className;
        return element;
    };

    let hiding = 0;
    function say(text, failed = false) {
        clearTimeout(hiding);
        toast.hidden = true;
        toast.textContent = text;
        toast.classList.toggle('is-error', failed);
        // Showing it again restarts its entrance.
        requestAnimationFrame(() => { toast.hidden = false; });
        hiding = setTimeout(() => { toast.hidden = true; }, failed ? 7000 : 4500);
    }

    // The moving version of a banner or badge, over its still picture.
    function draw(root, roll) {
        root.querySelectorAll('[data-draw]').forEach(stage => {
            const { draw: key, kind, uploaded } = stage.dataset, still = stage.querySelector('img');
            if (!still) return;
            const items = JSON.parse(uploaded);
            BookshelfBadges.add(items);
            BookshelfBanners.add(items);
            if (kind === 'badge') return still.replaceWith(BookshelfBadges.detail(key, { earned: true }).querySelector('.badge-art'));
            const strip = BookshelfBanners.strip(key);
            still.replaceWith(strip);
            if (roll) BookshelfBanners.rollIn(strip, key, 200);
        });
    }

    // Parts marked data-live are replaced with the same parts of a freshly loaded page.
    function update(page, { background = false } = {}) {
        document.querySelectorAll('[data-live]').forEach(part => {
            const fresh = page.getElementById(part.id);
            if (!fresh || part.innerHTML === fresh.innerHTML) return;
            // Do not pull a list away from someone who is using it.
            if (background && (part.contains(document.activeElement) || part.contains(getSelection().anchorNode) && !getSelection().isCollapsed)) return;
            part.innerHTML = fresh.innerHTML;
            draw(part, false);
        });
    }
    const read = async response => new DOMParser().parseFromString(await response.text(), 'text/html');

    document.querySelectorAll('[data-refresh]').forEach(part => {
        let busy = false;
        setInterval(async () => {
            if (busy || document.hidden || dialog.open) return;
            busy = true;
            try {
                const response = await fetch(location.href, { cache: 'no-store' });
                if (response.ok && !response.redirected) update(await read(response), { background: true });
            } catch { /* The next attempt may work. */ } finally { busy = false; }
        }, part.dataset.refresh * 1000);
    });

    // Ask before giving or removing, with a choice to tell the student. Returns null when cancelled.
    function ask(form) {
        const { ask: title, askText, askButton, canNotify } = form.dataset, box = dialog.querySelector('form');
        const select = form.elements.badge, mayNotify = canNotify === 'yes' || Boolean(canNotify && select.value);
        dialog.querySelector('h2').textContent = title;
        dialog.querySelector('[data-text]').textContent = askText;
        dialog.querySelector('.primary').textContent = askButton;
        dialog.querySelector('[data-message]').hidden = !mayNotify;
        box.reset();
        box.elements.notify.checked = mayNotify && 'notify' in form.dataset;
        const note = dialog.querySelector('[data-note]'), sync = () => { note.hidden = canNotify !== 'yes' || !box.elements.notify.checked; };
        box.elements.notify.onchange = sync;
        sync();
        dialog.returnValue = '';
        dialog.showModal();
        return new Promise(resolve => dialog.addEventListener('close', () => {
            if (dialog.returnValue !== 'yes') return resolve(null);
            const notify = mayNotify && box.elements.notify.checked;
            resolve(mayNotify ? { notify: notify ? 'yes' : 'no', note: notify && !note.hidden ? box.elements.note.value : '' } : {});
        }, { once: true }));
    }

    document.addEventListener('submit', async event => {
        const form = event.target, button = event.submitter;
        if (form.method === 'dialog' || !('ask' in form.dataset || 'inline' in form.dataset)) return;
        event.preventDefault();
        const answer = 'ask' in form.dataset ? await ask(form) : {};
        if (!answer) return;
        if (!('inline' in form.dataset)) return form.submit();
        const body = new FormData(form);
        if (button?.name) body.append(button.name, button.value);
        Object.entries(answer).forEach(([name, value]) => body.set(name, value));
        if (button) button.disabled = true;
        try {
            const response = await fetch(form.getAttribute('action'), { method: 'POST', body });
            if (!response.ok) throw new Error();
            const page = await read(response), notice = page.querySelector('.admin-content > .notice');
            update(page);
            if (notice) say(notice.textContent, notice.classList.contains('error'));
        } catch {
            say('That could not be saved. Reload the page and try again.', true);
        } finally {
            if (button) button.disabled = false;
        }
    });

    async function copy(text) {
        try {
            await navigator.clipboard.writeText(text);
        } catch {
            // Browsers only offer the clipboard on secure addresses.
            const field = make('textarea', text);
            field.style.cssText = 'position:fixed;opacity:0';
            document.body.append(field);
            field.select();
            const copied = document.execCommand('copy');
            field.remove();
            return copied;
        }
        return true;
    }
    document.addEventListener('click', async event => {
        const button = event.target.closest('[data-copy]');
        if (button) say(await copy(button.dataset.copy) ? 'Gift link copied.' : 'Select the link and copy it.');
        else if (event.target.matches('[data-select]')) event.target.select();
    });

    // Dates are typed in India time, wherever this browser is.
    document.querySelectorAll('.gift-quick[data-for]').forEach(box => {
        const ends = document.getElementById(box.dataset.for), starts = ends.form.elements.starts;
        box.hidden = false;
        box.addEventListener('click', event => {
            const { days } = event.target.dataset;
            if (days === undefined) return;
            const from = starts.value ? Date.parse(`${starts.value}Z`) : Date.now() + 330 * 60000;
            ends.value = days ? new Date(from + days * 86400000).toISOString().slice(0, 16) : '';
        });
    });

    const give = document.querySelector('.give-form');
    if (give) {
        const find = give.querySelector('[data-find]'), results = give.querySelector('.give-results');
        const chips = give.querySelector('.give-chosen'), button = give.querySelector('.primary'), chosen = new Map();
        let timer = 0, search = null;
        const refresh = () => {
            chips.replaceChildren(...[...chosen].flatMap(([id, name]) => {
                const chip = make('button', `${name} ×`), field = document.createElement('input');
                chip.type = 'button';
                chip.setAttribute('aria-label', `Remove ${name}`);
                chip.addEventListener('click', () => {
                    chosen.delete(id);
                    refresh();
                });
                Object.assign(field, { type: 'hidden', name: 'students', value: id });
                return [chip, field];
            }));
            results.querySelectorAll('input').forEach(input => { input.checked = chosen.has(input.value); });
            button.disabled = !chosen.size;
            button.textContent = chosen.size > 1 ? `Give to ${chosen.size} students` : 'Give';
        };
        const show = (students, asked) => {
            const rows = students.map(student => {
                const row = make('label'), box = document.createElement('input');
                box.type = 'checkbox';
                box.value = student.id;
                box.addEventListener('change', () => {
                    if (box.checked) chosen.set(box.value, student.name);
                    else chosen.delete(box.value);
                    refresh();
                });
                row.append(box, make('span', student.name), make('small', [student.crn, student.course].filter(Boolean).join(' · ')));
                return row;
            });
            const numbers = asked.split(/[\s,;]+/).filter(Boolean), line = make('p');
            if (numbers.length > 1 && numbers.every(number => /\d/.test(number))) {
                const all = make('button', 'Choose all', 'quiet');
                all.type = 'button';
                all.addEventListener('click', () => {
                    students.forEach(student => chosen.set(String(student.id), student.name));
                    refresh();
                });
                line.append(make('span', `${students.length} of ${numbers.length} found`), ...(students.length ? [all] : []));
                rows.unshift(line);
            } else if (!students.length) {
                line.textContent = 'No matching students.';
                rows.push(line);
            }
            results.replaceChildren(...rows);
            results.hidden = false;
            refresh();
        };
        find.addEventListener('input', () => {
            clearTimeout(timer);
            search?.abort();
            const asked = find.value.trim();
            if (asked.length < 2) {
                results.hidden = true;
                return;
            }
            timer = setTimeout(async () => {
                search = new AbortController();
                try {
                    const body = new URLSearchParams({ q: asked, _csrf_token: give.elements._csrf_token.value });
                    const response = await fetch(give.dataset.search, { method: 'POST', body, signal: search.signal });
                    if (!response.ok) throw new Error();
                    show((await response.json()).students, asked);
                } catch (error) {
                    if (error.name !== 'AbortError') say('Students could not be searched. Please try again.', true);
                }
            }, 220);
        });
        // Enter searches; it must not send an unfinished form.
        find.addEventListener('keydown', event => { if (event.key === 'Enter') event.preventDefault(); });
        refresh();
    }

    const form = document.getElementById('artForm');
    if (form) {
        const FRAMES = JSON.parse(form.dataset.frames), { zoom, x, y, background } = form.elements;
        const stage = document.getElementById('artStage'), canvas = stage.querySelector('.art-canvas'), window_ = stage.querySelector('.art-window');
        const picture = stage.querySelector('.art-picture'), overlay = stage.querySelector('.art-overlay');
        const file = document.getElementById('artFile'), name = document.getElementById('artFileName'), help = document.getElementById('artFileHelp');
        const controls = document.getElementById('artControls'), fit = document.getElementById('artFit'), drop = document.getElementById('artDrop');
        const wording = { name: name.textContent, help: help.textContent };
        let image = null, trimmed = null;

        const kind = () => new FormData(form).get('kind');
        const frame = () => FRAMES[kind()].find(each => each.key === new FormData(form).get('frame'));
        // How much of the frame's opening the picture covers, as the server works it out.
        function cover() {
            const [left, top, right, bottom] = frame().window, wide = right - left, high = bottom - top;
            const scale = Math.max(wide / image.naturalWidth, high / image.naturalHeight) * zoom.value / 100;
            return { across: image.naturalWidth * scale / wide, down: image.naturalHeight * scale / high };
        }

        function show() {
            const chosen = frame(), [width, height] = chosen.size, [left, top, right, bottom] = chosen.window, own = chosen.key === 'own';
            stage.hidden = !image && !form.dataset.current;
            controls.hidden = !image || own;
            // A saved picture is already in its frame. Another frame needs the picture again.
            form.querySelector('.art-frames').hidden = Boolean(form.dataset.current) && !image;
            stage.className = `art-stage is-${kind()}`;
            canvas.style.aspectRatio = `${width} / ${height}`;
            if (!image) {
                // Nothing new was chosen, so the saved picture stays.
                window_.hidden = true;
                overlay.src = form.dataset.current;
                overlay.hidden = false;
                return;
            }
            window_.hidden = false;
            window_.style.setProperty('--mask', chosen.mask ? `url("${chosen.mask}")` : 'none');
            overlay.hidden = own;
            if (!own) overlay.src = chosen.overlay;
            const inset = own && kind() === 'badge' ? 0.0625 : 0;
            Object.assign(picture.style, {
                left: `${(left / width + inset) * 100}%`, top: `${(top / height + inset) * 100}%`,
                width: `${((right - left) / width - inset * 2) * 100}%`, height: `${((bottom - top) / height - inset * 2) * 100}%`,
                backgroundColor: own ? '' : background.value, backgroundImage: `url("${own ? trimmed : image.src}")`,
            });
            if (own) {
                picture.style.backgroundSize = 'contain';
                picture.style.backgroundPosition = kind() === 'badge' ? 'center' : 'left center';
            } else {
                const { across, down } = cover();
                picture.style.backgroundSize = `${across * 100}% ${down * 100}%`;
                picture.style.backgroundPosition = `${x.value}% ${y.value}%`;
            }
        }

        // Finds the see-through border, which "Its own shape" leaves out.
        function inspect() {
            const most = Math.min(1, 1240 / Math.max(image.naturalWidth, image.naturalHeight)), sheet = document.createElement('canvas');
            sheet.width = Math.max(1, Math.round(image.naturalWidth * most));
            sheet.height = Math.max(1, Math.round(image.naturalHeight * most));
            const pen = sheet.getContext('2d', { willReadFrequently: true });
            pen.drawImage(image, 0, 0, sheet.width, sheet.height);
            const { data } = pen.getImageData(0, 0, sheet.width, sheet.height);
            let left = sheet.width, top = sheet.height, right = 0, bottom = 0, clear = 0;
            for (let at = 3, i = 0; at < data.length; at += 4, i += 1) {
                if (data[at] <= 8) {
                    clear += 1;
                    continue;
                }
                const across = i % sheet.width, down = Math.floor(i / sheet.width);
                left = Math.min(left, across);
                right = Math.max(right, across + 1);
                top = Math.min(top, down);
                bottom = Math.max(bottom, down + 1);
            }
            const cut = document.createElement('canvas');
            cut.width = Math.max(1, right - left);
            cut.height = Math.max(1, bottom - top);
            cut.getContext('2d').drawImage(sheet, -left, -top);
            trimmed = cut.toDataURL();
            return clear / (sheet.width * sheet.height) > 0.02;
        }

        function refuse(message) {
            file.value = '';
            if (image) URL.revokeObjectURL(image.src);
            image = null;
            [name.textContent, help.textContent] = [wording.name, wording.help];
            say(message, true);
            show();
        }

        file.addEventListener('change', () => {
            const chosen = file.files[0];
            if (!chosen) return refuse('No picture was chosen.');
            if (!['image/png', 'image/jpeg', 'image/webp'].includes(chosen.type)) return refuse('Use a PNG, JPG or WebP picture.');
            if (chosen.size > form.dataset.maxBytes) return refuse('The picture must be 10 MB or smaller.');
            const next = new Image();
            next.onload = () => {
                if (image) URL.revokeObjectURL(image.src);
                image = next;
                const clear = inspect();
                name.textContent = chosen.name;
                help.textContent = clear ? 'This picture has a see-through background. Keep its own shape, or choose a background colour.'
                    : 'Drag the picture in the preview to move it.';
                [zoom.value, x.value, y.value] = [100, 50, 50];
                fit.hidden = false;
                show();
            };
            next.onerror = () => refuse('This picture could not be read. Choose another one.');
            next.src = URL.createObjectURL(chosen);
        });
        ['dragover', 'dragleave', 'drop'].forEach(type => drop.addEventListener(type, event => {
            event.preventDefault();
            drop.classList.toggle('drag-over', type === 'dragover');
            if (type !== 'drop' || !event.dataTransfer.files.length) return;
            const files = new DataTransfer();
            files.items.add(event.dataTransfer.files[0]);
            file.files = files.files;
            file.dispatchEvent(new Event('change'));
        }));
        form.addEventListener('input', event => { if (event.target !== file) show(); });
        fit.addEventListener('click', event => {
            if (!event.target.dataset.fit) return;
            zoom.value = 100;
            const { across, down } = cover();
            if (event.target.dataset.fit === 'whole') zoom.value = Math.floor(100 / Math.max(across, down));
            [x.value, y.value] = [50, 50];
            show();
        });

        let from = null;
        stage.addEventListener('pointerdown', event => {
            if (!image || frame().key === 'own') return;
            from = { left: event.clientX, top: event.clientY, x: Number(x.value), y: Number(y.value), ...cover() };
            stage.setPointerCapture(event.pointerId);
            stage.classList.add('is-moving');
        });
        stage.addEventListener('pointermove', event => {
            if (!from) return;
            const room = picture.getBoundingClientRect();
            const move = (field, start, distance, size) => { if (Math.abs(size) > 1) field.value = start + distance / size * 100; };
            move(x, from.x, event.clientX - from.left, room.width * (1 - from.across));
            move(y, from.y, event.clientY - from.top, room.height * (1 - from.down));
            show();
        });
        ['pointerup', 'pointercancel'].forEach(type => stage.addEventListener(type, () => {
            from = null;
            stage.classList.remove('is-moving');
        }));
        form.addEventListener('submit', () => {
            const save = form.querySelector('.primary');
            save.disabled = true;
            save.textContent = 'Saving…';
        });
        window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
        show();
    }

    draw(document, true);
})();
