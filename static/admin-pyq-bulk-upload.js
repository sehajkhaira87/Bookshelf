(() => {
    const pageRoot = document.getElementById('bulk-pyq');
    const byId = name => document.getElementById('bulk-' + name);
    const folder = byId('folder');
    const review = byId('review');
    const message = byId('message');
    const fallback = byId('fallback');
    const start = byId('start');
    const pause = byId('pause');
    const search = byId('search');
    const filter = byId('filter');
    const previous = byId('prev');
    const next = byId('next');
    const maxBytes = Number(pageRoot.dataset.maxBytes);
    const maxYear = Number(pageRoot.dataset.maxYear);
    const perPage = 50;
    let papers = [];
    let visibleRows = new Map();
    let page = 1;
    let running = false;
    let pauseRequested = false;

    function parseCsv(text) {
        const records = [];
        let row = [];
        let cell = '';
        let quoted = false;
        let afterQuote = false;

        function endCell() {
            row.push(cell);
            cell = '';
            afterQuote = false;
        }

        function endRow() {
            endCell();
            if (row.some(value => value.trim())) records.push(row);
            row = [];
        }

        for (let i = 0; i < text.length; i++) {
            const character = text[i];
            if (quoted) {
                if (character === '"' && text[i + 1] === '"') {
                    cell += character;
                    i++;
                } else if (character === '"') {
                    quoted = false;
                    afterQuote = true;
                } else {
                    cell += character;
                }
            } else if (character === ',') {
                endCell();
            } else if (character === '\n' || character === '\r') {
                endRow();
                if (character === '\r' && text[i + 1] === '\n') i++;
            } else if (character === '"' && !cell && !afterQuote) {
                quoted = true;
            } else if (character === '"' || afterQuote) {
                throw new Error('The download report contains an invalid CSV field.');
            } else {
                cell += character;
            }
        }
        if (quoted) throw new Error('The download report contains an unclosed quoted field.');
        endRow();
        return records;
    }

    function readPapers(report, files) {
        const [header, ...rows] = parseCsv(report.replace(/^\ufeff/, ''));
        if (!header || !rows.length) throw new Error('The download report has no paper rows.');
        const fields = header.map(value => value.trim().toLowerCase());
        const required = ['title', 'name', 'year', 'status', 'file'];
        if (new Set(fields).size !== fields.length || required.some(field => !fields.includes(field))) {
            throw new Error('The report must have title, name, year, status, and file columns.');
        }
        const [codeIndex, nameIndex, yearIndex, statusIndex, pathIndex] = required.map(field => fields.indexOf(field));
        return rows.map((row, index) => {
            if (row.length !== fields.length) throw new Error('CSV record ' + (index + 2) + ' has the wrong number of fields.');
            const path = row[pathIndex].trim().replaceAll('\\', '/');
            const downloaded = row[statusIndex].trim().toLowerCase() === 'downloaded';
            return {
                path, code: row[codeIndex].trim(), name: row[nameIndex].trim(), year: row[yearIndex].trim(),
                file: downloaded ? files.get(path) : undefined,
                downloaded, result: null,
            };
        });
    }

    function paperIssue(paper) {
        if (!paper.downloaded) return 'Unavailable in the download report.';
        if (!paper.file) return 'PDF is missing from the selected folder.';
        if (!/\.pdf$/i.test(paper.file.name) || !paper.file.size) return 'Choose a non-empty PDF.';
        if (paper.file.size > maxBytes) return 'PDF exceeds the 50 MB limit.';
        const code = paper.code.trim();
        const name = paper.name.trim();
        if (!code || code.length > 100) return 'Enter a subject code (up to 100 characters).';
        if ((!name && !fallback.checked) || name.length > 255) return 'Enter a subject name (up to 255 characters).';
        const year = paper.year.trim();
        if (!/^\d{4}$/.test(year) || Number(year) < 1900 || Number(year) > maxYear) {
            return 'Enter a year between 1900 and ' + maxYear + '.';
        }
        return '';
    }

    function stateOf(paper) {
        const status = paper.result?.status;
        if (status === 'uploaded' || status === 'duplicate') return status;
        return paperIssue(paper) ? 'review' : status || 'ready';
    }

    function setMessage(text, error = false) {
        message.textContent = text;
        message.dataset.error = String(error);
        message.hidden = !text;
    }

    function updateCounts() {
        const counts = {ready: 0, review: 0, uploaded: 0, duplicate: 0, failed: 0};
        for (const paper of papers) counts[stateOf(paper)]++;
        byId('counts').textContent = [
            counts.ready + ' ready', counts.review + ' need review', counts.uploaded + ' uploaded',
            counts.duplicate + ' already in catalogue', counts.failed + ' failed',
        ].join(' · ');
        start.disabled = running || counts.ready + counts.failed === 0;
        start.textContent = counts.ready
            ? 'Upload ' + (counts.ready + counts.failed).toLocaleString() + (counts.failed ? ' ready and failed' : ' ready') + ' PDFs'
            : counts.failed ? 'Retry ' + counts.failed.toLocaleString() + ' failed PDFs' : 'Upload ready papers';
    }

    function updateRowStatus(paper, cell) {
        if (!cell) return;
        const state = stateOf(paper);
        cell.dataset.state = state;
        cell.textContent = (state === 'review' ? paperIssue(paper) : paper.result?.message) ||
            (paper.name.trim() ? 'Ready' : 'Ready with “Name unavailable”');
    }

    function render() {
        const query = search.value.trim().toLowerCase();
        const matching = papers.filter(paper => {
            const state = stateOf(paper);
            const show = filter.value === 'all' || filter.value === state ||
                (filter.value === 'finished' && (state === 'uploaded' || state === 'duplicate'));
            return show && (!query || [paper.code, paper.name, paper.year, paper.path]
                .some(value => value.toLowerCase().includes(query)));
        });
        const pages = Math.max(1, Math.ceil(matching.length / perPage));
        page = Math.min(page, pages);
        const first = (page - 1) * perPage;
        const batch = document.createDocumentFragment();
        visibleRows = new Map();
        for (const paper of matching.slice(first, first + perPage)) {
            const row = byId('row').content.firstElementChild.cloneNode(true);
            row.querySelector('.bulk-path').textContent = paper.path || 'No PDF';
            const status = row.querySelector('.bulk-row-status');
            visibleRows.set(paper, status);
            updateRowStatus(paper, status);
            for (const field of row.querySelectorAll('input')) {
                field.value = paper[field.name];
                field.disabled = running || !paper.file || ['uploaded', 'duplicate'].includes(paper.result?.status);
                field.addEventListener('input', () => {
                    paper[field.name] = field.value;
                    paper.result = null;
                    updateRowStatus(paper, status);
                    updateCounts();
                });
            }
            batch.append(row);
        }
        byId('rows').replaceChildren(batch);
        byId('page').textContent = matching.length
            ? (first + 1) + '–' + Math.min(first + perPage, matching.length) + ' of ' + matching.length.toLocaleString() + ' papers'
            : '0 papers';
        byId('empty').hidden = matching.length > 0;
        previous.disabled = page <= 1;
        next.disabled = page >= pages;
        updateCounts();
    }

    folder.addEventListener('change', async () => {
        if (!folder.files.length) return;
        folder.disabled = true;
        fallback.checked = false;
        search.value = '';
        filter.value = 'all';
        page = 1;
        review.hidden = true;
        byId('progress').hidden = true;
        setMessage('Reading the download report…');
        try {
            const files = new Map(Array.from(folder.files, file => [
                file.webkitRelativePath.split('/').slice(1).join('/'), file,
            ]));
            const report = files.get('download_report.csv');
            if (!report) throw new Error('Select the export folder containing download_report.csv.');
            papers = readPapers(await report.text(), files);
            review.hidden = false;
            setMessage('Loaded ' + report.webkitRelativePath.split('/')[0] + '.');
            render();
        } catch (error) {
            papers = [];
            setMessage(error.message || 'Could not read this export folder.', true);
        } finally {
            folder.value = '';
            folder.disabled = false;
        }
    });

    function resetPage() {
        page = 1;
        render();
    }

    search.addEventListener('input', resetPage);
    filter.addEventListener('change', resetPage);
    fallback.addEventListener('change', resetPage);
    previous.addEventListener('click', () => { page--; render(); });
    next.addEventListener('click', () => { page++; render(); });

    async function sendPaper(paper) {
        const form = new FormData();
        form.set('_csrf_token', byId('csrf').value);
        form.set('subject_code', paper.code.trim());
        form.set('subject_name', paper.name.trim() || 'Name unavailable');
        form.set('year', paper.year.trim());
        form.set('file_upload', paper.file, paper.file.name);
        const response = await fetch(pageRoot.dataset.uploadUrl, {
            method: 'POST', body: form, redirect: 'manual', headers: {Accept: 'application/json'},
        });
        if (response.type === 'opaqueredirect' || [400, 401, 403].includes(response.status)) {
            return {status: 'failed', message: 'Sign in again and reload this page to continue.', stop: true};
        }
        const json = response.headers.get('Content-Type')?.includes('application/json') ? await response.json() : {};
        if (response.ok && json.status === 'uploaded') return {status: 'uploaded', message: 'Uploaded'};
        if (response.ok && json.status === 'duplicate') return {status: 'duplicate', message: 'Already in the catalogue'};
        if (response.status === 413) return {status: 'failed', message: 'The server rejected this PDF’s size.'};
        return {
            status: 'failed', message: json.error || 'Bookshelf did not confirm this upload.',
            stop: response.status !== 422,
        };
    }

    pause.addEventListener('click', () => {
        pauseRequested = true;
        pause.disabled = true;
        setMessage('Pausing after the current PDF.');
    });

    start.addEventListener('click', async () => {
        if (running) return;
        const queue = papers.filter(paper => ['ready', 'failed'].includes(stateOf(paper)));
        if (!queue.length) return;
        // Prefer supplied subject names when two report rows contain the same PDF.
        if (fallback.checked) queue.sort((left, right) => Number(!left.name.trim()) - Number(!right.name.trim()));
        running = true;
        pauseRequested = false;
        folder.disabled = fallback.disabled = true;
        pause.hidden = pause.disabled = false;
        setMessage('Uploading to the exam paper catalogue.');
        const progress = byId('progress-bar');
        const progressText = byId('progress-text');
        byId('progress').hidden = false;
        progress.max = queue.length;
        progress.value = 0;
        render();
        let processed = 0;
        let stopReason = '';
        try {
            for (const paper of queue) {
                if (pauseRequested) break;
                progressText.textContent = (processed + 1) + ' of ' + queue.length + ' · ' + paper.file.name;
                try {
                    paper.result = await sendPaper(paper);
                } catch (_) {
                    paper.result = {status: 'failed', message: 'Connection interrupted. Retry this PDF.', stop: true};
                }
                progress.value = ++processed;
                updateRowStatus(paper, visibleRows.get(paper));
                updateCounts();
                if (paper.result.stop) {
                    stopReason = paper.result.message;
                    break;
                }
            }
        } finally {
            running = false;
            folder.disabled = fallback.disabled = false;
            pause.hidden = true;
            progressText.textContent = processed + ' of ' + queue.length + ' PDFs processed in this run.';
            setMessage(stopReason || (pauseRequested && processed < queue.length ? 'Upload paused.' : 'Upload run finished.'), !!stopReason);
            render();
        }
    });

    window.addEventListener('beforeunload', event => {
        if (running) {
            event.preventDefault();
            event.returnValue = true;
        }
    });
})();
