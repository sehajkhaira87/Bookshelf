// Prepare after the catalogue paints, so clicking does not pay worker startup.
let viewer;
let pending;
let sharedWorker;
let leaving = false;

async function prepare() {
    if (viewer) return viewer;
    if (pending) return pending;
    pending = createViewer().catch(error => { pending = null; throw error; });
    return pending;
}

async function createViewer() {
    const [,,, pdfjsLib] = await Promise.all([
        import('./vendor/lucide.min.js'),
        import('./genie-motion.js'),
        import('./pyq-preview.js?v=2'),
        import('./vendor/pdfjs/pdf.mjs'),
    ]);
    if (leaving) return;
    const assetBase = new URL('./vendor/pdfjs/', import.meta.url).href;
    pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.mjs', assetBase).href;
    sharedWorker = new pdfjsLib.PDFWorker();
    // Worker initialization can overlap the opening animation and PDF transfer.
    sharedWorker.promise.catch(() => {});
    viewer = window.BookshelfPyqPreview.create({
        pdfjsLib, assetBase, duration: 620,
        pdfOptions: { disableRange: true, worker: sharedWorker },
    });
    return viewer;
}

// Register before the component's delegated click handler. Prewarmed instances
// handle their own clicks; the very first click joins any preparation in flight.
document.addEventListener('click', async event => {
    const button = event.target instanceof Element && event.target.closest('[data-pyq-preview]');
    if (!button || viewer || button.disabled) return;
    event.preventDefault();
    const actions = button.closest('.bpq-actions');
    const previousError = actions.nextElementSibling;
    if (previousError?.classList.contains('bpq-load-error')) previousError.remove();
    button.setAttribute('aria-busy', 'true');
    try {
        const ready = await prepare();
        if (!leaving && ready) await ready.open(button);
    } catch (_) {
        const message = document.createElement('p');
        message.className = 'bpq-load-error';
        message.setAttribute('role', 'status');
        message.textContent = 'Preview could not start. Please try again or use Open PDF.';
        actions.after(message);
    } finally {
        button.removeAttribute('aria-busy');
    }
});

const warm = () => prepare().catch(() => {});
document.addEventListener('pointerover', event => {
    if (event.target instanceof Element && event.target.closest('[data-pyq-preview]')) warm();
}, { passive: true });
document.addEventListener('focusin', event => {
    if (event.target instanceof Element && event.target.closest('[data-pyq-preview]')) warm();
});
const afterLoad = () => {
    if (!document.querySelector('[data-pyq-preview]:enabled')) return;
    // Preserve data on metered/slow connections; intent still prepares the viewer.
    const connection = navigator.connection;
    if (connection?.saveData || /(^|-)2g$/.test(connection?.effectiveType || '')) return;
    if ('requestIdleCallback' in window) requestIdleCallback(warm, { timeout: 1800 });
    else setTimeout(warm, 350);
};
if (document.readyState === 'complete') afterLoad();
else window.addEventListener('load', afterLoad, { once: true });

window.addEventListener('pagehide', event => {
    // Keep the instance usable when returning through the browser's page cache.
    if (!event.persisted) {
        leaving = true;
        viewer?.destroy();
        sharedWorker?.destroy();
    }
});
