document.addEventListener('DOMContentLoaded', () => {
    const stateStart = document.getElementById('state-start');
    const stateOptions = document.getElementById('state-options');
    const stateForm = document.getElementById('state-form');
    const panel = document.querySelector('.upload-panel');
    const form = document.getElementById('metadata-form');
    if (!form) return;
    const startBtn = document.querySelector('.big-contribute-btn');
    const cancelOptionsBtn = document.getElementById('btn-cancel-options');
    const btnCamera = document.getElementById('btn-camera');
    const btnUpload = document.getElementById('btn-upload');
    const btnCancelFile = document.getElementById('btn-cancel-file');
    const nativeUpload = document.getElementById('native-upload');
    const nativeCamera = document.getElementById('native-camera');
    const fileNameDisplay = document.getElementById('file-name-display');
    const photoOrder = document.getElementById('selected-photo-order');
    const feedback = document.getElementById('upload-feedback');
    const progressContainer = document.getElementById('upload-progress-container');
    const progress = document.getElementById('upload-progress');
    const progressLabel = document.getElementById('upload-progress-label');
    const submitBtn = form.querySelector('[type="submit"]');
    const submitLabel = submitBtn.textContent;
    const subjectInput = form.elements.namedItem('subject');
    const titleInput = form.elements.namedItem('title');
    const configuredMaxBytes = Number(form.dataset.maxBytes);
    const maxBytes = Number.isFinite(configuredMaxBytes) && configuredMaxBytes > 0
        ? configuredMaxBytes : 50 * 1024 * 1024;
    const maxPhotos = Number(form.dataset.maxPhotos);
    const allowedTypes = new Set([
        'application/pdf', 'application/x-pdf', 'image/jpeg', 'image/jpg',
        'image/pjpeg', 'image/png', 'image/webp', 'application/octet-stream',
    ]);
    let selectedInput = null;
    let uploading = false;

    const showState = (state) => {
        [stateStart, stateOptions, stateForm].forEach((element) => {
            element.classList.toggle('hidden', element !== state);
        });
    };

    const showFeedback = (message, kind = 'error') => {
        feedback.textContent = message;
        feedback.classList.remove('hidden', 'feedback-error', 'feedback-success');
        feedback.classList.add(`feedback-${kind}`);
        feedback.setAttribute('role', kind === 'error' ? 'alert' : 'status');
        feedback.setAttribute('aria-live', kind === 'error' ? 'assertive' : 'polite');
    };

    const clearFeedback = () => {
        feedback.textContent = '';
        feedback.classList.add('hidden');
    };

    const clearSelection = () => {
        [nativeUpload, nativeCamera].forEach((input) => {
            input.value = '';
            input.disabled = true;
            input.required = false;
        });
        selectedInput = null;
        fileNameDisplay.textContent = '';
        fileNameDisplay.removeAttribute('title');
        photoOrder.replaceChildren();
        photoOrder.classList.add('hidden');
    };

    const validationMessage = (input) => {
        if (!input || input.files.length === 0) {
            return 'Choose one PDF or one or more photos to contribute.';
        }
        if (input.files.length > maxPhotos) {
            return `Choose at most ${maxPhotos} photos per contribution.`;
        }
        let totalBytes = 0;
        for (const file of input.files) {
            const extension = file.name.split('.').pop().toLowerCase();
            const isPhoto = ['jpg', 'jpeg', 'png', 'webp'].includes(extension);
            const isPdf = input !== nativeCamera && extension === 'pdf';
            if ((!isPhoto && !isPdf) || (file.type && !allowedTypes.has(file.type))) {
                return input === nativeCamera
                    ? 'Choose a JPG, PNG, or WEBP photo. For other camera formats, save a supported copy first.'
                    : 'Choose a PDF or JPG, PNG, or WEBP photos.';
            }
            if (isPdf && input.files.length > 1) {
                return 'Choose one PDF by itself or select only photos to combine into a PDF.';
            }
            if (file.size === 0) return 'A selected file is empty.';
            totalBytes += file.size;
        }
        if (totalBytes > maxBytes) return `Selected files must total ${Math.round(maxBytes / (1024 * 1024))} MB or less.`;
        return '';
    };

    const openPicker = (input) => {
        if (uploading) return;
        clearFeedback();
        const inactiveInput = input === nativeUpload ? nativeCamera : nativeUpload;
        inactiveInput.value = '';
        inactiveInput.disabled = true;
        inactiveInput.required = false;
        input.disabled = false;
        input.required = true;
        input.click();
    };

    const metadataForm = document.getElementById('metadata-form');
    const branchSelect = metadataForm.elements.branch;
    const semesterSelect = metadataForm.elements.semester;
    const semesterField = semesterSelect.closest('.picker-field');

    function updateSemesters() {
        const previousSemester = semesterSelect.value;
        const branch = branchSelect.value;
        const appliedScience = branch === 'as';
        const semesters = [3, 4, 5, 6, 7, 8];
        const placeholder = new Option(branch ? 'Semester...' : 'Select a branch first...', '');
        placeholder.disabled = true;
        const options = branch && !appliedScience ? semesters.map(value => new Option('Semester ' + value, String(value))) : [];
        semesterSelect.replaceChildren(placeholder, ...options);
        semesterField.hidden = appliedScience;
        semesterSelect.disabled = !branch || appliedScience;
        semesterSelect.value = !semesterSelect.disabled && semesters.includes(Number(previousSemester)) ? previousSemester : '';
        semesterSelect.dispatchEvent(new Event('change', { bubbles: true }));
    }

    branchSelect.addEventListener('change', updateSemesters);
    metadataForm.addEventListener('reset', () => queueMicrotask(updateSemesters));
    window.addEventListener('pageshow', updateSemesters);
    updateSemesters();

    startBtn.addEventListener('click', () => {
        if (uploading) return;
        clearFeedback();
        showState(stateOptions);
        btnUpload.focus();
    });

    cancelOptionsBtn.addEventListener('click', () => {
        if (uploading) return;
        clearSelection();
        clearFeedback();
        showState(stateStart);
        startBtn.focus();
    });

    btnUpload.addEventListener('click', () => openPicker(nativeUpload));
    btnCamera.addEventListener('click', () => openPicker(nativeCamera));

    const handleFileSelect = (event) => {
        if (uploading || event.target.files.length === 0) return;
        const message = validationMessage(event.target);
        if (message) {
            clearSelection();
            showFeedback(message);
            showState(stateOptions);
            btnUpload.focus();
            return;
        }
        selectedInput = event.target;
        const inactiveInput = selectedInput === nativeUpload ? nativeCamera : nativeUpload;
        inactiveInput.value = '';
        inactiveInput.disabled = true;
        inactiveInput.required = false;
        selectedInput.disabled = false;
        selectedInput.required = true;
        const files = Array.from(selectedInput.files);
        const multiple = files.length > 1;
        fileNameDisplay.textContent = multiple ? `${files.length} photos in PDF page order` : files[0].name;
        fileNameDisplay.title = fileNameDisplay.textContent;
        photoOrder.replaceChildren();
        photoOrder.classList.toggle('hidden', !multiple);
        if (multiple) {
            for (const file of files) {
                const item = document.createElement('li');
                item.textContent = file.name;
                photoOrder.append(item);
            }
        }
        clearFeedback();
        showState(stateForm);
        titleInput.focus();
    };

    nativeUpload.addEventListener('change', handleFileSelect);
    nativeCamera.addEventListener('change', handleFileSelect);

    btnCancelFile.addEventListener('click', () => {
        if (uploading) return;
        clearSelection();
        clearFeedback();
        showState(stateOptions);
        btnUpload.focus();
    });

    titleInput.addEventListener('input', () => titleInput.setCustomValidity(''));
    subjectInput.addEventListener('input', () => subjectInput.setCustomValidity(''));

    form.addEventListener('submit', (event) => {
        event.preventDefault();
        if (uploading) return;
        const fileError = validationMessage(selectedInput);
        if (fileError) {
            showFeedback(fileError);
            if (!selectedInput) showState(stateOptions);
            return;
        }
        subjectInput.setCustomValidity(subjectInput.value.trim()
            ? '' : 'Enter a subject for this document.');
        titleInput.setCustomValidity(titleInput.value.trim() ? '' : 'Enter a document title.');
        if (!form.reportValidity()) return;

        const data = new FormData(form);
        data.delete('file');
        for (const file of selectedInput.files) data.append('file', file);
        data.set('subject', subjectInput.value.trim());
        data.set('title', titleInput.value.trim());
        const controls = Array.from(panel.querySelectorAll('button, input, select'));
        const disabledStates = controls.map((control) => control.disabled);
        uploading = true;
        controls.forEach((control) => { control.disabled = true; });
        panel.setAttribute('aria-busy', 'true');
        clearFeedback();
        submitBtn.textContent = 'Uploading…';
        progress.value = 0;
        progressLabel.textContent = 'Uploading…';
        progressContainer.classList.remove('hidden');

        const releaseControls = () => {
            uploading = false;
            controls.forEach((control, index) => { control.disabled = disabledStates[index]; });
            panel.removeAttribute('aria-busy');
            submitBtn.textContent = submitLabel;
            progressContainer.classList.add('hidden');
        };

        const fail = (message) => {
            releaseControls();
            showFeedback(message);
        };

        const request = new XMLHttpRequest();
        request.upload.addEventListener('progress', (uploadEvent) => {
            if (uploadEvent.lengthComputable) {
                const percent = Math.min(100, Math.round(uploadEvent.loaded / uploadEvent.total * 100));
                progress.value = percent;
                progressLabel.textContent = percent === 100
                    ? 'Upload received. Saving your contribution…' : `Uploading… ${percent}%`;
            } else {
                progress.removeAttribute('value');
            }
        });
        request.addEventListener('load', () => {
            let response = null;
            try { response = JSON.parse(request.responseText); } catch (_) { /* Show a useful fallback below. */ }
            if (request.status >= 200 && request.status < 300 && response
                && response.resource_id !== undefined && response.resource_id !== null) {
                releaseControls();
                form.reset();
                subjectInput.setCustomValidity('');
                clearSelection();
                showState(stateStart);
                showFeedback(response.message || 'Contribution submitted. Check My Contributions for its status.', 'success');
                if (typeof response.leaderboard_html === 'string') {
                    document.querySelector('.hall').innerHTML = response.leaderboard_html;
                    document.dispatchEvent(new Event('bookshelf:rankings'));
                }
                startBtn.focus();
                return;
            }
            let message = response && typeof response.message === 'string' ? response.message : '';
            if (!message) {
                if (request.status === 413) message = 'Selected files must total 50 MB or less.';
                else if (request.status === 503) message = 'Uploads are temporarily unavailable. Please try again shortly.';
                else if (request.status === 401 || request.status === 403 || (request.status >= 200 && request.status < 300)) {
                    message = 'Your session may have expired. Refresh this page and sign in again before uploading.';
                } else message = 'Your contribution could not be uploaded. Your details are saved here; please try again.';
            }
            fail(message);
        });
        request.addEventListener('error', () => {
            fail('The connection was interrupted. Your details are saved here; please try again.');
        });
        request.addEventListener('timeout', () => {
            fail('The upload timed out. Your details are saved here; please try again.');
        });
        request.addEventListener('abort', () => {
            fail('The upload was interrupted. Your details are saved here; please try again.');
        });
        try {
            request.open('POST', form.action);
            request.setRequestHeader('Accept', 'application/json');
            request.timeout = 5 * 60 * 1000;
            request.send(data);
        } catch (_) {
            fail('Your contribution could not be uploaded. Your details are saved here; please try again.');
        }
    });

    clearSelection();
});
