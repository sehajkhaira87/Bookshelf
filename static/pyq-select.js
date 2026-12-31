// Select papers on the PYQ page and save them as one ZIP or as separate PDFs.
// Each file comes from its normal download link and any ZIP is packed in the browser,
// so a large selection never holds a server worker for the whole download.
(() => {
    const STORAGE_KEY = 'bookshelf-pyq-selection';
    const MAX_PAPERS = 200;
    const MAX_BYTES = 1024 * 1024 * 1024;
    const PARALLEL = 2; // Leave server workers free for other students.
    const SAVE_GAP = 350; // Browsers can drop files that are saved in one burst.

    const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
        for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? (value >>> 1) ^ 0xEDB88320 : value >>> 1;
        return value;
    });

    function crc32(bytes) {
        let crc = 0xFFFFFFFF;
        for (let index = 0; index < bytes.length; index += 1) {
            crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[index]) & 0xFF];
        }
        return (crc ^ 0xFFFFFFFF) >>> 0;
    }

    // PDFs are already compressed, so the archive stores them unchanged.
    function buildZip(files, now = new Date()) {
        const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
        const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
        const body = [], directory = [];
        let offset = 0, directorySize = 0;
        for (const { name, blob, crc } of files) {
            const encodedName = new TextEncoder().encode(name);
            // These 26 bytes are identical in the local and central headers.
            const shared = new DataView(new ArrayBuffer(26));
            shared.setUint16(0, 20, true);
            shared.setUint16(2, 0x0800, true); // UTF-8 filenames
            shared.setUint16(6, time, true);
            shared.setUint16(8, date, true);
            shared.setUint32(10, crc, true);
            shared.setUint32(14, blob.size, true);
            shared.setUint32(18, blob.size, true);
            shared.setUint16(22, encodedName.length, true);

            const local = new DataView(new ArrayBuffer(4));
            local.setUint32(0, 0x04034B50, true);
            body.push(local, shared, encodedName, blob);

            const central = new DataView(new ArrayBuffer(6));
            central.setUint32(0, 0x02014B50, true);
            central.setUint16(4, 20, true);
            const location = new DataView(new ArrayBuffer(14));
            location.setUint32(10, offset, true);
            directory.push(central, shared, location, encodedName);

            offset += 30 + encodedName.length + blob.size;
            directorySize += 46 + encodedName.length;
        }
        const end = new DataView(new ArrayBuffer(22));
        end.setUint32(0, 0x06054B50, true);
        end.setUint16(8, files.length, true);
        end.setUint16(10, files.length, true);
        end.setUint32(12, directorySize, true);
        end.setUint32(16, offset, true);
        return new Blob([...body, ...directory, end], { type: 'application/zip' });
    }

    function safeName(name) {
        return name.replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, ' ').replace(/\s+/g, ' ').trim()
            .slice(0, 150).replace(/[. ]+$/, '') || 'Paper';
    }

    // Windows treats names that differ only by letter case as the same file.
    function uniqueNames(names) {
        const used = new Set();
        return names.map(original => {
            const base = safeName(original);
            let name = `${base}.pdf`;
            for (let copy = 2; used.has(name.toLowerCase()); copy += 1) name = `${base} (${copy}).pdf`;
            used.add(name.toLowerCase());
            return name;
        });
    }

    const toggle = document.querySelector('[data-select-toggle]');
    const tray = document.querySelector('[data-select-tray]');
    if (!tray) return;
    const page = document.body;
    const boxes = [...document.querySelectorAll('[data-paper-select]')];
    const status = tray.querySelector('[data-select-status]');
    const note = tray.querySelector('[data-select-note]');
    const meter = tray.querySelector('progress');
    const pageButton = tray.querySelector('[data-select-page]');
    const downloadButton = tray.querySelector('[data-select-download]');
    const separateButton = tray.querySelector('[data-select-separate]');
    const closeButton = tray.querySelector('[data-select-close]');

    let active = false;
    let selected = new Map();
    let running = null;

    const plural = count => `${count} ${count === 1 ? 'paper' : 'papers'}`;
    const totalBytes = () => [...selected.values()].reduce((sum, paper) => sum + paper.size, 0);
    const formatSize = bytes => bytes < 1024 * 1024
        ? `${Math.max(1, Math.round(bytes / 1024))} KB`
        : `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;

    // The selection follows the student through pages and searches in this tab.
    function restore() {
        try {
            const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY));
            active = Boolean(saved?.active);
            selected = new Map(saved?.papers || []);
        } catch (_) {
            active = false;
            selected = new Map();
        }
    }

    function save() {
        try {
            if (active) sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ active, papers: [...selected] }));
            else sessionStorage.removeItem(STORAGE_KEY);
        } catch (_) { /* The current page still works without session storage. */ }
    }

    function render() {
        page.classList.toggle('is-selecting', active);
        tray.hidden = !active;
        if (toggle) {
            toggle.hidden = !boxes.length;
            toggle.disabled = Boolean(running);
            toggle.textContent = active ? 'Cancel' : 'Select papers';
        }
        for (const box of boxes) {
            box.checked = active && selected.has(box.value);
            box.disabled = Boolean(running);
            box.closest('.paper-card').classList.toggle('is-selected', box.checked);
        }
        meter.hidden = !running;
        pageButton.hidden = Boolean(running) || !boxes.length;
        pageButton.textContent = boxes.every(box => selected.has(box.value)) ? 'Deselect page' : 'Select page';
        separateButton.hidden = Boolean(running) || selected.size < 2;
        downloadButton.hidden = Boolean(running);
        downloadButton.disabled = !selected.size;
        downloadButton.textContent = selected.size > 1 ? 'Download ZIP' : 'Download';
        closeButton.setAttribute('aria-label', running ? 'Cancel download' : 'Cancel selection');
        if (!running) {
            status.textContent = selected.size
                ? `${plural(selected.size)} selected · ${formatSize(totalBytes())}` : 'No papers selected';
        }
    }

    function say(message = '') {
        note.textContent = message;
        note.hidden = !message;
    }

    function add(box) {
        const size = Number(box.dataset.size) || 0;
        if (selected.has(box.value)) return true;
        if (selected.size >= MAX_PAPERS || totalBytes() + size > MAX_BYTES) {
            say(`You can download up to ${MAX_PAPERS} papers or 1 GB at once.`);
            return false;
        }
        selected.set(box.value, { url: box.dataset.url, name: box.dataset.name, size });
        return true;
    }

    function change(update) {
        say();
        update();
        save();
        render();
    }

    function leave() {
        change(() => { active = false; selected.clear(); });
    }

    function saveFile(blob, name) {
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = name;
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    }

    async function fetchPaper(url, signal) {
        const response = await fetch(url, { signal, credentials: 'same-origin' });
        if (!response.ok || !response.headers.get('Content-Type')?.startsWith('application/pdf')) {
            throw new Error('The paper is unavailable.');
        }
        const bytes = new Uint8Array(await response.arrayBuffer());
        return { blob: new Blob([bytes], { type: 'application/pdf' }), crc: crc32(bytes) };
    }

    async function download(asZip) {
        if (running || !selected.size) return;
        const controller = running = new AbortController();
        const papers = [...selected];
        const names = uniqueNames(papers.map(([, paper]) => paper.name));
        const files = new Array(papers.length);
        let next = 0, finished = 0, saved = 0;
        let saving = Promise.resolve();
        const progress = () => {
            status.textContent = `Downloading ${finished} of ${papers.length}`;
            meter.max = papers.length;
            meter.value = finished;
        };
        const savePdf = async (index, file) => {
            if (controller.signal.aborted) return;
            saveFile(file.blob, names[index]);
            selected.delete(papers[index][0]);
            saved += 1;
            if (papers.length > 1) await new Promise(resolve => setTimeout(resolve, SAVE_GAP));
        };
        say(!asZip && papers.length > 1 ? 'If your browser asks, allow multiple downloads.' : '');
        render();
        progress();

        const worker = async () => {
            while (next < papers.length && !controller.signal.aborted) {
                const index = next++;
                try {
                    const file = await fetchPaper(papers[index][1].url, controller.signal);
                    if (asZip) files[index] = { ...file, name: names[index] };
                    else await (saving = saving.then(() => savePdf(index, file)));
                } catch (_) { /* The paper stays selected for another attempt. */ }
                if (controller.signal.aborted) return;
                finished += 1;
                progress();
            }
        };

        let message;
        try {
            await Promise.all(Array.from({ length: PARALLEL }, worker));
            if (controller.signal.aborted) {
                message = saved ? `Download cancelled after ${plural(saved)}. The rest are still selected.`
                    : 'Download cancelled. Your selection is still here.';
            } else {
                const ready = files.filter(Boolean);
                if (ready.length) {
                    saveFile(buildZip(ready), `Bookshelf PYQs - ${plural(ready.length)}.zip`);
                    papers.forEach(([id], index) => { if (files[index]) selected.delete(id); });
                    saved = ready.length;
                }
                const failed = papers.length - saved;
                message = saved ? `${plural(saved)} downloaded.` : '';
                if (failed) message += ` ${plural(failed)} could not be downloaded. Please try again.`;
                else if (!asZip && saved > 1) message += ' Any missing? Allow multiple downloads for this site.';
            }
        } catch (_) {
            message = 'The download could not be prepared. Try selecting fewer papers.';
        } finally {
            running = null;
            save();
            render();
            say(message.trim());
        }
    }

    toggle?.addEventListener('click', () => {
        if (active) leave();
        else change(() => { active = true; });
    });
    closeButton.addEventListener('click', () => {
        if (running) {
            running.abort();
            return;
        }
        leave();
        toggle?.focus();
    });
    pageButton.addEventListener('click', () => change(() => {
        if (boxes.every(box => selected.has(box.value))) boxes.forEach(box => selected.delete(box.value));
        else boxes.every(add);
    }));
    downloadButton.addEventListener('click', () => download(selected.size > 1));
    separateButton.addEventListener('click', () => download(false));

    for (const box of boxes) {
        box.addEventListener('change', () => change(() => {
            if (box.checked) add(box);
            else selected.delete(box.value);
        }));
        // The whole card is a target while selecting; its links keep working.
        box.closest('.paper-card').addEventListener('click', event => {
            if (!active || running || event.target.closest('a, button, label, input')) return;
            if (String(window.getSelection())) return;
            box.click();
        });
    }

    window.addEventListener('beforeunload', event => {
        if (running) event.preventDefault();
    });
    // The browser can bring back an older copy of the page after Back.
    window.addEventListener('pageshow', event => {
        if (event.persisted && !running) {
            restore();
            render();
        }
    });

    restore();
    render();
})();
