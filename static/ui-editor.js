document.addEventListener('DOMContentLoaded', () => {
    const season = document.getElementById('siteSeason');
    const preview = document.getElementById('seasonPreview');
    if (season && preview && window.BookshelfSnowfall && window.BookshelfAutumn && window.BookshelfLohri && window.BookshelfDiwali && window.BookshelfExam) {
        const figure = preview.closest('figure');
        const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
        const effects = { winter: window.BookshelfSnowfall.create(preview, true), autumn: window.BookshelfAutumn.create(preview, true),
            lohri: window.BookshelfLohri.create(preview, true), diwali: window.BookshelfDiwali.create(preview, true),
            exam: window.BookshelfExam.create(preview, true) };
        function updateSeasonPreview() {
            figure.hidden = motionPreference.matches || season.matches(':disabled');
            for (const [name, effect] of Object.entries(effects)) effect.setEnabled(!figure.hidden && season.value === name);
        }
        season.addEventListener('change', updateSeasonPreview);
        motionPreference.addEventListener('change', updateSeasonPreview);
        updateSeasonPreview();
    }

    const pyqPreview = document.getElementById('pyqPreviewEnabled');
    const sample = document.getElementById('pyqPreviewSample');
    if (pyqPreview && sample) {
        function updatePyqPreview() {
            sample.disabled = pyqPreview.matches(':disabled') || pyqPreview.value !== 'on';
        }
        pyqPreview.addEventListener('change', updatePyqPreview);
        updatePyqPreview();
    }

    const departmentForm = document.getElementById('departmentForm');
    if (departmentForm) {
        const iconFile = document.getElementById('departmentIconFile');
        const iconStatus = document.getElementById('departmentIconStatus');
        const clearIcon = document.getElementById('clearDepartmentIcon');
        let uploadUrl = '';
        let uploadVersion = 0;

        function releaseUpload() {
            if (uploadUrl) URL.revokeObjectURL(uploadUrl);
            uploadUrl = '';
        }

        function previewDepartment() {
            document.getElementById('departmentPreviewCode').textContent = departmentForm.elements.code.value.trim().toUpperCase() || 'AI';
            document.getElementById('departmentPreviewName').textContent = departmentForm.elements.name.value.trim() || 'Artificial Intelligence';
            if (!iconFile.validationMessage) {
                document.getElementById('departmentPreviewIcon').src = uploadUrl || departmentForm.elements.icon.selectedOptions[0].dataset.iconUrl;
            }
        }

        function uploadError(message) {
            releaseUpload();
            iconFile.setCustomValidity(message);
            iconFile.setAttribute('aria-invalid', 'true');
            iconStatus.textContent = message;
            iconStatus.classList.add('upload-error');
            document.getElementById('departmentPreviewIcon').src = departmentForm.elements.icon.selectedOptions[0].dataset.iconUrl;
        }

        function previewUpload() {
            const version = ++uploadVersion;
            const file = iconFile.files[0];
            releaseUpload();
            iconFile.setCustomValidity('');
            iconFile.removeAttribute('aria-invalid');
            iconStatus.classList.remove('upload-error');
            clearIcon.hidden = !file;
            if (!file) {
                iconStatus.textContent = 'Using the selected built-in icon.';
                previewDepartment();
                return;
            }
            if (file.size > 2 * 1024 * 1024) {
                uploadError('Choose an image that is 2 MB or smaller.');
                return;
            }
            if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) &&
                !(file.type === '' && /\.(png|jpe?g|webp)$/i.test(file.name))) {
                uploadError('Choose a PNG, JPG, or WebP image.');
                return;
            }
            iconStatus.textContent = 'Loading icon preview…';
            iconFile.setCustomValidity('Wait for the icon preview to load.');
            uploadUrl = URL.createObjectURL(file);
            const image = new Image();
            image.onload = () => {
                if (version !== uploadVersion) return;
                if (image.naturalWidth > 2048 || image.naturalHeight > 2048) {
                    uploadError('Choose an image no larger than 2048 × 2048 pixels.');
                    return;
                }
                iconFile.setCustomValidity('');
                iconStatus.textContent = `Using ${file.name}. It will be published when you add the department.`;
                previewDepartment();
            };
            image.onerror = () => {
                if (version === uploadVersion) uploadError('This image could not be read. Choose a different icon.');
            };
            image.src = uploadUrl;
        }
        departmentForm.addEventListener('input', previewDepartment);
        departmentForm.addEventListener('change', previewDepartment);
        iconFile.addEventListener('change', previewUpload);
        clearIcon.addEventListener('click', () => {
            iconFile.value = '';
            previewUpload();
        });
        previewDepartment();
    }
});
