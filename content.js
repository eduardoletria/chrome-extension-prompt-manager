(function () {
    'use strict';

    const TRIGGER_CHAR = '/';
    const STORAGE_KEY = 'slashprompt_templates';
    const THEME_KEY = 'slashprompt_theme';

    let state = {
        templates: [],
        activeInput: null,
        slashPosition: -1,
        dropdown: null,
        previewPanel: null,
        modal: null,
        selectedIndex: 0,
        filterText: '',
        theme: 'dark' // 'light' or 'dark' (default: dark)
    };

    // =============================================
    // SECURITY: Input Validation
    // =============================================

    function validateTemplateName(name) {
        const cleaned = name.replace(/^\//, '').trim();
        if (cleaned.length === 0) {
            return { valid: false, error: 'Shortcut name is required' };
        }
        if (cleaned.length > 50) {
            return { valid: false, error: 'Shortcut name must be 50 characters or less' };
        }
        if (!/^[a-zA-Z0-9_\-\s]+$/.test(cleaned)) {
            return { valid: false, error: 'Shortcut name can only contain letters, numbers, spaces, hyphens, and underscores' };
        }
        return { valid: true, name: cleaned };
    }

    function validateTemplateContent(content) {
        if (!content || content.trim().length === 0) {
            return { valid: false, error: 'Content is required' };
        }
        if (content.length > 10000) {
            return { valid: false, error: 'Content must be 10,000 characters or less' };
        }
        return { valid: true, content: content };
    }

    // =============================================
    // SECURITY: Prototype Pollution Protection
    // =============================================

    function sanitizeTemplate(obj) {
        if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;

        // SECURITY: Check for prototype pollution attempts
        // Use hasOwnProperty to check if these dangerous keys are directly on the object
        // (not inherited from prototype chain)
        if (Object.prototype.hasOwnProperty.call(obj, '__proto__') ||
            Object.prototype.hasOwnProperty.call(obj, 'constructor') ||
            Object.prototype.hasOwnProperty.call(obj, 'prototype')) {
            return null;
        }

        const allowed = ['id', 'name', 'content', 'createdAt', 'updatedAt'];
        const sanitized = {};

        for (const key of allowed) {
            if (Object.prototype.hasOwnProperty.call(obj, key) && typeof obj[key] !== 'function') {
                sanitized[key] = obj[key];
            }
        }

        // Validate required fields
        if (typeof sanitized.id !== 'string' || typeof sanitized.name !== 'string' || typeof sanitized.content !== 'string') {
            return null;
        }

        return sanitized;
    }

    function sanitizeTemplatesArray(arr) {
        if (!Array.isArray(arr)) return [];
        return arr.map(sanitizeTemplate).filter(t => t !== null);
    }

    // =============================================
    // THEME DETECTION
    // =============================================

    function isLightMode() {
        if (state.theme === 'light') return true;
        if (state.theme === 'dark') return false;
        // Auto: detect from system preference
        return window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches;
    }

    function applyTheme(element) {
        if (isLightMode()) {
            element.classList.add('sp-light');
        } else {
            element.classList.remove('sp-light');
        }
    }

    // =============================================
    // UTILITY FUNCTIONS
    // =============================================

    function generateId() {
        return 'tpl_' + Date.now().toString(36) + Math.random().toString(36).substr(2, 9);
    }

    function sanitize(str) {
        const div = document.createElement('div');
        div.textContent = str;
        return div.innerHTML;
    }

    function getInputInfo(element) {
        if (element.isContentEditable) {
            const selection = window.getSelection();
            if (selection.rangeCount === 0) return { text: '', position: 0 };

            const range = selection.getRangeAt(0);
            const preCaretRange = range.cloneRange();
            preCaretRange.selectNodeContents(element);
            preCaretRange.setEnd(range.endContainer, range.endOffset);

            return {
                text: element.textContent || '',
                position: preCaretRange.toString().length
            };
        } else {
            return {
                text: element.value || '',
                position: element.selectionStart || 0
            };
        }
    }

    function setInputValue(element, value, cursorPosition) {
        if (element.isContentEditable) {
            element.textContent = value;

            const selection = window.getSelection();
            const range = document.createRange();

            let charCount = 0;
            let found = false;

            function findPosition(node) {
                if (found) return;

                if (node.nodeType === Node.TEXT_NODE) {
                    const nodeLength = node.textContent.length;
                    if (charCount + nodeLength >= cursorPosition) {
                        range.setStart(node, cursorPosition - charCount);
                        range.collapse(true);
                        found = true;
                    } else {
                        charCount += nodeLength;
                    }
                } else {
                    for (let child of node.childNodes) {
                        findPosition(child);
                    }
                }
            }

            if (element.childNodes.length > 0) {
                findPosition(element);
            } else {
                const textNode = document.createTextNode(value);
                element.appendChild(textNode);
                range.setStart(textNode, cursorPosition);
                range.collapse(true);
            }

            selection.removeAllRanges();
            selection.addRange(range);

            element.dispatchEvent(new InputEvent('input', { bubbles: true, data: value }));
        } else {
            element.value = value;
            element.selectionStart = cursorPosition;
            element.selectionEnd = cursorPosition;

            element.dispatchEvent(new InputEvent('input', { bubbles: true, data: value }));
        }
    }

    // =============================================
    // STORAGE OPERATIONS
    // =============================================

    async function loadTemplates() {
        return new Promise((resolve) => {
            try {
                chrome.storage.local.get([STORAGE_KEY], (result) => {
                    if (chrome.runtime.lastError) {
                        state.templates = [];
                        resolve([]);
                        return;
                    }
                    // SECURITY: Sanitize loaded templates to prevent prototype pollution
                    state.templates = sanitizeTemplatesArray(result[STORAGE_KEY]);
                    resolve(state.templates);
                });
            } catch (e) {
                state.templates = [];
                resolve([]);
            }
        });
    }

    async function saveTemplates() {
        return new Promise((resolve) => {
            try {
                chrome.storage.local.set({ [STORAGE_KEY]: state.templates }, () => {
                    resolve();
                });
            } catch (e) {
                resolve();
            }
        });
    }

    async function addTemplate(name, content) {
        // SECURITY: Validate inputs
        const nameValidation = validateTemplateName(name);
        if (!nameValidation.valid) {
            throw new Error(nameValidation.error);
        }
        const contentValidation = validateTemplateContent(content);
        if (!contentValidation.valid) {
            throw new Error(contentValidation.error);
        }

        const template = {
            id: generateId(),
            name: nameValidation.name,
            content: contentValidation.content,
            createdAt: Date.now(),
            updatedAt: Date.now()
        };

        state.templates.push(template);
        await saveTemplates();
        return template;
    }

    async function updateTemplate(id, name, content) {
        // SECURITY: Validate inputs
        const nameValidation = validateTemplateName(name);
        if (!nameValidation.valid) {
            throw new Error(nameValidation.error);
        }
        const contentValidation = validateTemplateContent(content);
        if (!contentValidation.valid) {
            throw new Error(contentValidation.error);
        }

        const index = state.templates.findIndex(t => t.id === id);
        if (index !== -1) {
            state.templates[index].name = nameValidation.name;
            state.templates[index].content = contentValidation.content;
            state.templates[index].updatedAt = Date.now();
            await saveTemplates();
            return state.templates[index];
        }
        return null;
    }

    async function deleteTemplate(id) {
        state.templates = state.templates.filter(t => t.id !== id);
        await saveTemplates();
    }

    // =============================================
    // DROPDOWN UI
    // =============================================

    function createDropdown() {
        const dropdown = document.createElement('div');
        dropdown.className = 'sp-dropdown';
        dropdown.innerHTML = `
            <div class="sp-dropdown-header">
                <span>Shortcuts Menu</span>
                <button class="sp-theme-toggle" data-action="toggle-theme" title="Toggle light/dark mode">
                    <span class="sp-theme-icon sp-sun">☀️</span>
                    <span class="sp-theme-icon sp-moon">🌙</span>
                </button>
            </div>
            <div class="sp-dropdown-list"></div>
            <div class="sp-dropdown-create" data-action="create">
                <span class="sp-dropdown-create-icon">+</span>
                <span>Create a shortcut</span>
            </div>
            <div class="sp-preview-panel"></div>
        `;

        document.body.appendChild(dropdown);
        applyTheme(dropdown);
        updateThemeToggle(dropdown);

        state.previewPanel = dropdown.querySelector('.sp-preview-panel');

        const createBtn = dropdown.querySelector('[data-action="create"]');
        createBtn.addEventListener('mousedown', (e) => e.preventDefault());
        createBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            hideDropdown();
            showModal(null);
        });

        // Theme toggle button
        const themeBtn = dropdown.querySelector('[data-action="toggle-theme"]');
        themeBtn.addEventListener('mousedown', (e) => e.preventDefault());
        themeBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            toggleTheme();
        });

        return dropdown;
    }

    function updateThemeToggle(element) {
        const toggle = element?.querySelector('.sp-theme-toggle');
        if (toggle) {
            toggle.classList.toggle('sp-is-light', isLightMode());
        }
    }

    function toggleTheme() {
        // Toggle between light and dark
        state.theme = isLightMode() ? 'dark' : 'light';

        // Save preference
        try {
            chrome.storage.local.set({ [THEME_KEY]: state.theme });
        } catch (e) { }

        // Apply to existing elements
        if (state.dropdown) {
            applyTheme(state.dropdown);
            updateThemeToggle(state.dropdown);
        }
        if (state.modal) {
            applyTheme(state.modal);
        }
    }


    function getCaretCoordinates(element, position) {
        // For contenteditable elements
        if (element.isContentEditable) {
            const selection = window.getSelection();

            if (selection.rangeCount > 0) {
                const range = selection.getRangeAt(0);
                let rect = range.getBoundingClientRect();

                // Check if we got valid coordinates
                if (rect.left > 0 || rect.top > 0 || rect.width > 0 || rect.height > 0) {
                    return { top: rect.bottom, left: rect.left };
                }

                // Try inserting a temporary span to get position
                try {
                    const tempSpan = document.createElement('span');
                    tempSpan.textContent = '\u200B';
                    const clonedRange = range.cloneRange();
                    clonedRange.collapse(false);
                    clonedRange.insertNode(tempSpan);
                    const spanRect = tempSpan.getBoundingClientRect();
                    tempSpan.remove();

                    if (spanRect.left > 0 || spanRect.top > 0) {
                        return { top: spanRect.bottom, left: spanRect.left };
                    }
                } catch (e) {
                    // Ignore
                }
            }

            // Fallback: walk up DOM to find element with valid bounds
            let targetEl = element;
            let elementRect = targetEl.getBoundingClientRect();

            while (targetEl && elementRect.left <= 0 && elementRect.top <= 0 && elementRect.width <= 0) {
                targetEl = targetEl.parentElement;
                if (targetEl) {
                    elementRect = targetEl.getBoundingClientRect();
                }
            }

            if (targetEl && (elementRect.left > 0 || elementRect.top > 0 || elementRect.width > 0)) {
                return {
                    top: Math.min(elementRect.bottom, window.innerHeight - 300),
                    left: elementRect.left + 20
                };
            }

            // Ultimate fallback: position near bottom center (common for chat apps)
            return {
                top: window.innerHeight - 350,
                left: Math.max(20, window.innerWidth / 2 - 150)
            };
        }

        // For regular input/textarea elements
        try {
            const rect = element.getBoundingClientRect();
            return {
                top: rect.bottom,
                left: rect.left + 20
            };
        } catch (e) {
            return {
                top: window.innerHeight - 350,
                left: 100
            };
        }
    }

    function showDropdown() {
        if (!state.dropdown) {
            state.dropdown = createDropdown();
        }

        const coords = getCaretCoordinates(state.activeInput, state.slashPosition);

        state.dropdown.style.top = (coords.top + window.scrollY + 8) + 'px';
        state.dropdown.style.left = Math.max(16, coords.left + window.scrollX - 20) + 'px';

        state.dropdown.classList.remove('sp-hidden');

        requestAnimationFrame(() => {
            const rect = state.dropdown.getBoundingClientRect();
            if (rect.right > window.innerWidth - 16) {
                state.dropdown.style.left = (window.innerWidth - rect.width - 16) + 'px';
            }
            if (rect.bottom > window.innerHeight - 16) {
                state.dropdown.style.top = (coords.top + window.scrollY - rect.height - 30) + 'px';
            }
        });

        updateDropdownList();
    }

    function hideDropdown() {
        if (state.dropdown) {
            state.dropdown.classList.add('sp-hidden');
        }
        if (state.previewPanel) {
            state.previewPanel.classList.remove('sp-visible');
        }
        state.slashPosition = -1;
        state.selectedIndex = 0;
        state.filterText = '';
    }

    function updateDropdownList() {
        if (!state.dropdown) return;

        const listEl = state.dropdown.querySelector('.sp-dropdown-list');
        const filter = state.filterText.toLowerCase();

        const filtered = filter
            ? state.templates.filter(t => t.name.toLowerCase().includes(filter))
            : state.templates;

        if (filtered.length === 0) {
            const emptyMessage = state.templates.length === 0 ? 'No shortcuts yet' : 'No matching shortcuts';
            listEl.innerHTML = `<div class="sp-dropdown-empty"><span class="sp-dropdown-empty-icon">⌨️</span>${emptyMessage}</div>`;
            if (state.previewPanel) state.previewPanel.classList.remove('sp-visible');
            return;
        }

        state.selectedIndex = Math.max(0, Math.min(state.selectedIndex, filtered.length - 1));

        listEl.innerHTML = filtered.map((template, index) => `
            <div class="sp-dropdown-item ${index === state.selectedIndex ? 'sp-selected' : ''}" 
                 data-id="${sanitize(template.id)}" data-index="${index}">
                <span class="sp-dropdown-item-name">/${sanitize(template.name)}</span>
                <span class="sp-dropdown-item-edit" data-action="edit" data-id="${sanitize(template.id)}">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"/>
                    </svg>
                </span>
            </div>
        `).join('');

        updatePreviewPanel();

        listEl.querySelectorAll('.sp-dropdown-item').forEach(item => {
            item.addEventListener('mouseenter', () => {
                state.selectedIndex = parseInt(item.dataset.index);
                updateSelectedItem();
                updatePreviewPanel();
            });

            item.addEventListener('mousedown', (e) => e.preventDefault());

            item.addEventListener('click', (e) => {
                if (e.target.closest('[data-action="edit"]')) {
                    e.preventDefault();
                    e.stopPropagation();
                    const id = e.target.closest('[data-action="edit"]').dataset.id;
                    hideDropdown();
                    const template = state.templates.find(t => t.id === id);
                    if (template) showModal(template);
                } else {
                    const id = item.dataset.id;
                    const template = state.templates.find(t => t.id === id);
                    if (template) selectTemplate(template);
                }
            });
        });
    }

    function updatePreviewPanel() {
        if (!state.previewPanel || !state.dropdown) return;
        const filtered = getFilteredTemplates();
        if (filtered.length > 0 && state.selectedIndex >= 0 && state.selectedIndex < filtered.length) {
            state.previewPanel.textContent = filtered[state.selectedIndex].content;
            state.previewPanel.classList.add('sp-visible');
        } else {
            state.previewPanel.classList.remove('sp-visible');
        }
    }

    function updateSelectedItem() {
        if (!state.dropdown) return;
        state.dropdown.querySelectorAll('.sp-dropdown-item').forEach((item, index) => {
            item.classList.toggle('sp-selected', index === state.selectedIndex);
        });
        updatePreviewPanel();
    }

    function getFilteredTemplates() {
        const filter = state.filterText.toLowerCase();
        return filter ? state.templates.filter(t => t.name.toLowerCase().includes(filter)) : state.templates;
    }

    function selectTemplate(template) {
        const inputElement = state.activeInput;
        const slashPos = state.slashPosition;

        if (!inputElement || slashPos === -1) return;

        const { text, position } = getInputInfo(inputElement);
        const beforeSlash = text.substring(0, slashPos);
        const afterCursor = text.substring(position);
        const newText = beforeSlash + template.content + afterCursor;
        const newCursorPos = beforeSlash.length + template.content.length;

        hideDropdown();
        setInputValue(inputElement, newText, newCursorPos);
        inputElement.focus();
    }

    // =============================================
    // MODAL UI
    // =============================================

    function showModal(template) {
        if (state.modal) document.body.removeChild(state.modal);

        const isEdit = !!template;
        const overlay = document.createElement('div');
        overlay.className = 'sp-modal-overlay';
        overlay.innerHTML = `
            <div class="sp-modal">
                <div class="sp-modal-header">
                    <div class="sp-modal-title"><span>Shortcut</span><span class="sp-modal-menu">•••</span></div>
                    <button class="sp-modal-close" data-action="close">×</button>
                </div>
                <div class="sp-modal-body">
                    <div class="sp-form-group">
                        <label class="sp-form-label">Shortcut name</label>
                        <input type="text" class="sp-form-input" id="sp-name-input" placeholder="/my-shortcut" value="${isEdit ? '/' + sanitize(template.name) : ''}">
                        <div class="sp-form-error" id="sp-name-error" style="color: var(--sp-danger); font-size: 12px; margin-top: 4px; display: none;"></div>
                    </div>
                    <div class="sp-form-group">
                        <label class="sp-form-label">Instructions</label>
                        <textarea class="sp-form-input sp-form-textarea" id="sp-content-input" placeholder="Enter your prompt template here...">${isEdit ? sanitize(template.content) : ''}</textarea>
                        <div class="sp-form-error" id="sp-content-error" style="color: var(--sp-danger); font-size: 12px; margin-top: 4px; display: none;"></div>
                    </div>
                </div>
                <div class="sp-modal-footer">
                    <div class="sp-modal-footer-left"></div>
                    <div class="sp-modal-footer-right">
                        ${isEdit ? '<button class="sp-btn sp-btn-danger" data-action="delete">Delete</button>' : ''}
                        <button class="sp-btn sp-btn-secondary" data-action="cancel">Cancel</button>
                        <button class="sp-btn sp-btn-primary" data-action="save">Save</button>
                    </div>
                </div>
            </div>
        `;

        document.body.appendChild(overlay);
        applyTheme(overlay);
        state.modal = overlay;

        const nameInput = overlay.querySelector('#sp-name-input');
        const contentInput = overlay.querySelector('#sp-content-input');
        const nameError = overlay.querySelector('#sp-name-error');
        const contentError = overlay.querySelector('#sp-content-error');
        const saveBtn = overlay.querySelector('[data-action="save"]');

        setTimeout(() => nameInput.focus(), 100);

        overlay.addEventListener('click', (e) => { if (e.target === overlay) hideModal(); });
        overlay.querySelector('[data-action="close"]').addEventListener('click', hideModal);
        overlay.querySelector('[data-action="cancel"]').addEventListener('click', hideModal);

        const deleteBtn = overlay.querySelector('[data-action="delete"]');
        if (deleteBtn) {
            deleteBtn.addEventListener('mousedown', (e) => e.preventDefault());
            deleteBtn.addEventListener('click', async () => { await deleteTemplate(template.id); hideModal(); });
        }

        saveBtn.addEventListener('mousedown', (e) => e.preventDefault());
        saveBtn.addEventListener('click', async () => {
            const name = nameInput.value.trim();
            const content = contentInput.value.trim();

            // Clear previous errors
            nameError.style.display = 'none';
            contentError.style.display = 'none';

            try {
                if (isEdit) {
                    await updateTemplate(template.id, name, content);
                } else {
                    await addTemplate(name, content);
                }
                hideModal();
            } catch (error) {
                // Show validation error to user
                if (error.message.toLowerCase().includes('name') || error.message.toLowerCase().includes('shortcut')) {
                    nameError.textContent = error.message;
                    nameError.style.display = 'block';
                } else {
                    contentError.textContent = error.message;
                    contentError.style.display = 'block';
                }
            }
        });

        overlay.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') hideModal();
            else if (e.key === 'Enter' && e.ctrlKey) saveBtn.click();
        });
    }

    function hideModal() {
        if (state.modal) {
            document.body.removeChild(state.modal);
            state.modal = null;
        }
        if (state.activeInput && document.body.contains(state.activeInput)) {
            state.activeInput.focus();
        }
    }

    // =============================================
    // EVENT HANDLERS
    // =============================================

    function isTextField(element) {
        if (!element) return false;
        const tagName = element.tagName?.toLowerCase();
        if (tagName === 'input') {
            const type = element.type?.toLowerCase() || 'text';
            return ['text', 'search', 'url', 'email', 'password', 'tel'].includes(type);
        }
        if (tagName === 'textarea') return true;
        if (element.isContentEditable) return true;
        return false;
    }

    function handleInput(e) {
        const element = e.target;
        if (!isTextField(element)) return;

        const { text, position } = getInputInfo(element);

        if (state.slashPosition !== -1 && state.dropdown && !state.dropdown.classList.contains('sp-hidden')) {
            const filterText = text.substring(state.slashPosition + 1, position);
            if (filterText.includes(' ') || position <= state.slashPosition) {
                hideDropdown();
                return;
            }
            state.filterText = filterText;
            updateDropdownList();
        }
    }

    function handleKeyDown(e) {
        const element = e.target;
        if (!isTextField(element)) return;

        if (state.dropdown && !state.dropdown.classList.contains('sp-hidden')) {
            const filtered = getFilteredTemplates();
            switch (e.key) {
                case 'ArrowDown':
                    e.preventDefault();
                    state.selectedIndex = Math.min(state.selectedIndex + 1, filtered.length - 1);
                    updateSelectedItem();
                    return;
                case 'ArrowUp':
                    e.preventDefault();
                    state.selectedIndex = Math.max(state.selectedIndex - 1, 0);
                    updateSelectedItem();
                    return;
                case 'Enter':
                case 'Tab':
                    if (filtered.length > 0) {
                        e.preventDefault();
                        selectTemplate(filtered[state.selectedIndex]);
                    }
                    return;
                case 'Escape':
                    e.preventDefault();
                    hideDropdown();
                    return;
            }
        }

        if (e.key === TRIGGER_CHAR) {
            const { text, position } = getInputInfo(element);
            const charBefore = position > 0 ? text[position - 1] : '';
            if (position === 0 || /\s/.test(charBefore)) {
                state.activeInput = element;
                state.slashPosition = position;
                state.filterText = '';
                state.selectedIndex = 0;
                setTimeout(() => showDropdown(), 10);
            }
        }
    }

    function handleFocusOut(e) {
        setTimeout(() => {
            if (!state.dropdown) return;
            const activeEl = document.activeElement;
            if (!state.dropdown.contains(activeEl) && activeEl !== state.activeInput) {
                hideDropdown();
            }
        }, 100);
    }

    function handleClickOutside(e) {
        if (state.dropdown && !state.dropdown.contains(e.target) && e.target !== state.activeInput) {
            hideDropdown();
        }
    }

    // =============================================
    // INITIALIZATION
    // =============================================

    async function init() {
        // Load saved theme preference
        try {
            chrome.storage.local.get([THEME_KEY], (result) => {
                if (result[THEME_KEY]) {
                    state.theme = result[THEME_KEY];
                }
            });
        } catch (e) { }

        await loadTemplates();

        // Listen for storage changes from other tabs/windows
        chrome.storage.onChanged.addListener((changes, areaName) => {
            if (areaName === 'local') {
                // Sync templates - SECURITY: Apply sanitization to synced data too
                if (changes[STORAGE_KEY]) {
                    state.templates = sanitizeTemplatesArray(changes[STORAGE_KEY].newValue);
                    if (state.dropdown && !state.dropdown.classList.contains('sp-hidden')) {
                        updateDropdownList();
                    }
                }
                // Sync theme
                if (changes[THEME_KEY]) {
                    state.theme = changes[THEME_KEY].newValue || 'auto';
                    if (state.dropdown) {
                        applyTheme(state.dropdown);
                        updateThemeToggle(state.dropdown);
                    }
                    if (state.modal) {
                        applyTheme(state.modal);
                    }
                }
            }
        });

        document.addEventListener('input', handleInput, true);
        document.addEventListener('keydown', handleKeyDown, true);
        document.addEventListener('focusout', handleFocusOut, true);
        document.addEventListener('click', handleClickOutside, true);
        // SECURITY: Removed console.log to prevent information leakage
    }

    init();

})();
