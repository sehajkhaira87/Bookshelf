// Exam time: nothing falls and nothing flashes. The homepage cat puts on gold glasses, sends a few loose notes gliding off
// the shelf when it leaps, and sits down to read. home-cat.js draws all of that; this only tells it when.
(() => {
    const source = document.currentScript?.src;
    const glasses = '<g fill="none" stroke-linecap="round"><path stroke="#E0B25A" stroke-width="1.5" d="M135.2 67Q137.5 62.9 139.8 67M119.6 68.5L118.6 70.5M155.4 68.5L161 70.5"/>'
        + '<g fill="#DDE8F0" stroke="#E0B25A" stroke-width="1.5"><circle cx="127.6" cy="69.5" r="8"/><circle cx="147.4" cy="69.5" r="8"/></g>'
        + '<path stroke="#fff" stroke-width="1.2" opacity=".85" d="M124.2 71.3L128.6 65.1M144 71.3L148.4 65.1"/></g>';
    const season = {
        guide: false,
        glasses,
        book: true,
        papers: true,
        lines: {
            arrive: ['Exams are close. Sit. Open a PYQ.'],
            shelf: ['One chapter. Then you may pet me.'],
            joke: ['Last year\u2019s paper knows things.'],
            order: ['Sleep too. Even I do 16 hours.']
        }
    };

    function create(host, preview = false) {
        const still = matchMedia('(prefers-reduced-motion: reduce)');
        let enabled = false, portrait = null;

        // The editor shows the cat in its glasses.
        async function pose() {
            portrait = document.createElement('div');
            portrait.style.cssText = 'position:absolute;left:0;bottom:0;width:min(46%,190px)';
            host.append(portrait);
            const response = await fetch(new URL('images/cat.svg', source));
            if (response.ok) portrait.innerHTML = (await response.text()).replace('</svg>', `${glasses}</svg>`);
            portrait.querySelector('svg')?.setAttribute('style', 'display:block;width:100%;height:auto');
        }

        function sync() {
            const on = enabled && !still.matches;
            if (preview) {
                if (on && !portrait) pose().catch(() => { /* The picture alone will do. */ });
                if (portrait) portrait.hidden = !on;
                return;
            }
            window.bookshelfSeason = on ? season : undefined;
            window.dispatchEvent(new Event('bookshelf:seasonchange'));
        }

        still.addEventListener('change', sync);
        return {
            setEnabled(value) { enabled = value === true; sync(); },
            fadeOut() { enabled = false; sync(); }
        };
    }

    window.BookshelfExam = { create };
})();
