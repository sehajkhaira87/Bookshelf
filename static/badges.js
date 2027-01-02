(() => {
    'use strict';
    const folder = new URL('images/badges/', document.currentScript.src);
    // Rare badges are metal and move; the others stay flat and still.
    const BADGES = [
        ['card', 'Library Card', 'Choose your branch and semester'],
        ['page', 'First Page', 'First approved upload'],
        ['missing', 'The Missing Page', 'First upload for an empty subject'],
        ['cat', 'The Cat’s Favourite', '10 approved uploads in a row'],
        ['saver', 'Lifesaver', '50 students download one of your notes'],
        ['throne', 'Throne Breaker', 'Take 1st from someone who held it for 7 days', true],
        ['25', 'Scholar', '25 contributions', true],
        ['50', 'Librarian', '50 contributions', true],
        ['100', 'Legend', '100 contributions', true],
    ].map(([key, name, how, rare = false]) => ({ key, name, how, rare, art: new URL(`${key}.${rare ? 'webp' : 'svg'}?v=1`, folder).href }));

    // Badges that administrators uploaded come from the server with their own pictures.
    const add = items => items.filter(item => item.kind === 'badge').forEach(item => {
        const known = BADGES.findIndex(badge => badge.key === item.key);
        BADGES.splice(known < 0 ? BADGES.length : known, 1, { ...item, how: item.about });
    });

    const picture = badge => {
        const image = document.createElement('img');
        image.src = badge.art;
        image.alt = '';
        image.decoding = 'async';
        return image;
    };

    const edgeLight = badge => {
        const light = document.createElement('span');
        light.className = 'badge-edge';
        light.style.setProperty('--art', `url("${badge.art}")`);
        return light;
    };

    // Returns one button per badge: all nine for your own profile, only the earned ones for anyone else.
    function buttons({ earned, mine, pick }) {
        return BADGES.filter(badge => mine && !badge.custom || earned.includes(badge.key)).map((badge, index) => {
            const button = document.createElement('button'), locked = !earned.includes(badge.key);
            button.type = 'button';
            button.className = `badge-button${badge.rare ? ' is-rare' : ''}${badge.custom ? ' is-custom' : ''}${locked ? ' is-locked' : ''}`;
            button.style.setProperty('--n', index);
            button.setAttribute('aria-label', badge.name + (locked ? ', not earned yet' : ''));
            button.append(picture(badge));
            if (badge.rare) button.append(edgeLight(badge));
            button.addEventListener('click', () => pick(badge.key, button));
            return button;
        });
    }

    function detail(key, { earned, progress }) {
        const badge = BADGES.find(item => item.key === key), box = document.createElement('div');
        const art = document.createElement('span'), words = document.createElement('span');
        const title = document.createElement('strong'), how = document.createElement('span');
        box.className = `badge-detail${badge.rare ? ' is-rare' : ''}${earned ? '' : ' is-locked'}`;
        art.className = 'badge-art';
        art.append(picture(badge));
        if (badge.rare && earned) {
            const shine = document.createElement('i');
            shine.style.setProperty('--art', `url("${badge.art}")`);
            art.append(shine);
        } else if (badge.rare) art.append(edgeLight(badge));
        title.textContent = badge.name;
        how.textContent = badge.how;
        words.append(title, how);
        if (!earned) {
            const left = document.createElement('b');
            left.textContent = progress || 'Not earned yet';
            words.append(left);
        }
        box.append(art, words);
        return box;
    }

    window.BookshelfBadges = { add, buttons, detail, find: key => BADGES.find(badge => badge.key === key) };
})();
