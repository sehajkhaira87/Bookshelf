// Keep the phone's first paint independent of the desktop animation stack.
(() => {
    const root = document.documentElement;
    const base = document.currentScript.dataset.staticBase;
    const mobile = window.matchMedia('(max-width: 820px)');
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const loader = document.getElementById('loader');
    const logo = loader?.querySelector('img');
    const logoReady = logo?.getAnimations?.()[0]?.finished.catch(() => {});
    const dots = reducedMotion.matches ? null : startLoaderDots(loader?.querySelector('.loader-dots'));
    const liftDuration = 1200;
    const startupTimeout = 10000;
    let loaderFinished = !loader, desktopWatchdog;
    let finishLoading, timedOut = false;
    const finished = loader ? new Promise(resolve => { finishLoading = resolve; }) : Promise.resolve();
    let mobileStarted = false, desktopStarted = false;
    let mobileReady, mobileLoaderStarted = false;
    let mobileIntroCleanup;

    function ease(t) {
        t = Math.max(0, Math.min(1, t));
        return t * t * t * (t * (6 * t - 15) + 10);
    }

    function startLoaderDots(canvas) {
        const ctx = canvas?.getContext?.('2d');
        if (!ctx) return;
        const width = canvas.width, height = canvas.height;
        const image = ctx.createImageData(width, height);
        image.data.fill(156);
        const start = performance.now() + 460;
        const cycle = 2080;
        const positions = [-13.5, 0, 13.5];
        const ramp = (from, to, time) => ease((time - from) / (to - from));
        let frame;

        function draw(now) {
            if (!loader.isConnected) return;
            const elapsed = now - start;
            if (elapsed >= 0) {
                const beat = elapsed % cycle;
                const gather = ramp(820, 1570, beat);
                const fade = ramp(1690, 2030, beat);
                const blend = 5.8 * ramp(820, 1120, beat) * (1 - ramp(1440, 1600, beat));
                const shapes = positions.map((position, index) => {
                    const offset = index * 160;
                    const appear = ramp(offset, offset + 300, beat);
                    const settle = ramp(offset + 270, offset + 450, beat);
                    return {
                        x: position * (1 - gather),
                        y: (1 - appear) * 1.4 - (appear - settle) * .55 - fade * 1.5,
                        radius: (3.15 * appear + .14 * (appear - settle) + (index === 1 ? .8 * gather : 0)) * (1 - fade)
                    };
                }).filter(dot => dot.radius > .03);
                const alpha = 255 * (1 - .86 * fade);
                for (let row = 0, pixel = 3; row < height; row++) {
                    const y = (row + .5 - height / 2) / 2;
                    for (let col = 0; col < width; col++, pixel += 4) {
                        const x = (col + .5 - width / 2) / 2;
                        let distance = Infinity;
                        for (const dot of shapes) {
                            const dx = x - dot.x, dy = y - dot.y;
                            const next = Math.sqrt(dx * dx + dy * dy) - dot.radius;
                            const overlap = blend ? Math.max(0, blend - Math.abs(next - distance)) : 0;
                            distance = Math.min(distance, next);
                            if (overlap) distance -= overlap * overlap / (4 * blend);
                        }
                        image.data[pixel] = alpha * Math.min(1, Math.max(0, .5 - distance * 2));
                    }
                }
                ctx.putImageData(image, 0, 0);
            }
            frame = requestAnimationFrame(draw);
        }

        frame = requestAnimationFrame(draw);
        return {
            finishCycle() {
                const elapsed = performance.now() - start;
                if (elapsed < 0 || elapsed % cycle >= 2030) return;
                return new Promise(resolve => setTimeout(resolve, 2030 - elapsed % cycle));
            },
            stop() { cancelAnimationFrame(frame); ctx.clearRect(0, 0, width, height); }
        };
    }

    function headingDelay() {
        const heading = document.querySelector('.hero-title')?.getBoundingClientRect?.();
        const curtain = loader.getBoundingClientRect?.();
        if (!heading || !curtain?.height) return mobile.matches ? 500 : 900;

        // Invert the curtain's ease-in-out curve at the height of the first line.
        const progress = Math.max(0, Math.min(1, (curtain.bottom - heading.top) / curtain.height));
        let low = 0, high = 1;
        for (let i = 0; i < 14; i++) {
            const t = (low + high) / 2;
            if (t * t * (3 - 2 * t) < progress) low = t;
            else high = t;
        }
        const t = (low + high) / 2;
        const u = 1 - t;
        const time = 3 * u * u * t * .42 + 3 * u * t * t * .58 + t * t * t;
        return Math.round(time * liftDuration);
    }

    function removeLoader() {
        loaderFinished = true;
        clearTimeout(desktopWatchdog);
        dots?.stop();
        loader?.remove();
        finishLoading?.();
    }

    function liftCurtain(startHeading) {
        if (loaderFinished) return false;
        if (reducedMotion.matches) {
            removeLoader();
            return true;
        }
        if (startHeading) startHeading(headingDelay());
        loaderFinished = true;
        clearTimeout(desktopWatchdog);
        dots?.stop();
        const remove = () => { clearTimeout(fallback); loader.remove(); finishLoading(); };
        loader.addEventListener('transitionend', event => {
            if (event.target === loader && event.propertyName === 'transform') remove();
        });
        const fallback = setTimeout(remove, liftDuration + 50);
        loader.classList.add('hide-loader');
        return true;
    }

    window.bookshelfLoader = {
        get active() { return !loaderFinished; },
        get timedOut() { return timedOut; },
        finished,
        logoReady,
        finishCycle: () => dots?.finishCycle(),
        liftCurtain
    };

    function load(src, type) {
        return new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = src;
            script.async = false;
            if (type) script.type = type;
            script.onload = resolve;
            script.onerror = () => reject(new Error(`Could not load ${src}`));
            document.body.appendChild(script);
        });
    }

    function prepareFirstScreen(desktop) {
        const images = Array.from(document.querySelectorAll('.page1 img, #loader img'));
        if (desktop) {
            const background = document.createElement('img');
            background.src = base + 'images/hero-background.webp';
            images.push(background);
        } else {
            // The room around the shelf comes with the first screen, not after it.
            for (const name of ['room-evening', 'room-evening-shelf']) {
                const light = document.createElement('img');
                light.src = `${base}images/${name}.webp`;
                images.push(light);
            }
        }
        return Promise.allSettled([document.fonts?.ready, ...images.map(img => img.decode?.())]);
    }

    function animateMobileText(delay) {
        const title = document.querySelector('.hero-title');
        if (!title?.animate) return;
        const lines = Array.from(title.querySelectorAll(':scope > span'));
        const originals = lines.map(line => line.textContent);
        const animations = [];
        const easing = 'cubic-bezier(.22,.8,.3,1)';
        let index = 0, cleaned = false;
        const animate = (element, keyframes, options) => {
            if (element) animations.push(element.animate(keyframes, { ...options, fill: 'backwards' }));
        };
        const cleanup = () => {
            if (cleaned) return;
            cleaned = true;
            animations.forEach(animation => animation.cancel());
            lines.forEach((line, i) => { line.textContent = originals[i]; });
        };
        try {
            lines.forEach((line, i) => {
                const fragment = document.createDocumentFragment();
                for (const letter of originals[i]) {
                    const char = document.createElement('span');
                    char.className = 'char';
                    char.textContent = letter === ' ' ? '\u00a0' : letter;
                    fragment.appendChild(char);
                }
                line.replaceChildren(fragment);
                for (const char of line.children) {
                    // Keep the gentle rise, with more time for each letter to settle.
                    animate(char, [
                        { opacity: 0, transform: 'translateY(28px)' },
                        { opacity: 1, transform: 'translateY(0)' }
                    ], { duration: 820, delay: delay + index++ * 30, easing });
                }
            });
            animate(document.querySelector('.tag-line'), [
                { transform: 'scaleX(0)', transformOrigin: 'left center' },
                { transform: 'scaleX(1)', transformOrigin: 'left center' }
            ], { duration: 1950, delay: 2300, easing });
            animate(document.querySelector('.tag-text'), [
                { opacity: 0, transform: 'translateX(20px)' },
                { opacity: 1, transform: 'translateX(0)' }
            ], { duration: 1850, delay: 2300, easing });
            // Return the heading to ordinary text when the entrance finishes.
            Promise.allSettled(animations.map(animation => animation.finished)).then(cleanup);
        } catch (error) {
            cleanup();
            console.error('Mobile text reveal could not start:', error);
        }
        return cleanup;
    }

    async function revealMobile(ready) {
        if (loaderFinished || mobileLoaderStarted) return;
        mobileLoaderStarted = true;
        const prepared = Promise.allSettled([
            ready, prepareFirstScreen(false), reducedMotion.matches ? null : logoReady
        ]);
        let deadline;
        await Promise.race([
            prepared.then(() => {
                if (mobile.matches && !loaderFinished) return dots?.finishCycle();
            }),
            new Promise(resolve => { deadline = setTimeout(resolve, startupTimeout); })
        ]);
        clearTimeout(deadline);
        mobileLoaderStarted = false;
        if (mobile.matches) liftCurtain(delay => { mobileIntroCleanup = animateMobileText(delay); });
    }

    async function startDesktop() {
        root.dataset.homeRuntime = 'desktop';
        if (!loaderFinished && desktopWatchdog == null) {
            desktopWatchdog = setTimeout(() => {
                desktopWatchdog = undefined;
                if (!mobile.matches) {
                    timedOut = true;
                    liftCurtain();
                }
            }, startupTimeout);
        }
        if (desktopStarted) return;
        desktopStarted = true;
        const firstScreen = prepareFirstScreen(true);
        try {
            // async=false preserves execution order while downloads overlap.
            await Promise.all([
                'https://unpkg.com/lenis@1.3.11/dist/lenis.min.js',
                'https://cdn.jsdelivr.net/npm/gsap@3/dist/gsap.min.js',
                'https://cdn.jsdelivr.net/npm/gsap@3/dist/ScrollTrigger.min.js',
                'https://unpkg.com/split-type'
            ].map(src => load(src)));
            await load(base + 'hero-intro.js?v=3');
            const intro = window.bookshelfIntro;
            intro?.hold(firstScreen);
            const bulb = load(base + 'bulb-physics.js');
            const core = load(base + 'script.js?v=6');
            const optional = (file, label) => load(base + file).catch(error => console.error(label, error));
            const sections = Promise.all([
                bulb, core,
                optional('creators-shelf.js?v=2', '[CreatorsBook]'),
                core.then(() => optional('home-cat.js?v=7', '[Cat]')),
                optional('grid-bg.js?v=3', '[Grid]'),
                optional('page-wheel.js?v=4', '[PageWheel]'),
                optional('page2-narrative.js', '[PageNarrative]')
            ]);
            const book = core.then(() => load(base + 'three.js?v=3', 'module')).catch(error => console.error('[Book3D]', error));
            intro?.hold(book);
            intro?.hold(sections);
            await sections;
        } catch (error) {
            await Promise.race([firstScreen, finished]);
            if (!mobile.matches && !loaderFinished) removeLoader();
            console.error('Desktop effects could not start:', error);
        }
    }

    function sync() {
        if (!mobile.matches) {
            mobileIntroCleanup?.();
            startDesktop();
            return;
        }
        root.dataset.homeRuntime = 'mobile';
        if (!mobileStarted) {
            mobileStarted = true;
            const pages = 'paperPages' in root.dataset
                ? load(base + 'feature-pages.js').catch(error => console.error('Paper pages could not load:', error)) : undefined;
            load(base + 'home-cat.js?v=7').catch(() => { /* The ordinary cat stays on the shelf. */ });
            mobileReady = Promise.resolve(pages).then(() => load(base + 'mobile-home.js?v=2')).catch(error => console.error('Mobile interactions could not start:', error));
        }
        revealMobile(mobileReady);
    }

    mobile.addEventListener('change', sync);
    sync();
})();
