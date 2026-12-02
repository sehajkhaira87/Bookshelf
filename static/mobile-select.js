(() => {
    const mobileMenus = window.matchMedia('(max-width: 820px), (hover: none) and (pointer: coarse)');
    let activePicker;
    window.addEventListener('resize', () => activePicker?.position());
    window.addEventListener('scroll', event => {
        if (event.target !== activePicker?.menu) activePicker?.position();
    }, { capture: true, passive: true });

    function enhanceSelect(select) {
        const field = select.closest('.picker-field');
        const label = field.querySelector('label');
        const fieldName = label?.textContent.trim() || select.getAttribute('aria-label');
        const description = select.getAttribute('aria-describedby');
        const id = select.id || select.name;
        const trigger = document.createElement('button');
        trigger.type = 'button';
        trigger.id = id + '-trigger';
        trigger.className = select.className;
        trigger.classList.add('mobile-picker');
        trigger.setAttribute('aria-haspopup', 'listbox');
        trigger.setAttribute('aria-expanded', 'false');
        trigger.setAttribute('aria-controls', id + '-menu');
        if (label) trigger.setAttribute('aria-labelledby', label.id + ' ' + trigger.id);

        const menu = document.createElement('div');
        menu.id = id + '-menu';
        menu.className = 'picker-menu';
        menu.setAttribute('role', 'listbox');
        if (label) menu.setAttribute('aria-labelledby', label.id);
        else menu.setAttribute('aria-label', fieldName);
        const topLayer = typeof menu.showPopover === 'function';
        if (topLayer) menu.setAttribute('popover', 'manual');
        menu.hidden = true;

        const error = document.createElement('span');
        error.id = id + '-error';
        error.className = 'picker-error';
        error.textContent = select.dataset.pickerError || 'Choose your ' + fieldName.toLowerCase() + '.';
        error.hidden = true;
        let choices = [];
        const picker = { menu, close, position: positionMenu };

        function positionMenu() {
            if (!topLayer || menu.hidden) return;
            const { top, bottom, left, width } = trigger.getBoundingClientRect();
            const viewportHeight = document.documentElement.clientHeight;
            const viewportWidth = document.documentElement.clientWidth;
            if (bottom <= 0 || top >= viewportHeight) {
                close();
                return;
            }
            const below = viewportHeight - bottom - 15;
            const above = top - 15;
            const opensAbove = below < menu.scrollHeight && above > below;
            const menuWidth = Math.min(Math.max(width, 190), viewportWidth - 16);
            menu.style.width = `${menuWidth}px`;
            menu.style.left = `${Math.max(8, Math.min(left, viewportWidth - menuWidth - 8))}px`;
            menu.style.setProperty('--picker-room', `${Math.max(44, opensAbove ? above : below)}px`);
            menu.style.top = opensAbove ? 'auto' : `${bottom + 7}px`;
            menu.style.bottom = opensAbove ? `${viewportHeight - top + 7}px` : 'auto';
        }

        function close(restoreFocus = false) {
            if (topLayer && !menu.hidden) menu.hidePopover();
            menu.hidden = true;
            if (activePicker === picker) activePicker = undefined;
            trigger.setAttribute('aria-expanded', 'false');
            if (restoreFocus) trigger.focus({ preventScroll: true });
        }

        function makeChoice(option) {
            const choice = document.createElement('button');
            choice.type = 'button';
            choice.className = 'picker-menu-option';
            choice.setAttribute('role', 'option');
            choice.setAttribute('aria-selected', String(option.selected));
            choice.dataset.value = option.value;
            choice.textContent = option.textContent;
            choice.tabIndex = -1;
            choice.addEventListener('click', () => {
                select.value = option.value;
                select.dispatchEvent(new Event('change', { bubbles: true }));
                close(true);
            });
            choices.push(choice);
            return choice;
        }

        function refresh() {
            const selected = select.selectedOptions[0];
            trigger.textContent = selected?.textContent || 'Select...';
            if (!label) trigger.setAttribute('aria-label', fieldName + ': ' + trigger.textContent);
            trigger.disabled = select.matches(':disabled');
            trigger.classList.toggle('is-placeholder', !selected || selected.disabled);
            trigger.removeAttribute('aria-invalid');
            if (description) trigger.setAttribute('aria-describedby', description);
            else trigger.removeAttribute('aria-describedby');
            error.hidden = true;
            choices = [];
            menu.replaceChildren();
            for (const source of select.children) {
                if (source.tagName === 'OPTGROUP') {
                    const group = document.createElement('div');
                    group.className = 'picker-menu-group';
                    group.setAttribute('role', 'group');
                    group.setAttribute('aria-label', source.label);
                    const heading = document.createElement('div');
                    heading.className = 'picker-menu-heading';
                    heading.setAttribute('aria-hidden', 'true');
                    heading.textContent = source.label;
                    group.append(heading);
                    for (const option of source.children) {
                        if (!option.disabled) group.append(makeChoice(option));
                    }
                    menu.append(group);
                } else if (!source.disabled) {
                    menu.append(makeChoice(source));
                }
            }
            close();
        }

        function focusChoice(choice) {
            choice.focus({ preventScroll: true });
            if (choice.offsetTop < menu.scrollTop) menu.scrollTop = choice.offsetTop;
            else if (choice.offsetTop + choice.offsetHeight > menu.scrollTop + menu.clientHeight) {
                menu.scrollTop = choice.offsetTop + choice.offsetHeight - menu.clientHeight;
            }
        }

        function open(last = false) {
            if (!mobileMenus.matches || select.matches(':disabled') || !choices.length) return;
            activePicker?.close();
            activePicker = picker;
            menu.hidden = false;
            if (topLayer) menu.showPopover();
            positionMenu();
            if (menu.hidden) return;
            trigger.setAttribute('aria-expanded', 'true');
            const selected = choices.find(choice => choice.dataset.value === select.value);
            focusChoice(selected || choices[last ? choices.length - 1 : 0]);
        }

        field.append(trigger, menu, error);
        field.classList.add('has-mobile-picker');
        trigger.addEventListener('click', () => {
            if (menu.hidden) open();
            else close();
        });
        trigger.addEventListener('keydown', event => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                open(event.key === 'ArrowUp');
            }
        });
        menu.addEventListener('keydown', event => {
            const index = choices.indexOf(document.activeElement);
            let next = index;
            if (event.key === 'ArrowDown') next = Math.min(index + 1, choices.length - 1);
            else if (event.key === 'ArrowUp') next = Math.max(index - 1, 0);
            else if (event.key === 'Home') next = 0;
            else if (event.key === 'End') next = choices.length - 1;
            else if (event.key === 'Escape') {
                event.preventDefault();
                close(true);
                return;
            } else return;
            event.preventDefault();
            if (choices[next]) focusChoice(choices[next]);
        });
        field.addEventListener('focusout', event => {
            if (event.relatedTarget && !field.contains(event.relatedTarget)) close();
        });
        document.addEventListener('pointerdown', event => {
            if (!field.contains(event.target)) close();
        });
        select.addEventListener('change', refresh);
        select.addEventListener('invalid', event => {
            if (!mobileMenus.matches) return;
            event.preventDefault();
            error.hidden = false;
            trigger.setAttribute('aria-invalid', 'true');
            trigger.setAttribute('aria-describedby', [description, error.id].filter(Boolean).join(' '));
            trigger.focus();
        });
        function updateLabel() {
            if (label) label.htmlFor = mobileMenus.matches ? trigger.id : select.id;
            close();
        }
        mobileMenus.addEventListener('change', updateLabel);
        select.form?.addEventListener('reset', () => queueMicrotask(refresh));
        window.addEventListener('pageshow', refresh);
        refresh();
        updateLabel();
    }

    document.querySelectorAll('.picker-field > select').forEach(enhanceSelect);
})();
