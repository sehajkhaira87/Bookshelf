const uploadForm = document.getElementById('uploadForm');

if (uploadForm) {
    const input = document.getElementById('fileInput');
    const dropZone = document.getElementById('dropZone');
    const submit = document.getElementById('submitBtn');
    const { branch, semester } = uploadForm.elements;
    function syncSemester() {
        const appliedScience = branch.value === 'as';
        semester.closest('.picker-field').hidden = appliedScience;
        semester.disabled = appliedScience;
        if (appliedScience) semester.value = '';
        semester.dispatchEvent(new Event('change', { bubbles: true }));
    }
    branch.addEventListener('change', syncSemester);
    syncSemester();
    input.addEventListener('change', () => {
        const file = input.files[0];
        document.getElementById('fileName').textContent = file ? file.name : 'Choose a file or drag it here';
        document.getElementById('fileSize').textContent = file
            ? `${Math.max(1, Math.round(file.size / 1024)).toLocaleString()} KB`
            : 'PDF, Word, PowerPoint or image · up to 50 MB';
    });
    dropZone.addEventListener('dragover', event => {
        event.preventDefault();
        dropZone.classList.add('drag-over');
    });
    dropZone.addEventListener('dragleave', () => dropZone.classList.remove('drag-over'));
    dropZone.addEventListener('drop', event => {
        event.preventDefault();
        dropZone.classList.remove('drag-over');
        if (event.dataTransfer.files.length) {
            const selected = new DataTransfer();
            selected.items.add(event.dataTransfer.files[0]);
            input.files = selected.files;
            input.dispatchEvent(new Event('change'));
        }
    });
    uploadForm.addEventListener('submit', () => {
        submit.disabled = true;
        submit.textContent = 'Publishing…';
    });
    window.addEventListener('pageshow', () => {
        submit.disabled = false;
        submit.textContent = 'Publish resource';
        input.dispatchEvent(new Event('change'));
        syncSemester();
    });
}

const filters = document.getElementById('resourceFilters');
if (filters) {
    const search = document.getElementById('resourceSearch');
    const selects = [...filters.querySelectorAll('[data-filter]')];
    const rows = [...document.querySelectorAll('#resourceTable tbody tr')];
    const rowText = rows.map(row => [...row.cells].slice(0, 3).map(cell => cell.textContent).join(' ').toLowerCase());
    const count = document.getElementById('resourceCount');
    const empty = document.getElementById('resourceFilterEmpty');
    function filterResources() {
        const query = search.value.trim().toLowerCase();
        let visible = 0;
        rows.forEach((row, index) => {
            row.hidden = !rowText[index].includes(query)
                || selects.some(select => select.value && select.value !== row.dataset[select.dataset.filter]);
            if (!row.hidden) visible++;
        });
        count.textContent = `${visible} resource${visible === 1 ? '' : 's'}`;
        if (empty) empty.hidden = visible > 0;
    }
    search.addEventListener('input', filterResources);
    selects.forEach(select => select.addEventListener('change', filterResources));
    document.getElementById('resourceTable')?.addEventListener('submit', event => {
        if (event.defaultPrevented) return;
        const form = event.target;
        const action = new URL(form.action);
        const filterValues = [['resource_q', search.value.trim()],
            ...selects.map(select => [select.dataset.filter, select.value])];
        for (const [name, value] of filterValues) {
            if (value) action.searchParams.set(name, value);
            else action.searchParams.delete(name);
        }
        form.action = action;
    });
    filterResources();
}
