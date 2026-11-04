document.addEventListener('DOMContentLoaded', () => {
    const stateStart = document.getElementById('state-start');
    const stateOptions = document.getElementById('state-options');
    const stateForm = document.getElementById('state-form');
    const panel = document.querySelector('.upload-panel');
    const form = document.getElementById('metadata-form');
    const startBtn = document.querySelector('.big-contribute-btn');
    const cancelOptionsBtn = document.getElementById('btn-cancel-options');
    const btnCamera = document.getElementById('btn-camera');
    const btnUpload = document.getElementById('btn-upload');
    const btnCancelFile = document.getElementById('btn-cancel-file');
    const nativeUpload = document.getElementById('native-upload');
    const nativeCamera = document.getElementById('native-camera');
    const fileNameDisplay = document.getElementById('file-name-display');
    const feedback = document.getElementById('upload-feedback');
    const progressContainer = document.getElementById('upload-progress-container');
    const progress = document.getElementById('upload-progress');
    const progressLabel = document.getElementById('upload-progress-label');
    const submitBtn = form.querySelector('[type="submit"]');
    const subjectInput = form.elements.namedItem('subject');
    const titleInput = form.elements.namedItem('title');
    const configuredMaxBytes = Number(form.dataset.maxBytes);
    const maxBytes = Number.isFinite(configuredMaxBytes) && configuredMaxBytes > 0
        ? configuredMaxBytes : 50 * 1024 * 1024;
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
    };

    const validationMessage = (input) => {
        if (!input || input.files.length !== 1) {
            return 'Choose one document to upload.';
        }
        const file = input.files[0];
        const extension = file.name.split('.').pop().toLowerCase();
        const extensions = input === nativeCamera
            ? ['jpg', 'jpeg', 'png', 'webp'] : ['pdf', 'jpg', 'jpeg', 'png', 'webp'];
        if (!extensions.includes(extension) || (file.type && !allowedTypes.has(file.type))) {
            return input === nativeCamera
                ? 'Choose a JPG, PNG, or WEBP photo. For other camera formats, save a supported copy first.'
                : 'Choose a PDF, JPG, PNG, or WEBP file.';
        }
        if (input === nativeCamera && file.type && file.type.startsWith('application/')
            && file.type !== 'application/octet-stream') {
            return 'Choose a JPG, PNG, or WEBP photo.';
        }
        if (file.size === 0) {
            return 'This file is empty. Choose a document with content.';
        }
        if (file.size > maxBytes) {
            return `This file is too large. Choose a file up to ${Math.round(maxBytes / (1024 * 1024))} MB.`;
        }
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
        fileNameDisplay.textContent = selectedInput.files[0].name;
        fileNameDisplay.title = selectedInput.files[0].name;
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
        if (!form.reportValidity()) return;

        const data = new FormData(form);
        // Set the single chosen file explicitly, even if a browser retains another selection.
        data.set('file', selectedInput.files[0]);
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
            submitBtn.textContent = 'Place on the Shelf';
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
                showFeedback(response.message || 'Your contribution was uploaded and is awaiting approval.', 'success');
                startBtn.focus();
                return;
            }
            let message = response && typeof response.message === 'string' ? response.message : '';
            if (!message) {
                if (request.status === 413) message = 'This file is too large. Choose a file up to 50 MB.';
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
