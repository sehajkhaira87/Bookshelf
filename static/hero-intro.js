(function () {
    const holds = new Set();
    let phase = 'loading', started = false, finish;
    const ready = new Promise(resolve => { finish = resolve; });
    const frame = () => new Promise(requestAnimationFrame);

    // GPU preparation can join the loader, or wait for the finished reveal if
    // its assets arrive late. A failed/slow asset never traps the page in loading.
    window.bookshelfIntro = {
        get phase() { return phase; },
        ready,
        hold(promise) {
            const settled = Promise.resolve(promise).catch(() => {});
            if (phase === 'loading') holds.add(settled);
            return settled;
        },
        async start({ gsap, SplitType, refresh }) {
            if (started) return ready;
            started = true;
            const loader = window.bookshelfLoader;
            const title = document.querySelector('.hero-title');
            const tagLine = document.querySelector('.tag-line');
            const tagText = document.querySelector('.tag-text');
            const mobile = matchMedia('(max-width: 820px)');
            const reduced = matchMedia('(prefers-reduced-motion: reduce)');
            let chars = [], timeline;
            const complete = () => {
                // Return settled glyphs to normal text rendering after the
                // temporary animation layers have done their work.
                if (chars.length) gsap.set(chars, { clearProps: 'transform,opacity,willChange' });
                phase = 'ready';
                finish();
            };

            try {
                if (!reduced.matches) this.hold(loader.logoReady);

                const waitForAssets = async () => {
                    // A module may register another hold while fonts are loading.
                    let count;
                    do {
                        count = holds.size;
                        await Promise.allSettled([...holds]);
                    } while (holds.size !== count);
                };
                await Promise.race([waitForAssets(), loader.finished]);
                if (loader.active && !mobile.matches && !reduced.matches) await loader.finishCycle();

                if (!loader.active || mobile.matches || reduced.matches) {
                    if (loader.active && reduced.matches && !mobile.matches) {
                        refresh();
                        loader.liftCurtain();
                    }
                    complete();
                    return ready;
                }

                // Initialize scroll positions behind the curtain. Measure the
                // line before splitting it, so the lift and text share a clock.
                refresh();
                phase = 'revealing';
                await frame();
                await frame();
                // Start against a fresh GSAP clock after loading work, so the
                // first tick cannot fast-forward a newly played timeline.
                await new Promise(resolve => gsap.ticker.add(() => resolve(), true));

                if (mobile.matches || reduced.matches || !loader.active) {
                    if (reduced.matches && !mobile.matches) loader.liftCurtain();
                    complete();
                    return ready;
                }
                loader.liftCurtain(delayMs => {
                    chars = new SplitType(title, { types: 'chars' }).chars;
                    chars.forEach(char => { char.style.willChange = 'transform, opacity'; });
                    gsap.set(tagLine, { scaleX: 0, transformOrigin: 'left center' });
                    gsap.set(tagText, { opacity: 0, x: 20 });
                    gsap.set(chars, { opacity: 0, y: 120, rotationX: -90, force3D: true });
                    timeline = gsap.timeline({ paused: true, onComplete: complete });
                    timeline.to(tagLine, { scaleX: 1, duration: 1.8, ease: 'power3.out' }, 2);
                    timeline.to(tagText, { opacity: 1, x: 0, duration: 1.7, ease: 'power3.out' }, 2);
                    timeline.to(chars, { opacity: 1, y: 0, rotationX: 0, stagger: 0.03,
                        duration: 1.2, ease: 'power4.out', force3D: true }, delayMs / 1000);
                    timeline.play(0);
                });
            } catch (error) {
                // Show readable content even if an optional effect cannot start.
                timeline?.kill();
                if (!mobile.matches) loader.liftCurtain();
                gsap.set([...chars, title, tagText], { opacity: 1, clearProps: 'transform' });
                gsap.set(tagLine, { scaleX: 1 });
                complete();
                console.error('Hero intro could not start:', error);
            }
            return ready;
        }
    };
})();
