// Render Form.io form inside an isolated iframe (only Bootstrap CSS applies)
function renderFormInIframe(formDefinition)
{
    const iframe = document.getElementById('formio-frame');
    
    // Create isolated HTML document with only Bootstrap CSS
    iframe.srcdoc = `
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.0-alpha3/dist/css/bootstrap.min.css" rel="stylesheet">
    <link rel="stylesheet" href="https://cdn.form.io/formiojs/formio.full.min.css">
    <style>
        body {
            padding: 1rem;
            background: #fff;
        }
    </style>
</head>
<body>
    <div id="formio-container"></div>
    <script src="https://cdn.form.io/formiojs/formio.full.min.js"><\/script>
    <script>
        const formDefinition = ${JSON.stringify(formDefinition).replace(/</g, '\\u003c')};
        const options = {
            sanitize: true,
            noAlerts: false,
            readOnly: false
        };
        
        Formio.createForm(document.getElementById('formio-container'), formDefinition, options)
            .then(form => {
                console.log('Form created successfully in iframe');
                // Auto-resize iframe to fit content
                const resizeObserver = new ResizeObserver(() => {
                    const height = document.body.scrollHeight;
                    window.parent.postMessage({ type: 'resize', height: height }, '*');
                });
                resizeObserver.observe(document.body);
            })
            .catch(err => {
                console.error('Error creating form:', err);
                document.getElementById('formio-container').innerHTML = 
                    '<div class="alert alert-danger">Error creating form: ' + err.message + '</div>';
            });
    <\/script>
</body>
</html>`;
}

// Listen for iframe resize messages
window.addEventListener('message', function(event)
{
    if (event.data && event.data.type === 'resize')
    {
        const iframe = document.getElementById('formio-frame');

        if (iframe) 
        {
            iframe.style.height = (event.data.height + 20) + 'px';
        }
    }
});

function* walkComponents(components, parents = [])
{
    if (!Array.isArray(components)) return;
    for (const component of components)
    {
        if (!component || typeof component !== 'object' || Array.isArray(component))
        {
            throw new Error('The form contains an invalid component.');
        }

        yield { component, parents };
        const path = [...parents, component.key || component.label || component.type];
        yield* walkComponents(component.components, path);

        const columns = Array.isArray(component.columns) ? component.columns : [];
        const rows = Array.isArray(component.rows) ? component.rows : [];
        const tabs = Array.isArray(component.tabs) ? component.tabs : [];
        for (const [index, layout] of [...columns, ...rows.flat(), ...tabs].entries())
        {
            yield* walkComponents(layout?.components, [...path, index]);
        }
    }
}

async function readFormFile(file)
{
    const formioData = JSON.parse(await file.text());
    const template = formioData?.FormioTemplate || formioData;
    const formDefinition = typeof template === 'string' ? JSON.parse(template) : template;
    if (!Array.isArray(formDefinition?.components))
    {
        throw new Error('The form must contain a components array.');
    }

    const occurrences = new Map();
    const nestedSubforms = [];
    for (const { component, parents } of walkComponents(formDefinition.components))
    {
        if (component.type !== 'nestedsubform') continue;
        const key = JSON.stringify([
            parents,
            component.key || component.label,
            component.form || component.src || component.path
        ]);
        const occurrence = occurrences.get(key) || 0;
        occurrences.set(key, occurrence + 1);
        nestedSubforms.push({ component, slot: `${key}:${occurrence}` });
    }
    return { formioData, formDefinition, nestedSubforms };
}

async function getSubformHistoryKey(formioData, formDefinition)
{
    if (typeof formioData.FormDefinitionGuid === 'string' && formioData.FormDefinitionGuid)
    {
        return `export:${formioData.FormDefinitionGuid.toLowerCase()}`;
    }
    if (typeof formDefinition._id === 'string' && formDefinition._id)
    {
        return `formio:${formDefinition._id}`;
    }

    // Standalone schemas can lack a form ID. Match the uploaded JSON in that case.
    const json = new TextEncoder().encode(JSON.stringify(formioData));
    const digest = await crypto.subtle.digest('SHA-256', json);
    return `json:${Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')}`;
}

async function accessSubformHistory(formKey, updates)
{
    let database;
    try
    {
        database = await new Promise((resolve, reject) => {
            const request = indexedDB.open('unitools-form-viewer', 1);
            request.onupgradeneeded = () => request.result.createObjectStore('subform-history');
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });

        return await new Promise((resolve, reject) => {
            const transaction = database.transaction('subform-history', updates ? 'readwrite' : 'readonly');
            const store = transaction.objectStore('subform-history');
            const request = store.get(formKey);
            let entries;
            request.onsuccess = () => {
                entries = request.result || new Map();
                if (updates)
                {
                    for (const [slot, entry] of updates)
                    {
                        if (entry) entries.set(slot, entry);
                        else entries.delete(slot);
                    }
                    store.put(entries, formKey);
                }
            };
            transaction.oncomplete = () => resolve(entries);
            transaction.onabort = () => reject(transaction.error);
        });
    }
    catch (error)
    {
        console.warn('Could not access saved subform files:', error);
        return new Map();
    }
    finally
    {
        database?.close();
    }
}

// Match the preview's existing conditional cleanup for each uploaded form.
function cleanFormComponents(components)
{
    for (const component of components)
    {
        if (component.conditional) delete component.conditional;
        if (component.customConditional) delete component.customConditional;
        if (Array.isArray(component.components)) cleanFormComponents(component.components);
    }
}

async function getSavedSubformFile(handle, requestAccess)
{
    const options = { mode: 'read' };
    if (await handle.queryPermission(options) !== 'granted' &&
        (!requestAccess || await handle.requestPermission(options) !== 'granted'))
    {
        throw new DOMException('The saved file needs read access.', 'NotAllowedError');
    }
    return handle.getFile();
}

function promptToReuseSubforms(nestedSubforms, savedEntries)
{
    const dialog = document.getElementById('reuseSubformsDialog');
    const fileList = document.getElementById('savedSubformFiles');
    const items = [];
    for (const { component, slot } of nestedSubforms)
    {
        const entry = savedEntries.get(slot);
        if (!entry) continue;
        const item = document.createElement('li');
        item.textContent = `${component.label || component.key || 'Nested subform'} (${entry.handle.name})`;
        items.push(item);
    }
    if (!items.length) return false;

    fileList.replaceChildren(...items);
    dialog.returnValue = '';
    return new Promise(resolve => {
        dialog.addEventListener('close', () => resolve(dialog.returnValue === 'reuse'), { once: true });
        dialog.showModal();
    });
}

function promptForSubform(name, formId, savedHandle, savedError)
{
    const dialog = document.getElementById('nestedSubformDialog');
    const fileInput = document.getElementById('nestedSubformFile');
    const fileInputGroup = document.getElementById('nestedSubformFileInput');
    const chooseButton = document.getElementById('chooseNestedSubformFile');
    const openSavedButton = document.getElementById('openSavedSubformFile');
    const reference = document.getElementById('nestedSubformReference');
    const errorMessage = document.getElementById('nestedSubformError');
    document.getElementById('nestedSubformName').textContent = name;
    reference.textContent = formId ? `Form ID ${formId}` : '';
    reference.hidden = !formId;
    fileInput.value = '';
    fileInput.disabled = false;
    fileInputGroup.hidden = typeof window.showOpenFilePicker === 'function';
    chooseButton.hidden = !fileInputGroup.hidden;
    chooseButton.disabled = false;
    openSavedButton.hidden = !savedHandle;
    openSavedButton.disabled = false;
    errorMessage.textContent = savedError || '';
    errorMessage.hidden = !savedError;

    return new Promise(resolve => {
        const listeners = new AbortController();
        let uploadedForm = null;
        dialog.addEventListener('close', () => {
            listeners.abort();
            resolve(uploadedForm);
        }, { once: true });

        async function loadSelection(selectFile, button)
        {
            fileInput.disabled = true;
            chooseButton.disabled = true;
            openSavedButton.disabled = true;
            errorMessage.hidden = true;
            try
            {
                const { file, handle } = await selectFile();
                if (listeners.signal.aborted || !dialog.open) return;
                const subform = await readFormFile(file);
                if (listeners.signal.aborted || !dialog.open) return;
                uploadedForm = { ...subform, handle };
                dialog.close();
            }
            catch (error)
            {
                if (listeners.signal.aborted || !dialog.open) return;
                if (button === chooseButton && ['SecurityError', 'NotSupportedError'].includes(error.name))
                {
                    fileInputGroup.hidden = false;
                    chooseButton.hidden = true;
                }
                else if (error.name !== 'AbortError')
                {
                    errorMessage.textContent = `Could not load the subform. ${error.message}`;
                    errorMessage.hidden = false;
                }
                fileInput.value = '';
                fileInput.disabled = false;
                chooseButton.disabled = false;
                openSavedButton.disabled = false;
                (chooseButton.hidden && button === chooseButton ? fileInput : button).focus();
            }
        }

        const eventOptions = { signal: listeners.signal };
        fileInput.addEventListener('change', () => {
            const file = fileInput.files[0];
            if (file) loadSelection(() => ({ file }), fileInput);
        }, eventOptions);
        chooseButton.addEventListener('click', () => {
            loadSelection(async () => {
                const [handle] = await window.showOpenFilePicker({
                    id: 'form-viewer-subforms',
                    types: [{ description: 'Form.io JSON files', accept: { 'application/json': ['.json'] } }]
                });
                return { file: await handle.getFile(), handle };
            }, chooseButton);
        }, eventOptions);
        openSavedButton.addEventListener('click', () => {
            loadSelection(async () => ({ file: await getSavedSubformFile(savedHandle, true), handle: savedHandle }), openSavedButton);
        }, eventOptions);

        dialog.showModal();
        const uploadControl = chooseButton.hidden ? fileInput : chooseButton;
        (savedHandle ? openSavedButton : uploadControl).focus();
    });
}

async function resolveNestedSubforms(nestedSubforms, savedEntries, reuseSaved, parentName = '')
{
    const updates = new Map();
    for (const { component, slot } of nestedSubforms)
    {
        const label = component.label || component.key || 'Nested subform';
        const name = parentName ? `${parentName} / ${label}` : label;
        const savedEntry = savedEntries.get(slot);
        let uploadedForm;
        let retryHandle;
        let savedError;
        if (reuseSaved && savedEntry)
        {
            const { handle } = savedEntry;
            try
            {
                const file = await getSavedSubformFile(handle, navigator.userActivation?.isActive);
                uploadedForm = { ...await readFormFile(file), handle };
            }
            catch (error)
            {
                if (['NotAllowedError', 'SecurityError'].includes(error.name)) retryHandle = handle;
                savedError = retryHandle ? `Allow read access to reopen ${handle.name}, or choose another file.` :
                    `Could not reopen ${handle.name}. Choose another file or skip this subform.`;
            }
        }

        uploadedForm ||= await promptForSubform(name, component.form, retryHandle, savedError);
        if (!uploadedForm) continue;

        const { formDefinition, nestedSubforms: childSubforms, handle } = uploadedForm;
        const reusedFile = Boolean(handle && handle === savedEntry?.handle);
        const savedChildren = reusedFile ? savedEntry.children : new Map();
        cleanFormComponents(formDefinition.components);
        const childUpdates = await resolveNestedSubforms(childSubforms, savedChildren, reusedFile, name);

        if (handle && (!reusedFile || childUpdates.size))
        {
            const children = new Map(savedChildren);
            for (const [childSlot, entry] of childUpdates)
            {
                if (entry) children.set(childSlot, entry);
                else children.delete(childSlot);
            }
            updates.set(slot, { handle, children });
        }
        else if (!handle && savedEntry)
        {
            updates.set(slot, null);
        }

        // A Form.io container renders the uploaded fields under the subform's key.
        component.type = 'container';
        component.input = true;
        component.components = formDefinition.components;
    }
    return updates;
}

// Handle file upload and tab population
const formUpload = document.getElementById('fileUpload');
formUpload.addEventListener('change', async () => {
    const file = formUpload.files[0];
    if (!file) return;

    const errorMessage = document.getElementById('formUploadError');
    errorMessage.hidden = true;
    formUpload.disabled = true;
    formUpload.value = '';

    try
    {
        const { formioData, formDefinition, nestedSubforms } = await readFormFile(file);
        const historyKey = nestedSubforms.length && typeof window.showOpenFilePicker === 'function' && crypto.subtle ?
            await getSubformHistoryKey(formioData, formDefinition) : null;
        cleanFormComponents(formDefinition.components);

        let clientScript = formioData.ClientSideScript || '';
        let serverScript = formioData.ServerSideScript || '';
        if (!clientScript && !serverScript)
        {
            const { extractedClientScript, extractedServerScript } = extractScriptsFromForm(formDefinition);
            clientScript = extractedClientScript;
            serverScript = extractedServerScript;
        }

        const templateJson = JSON.stringify(formDefinition, null, 2);
        if (nestedSubforms.length)
        {
            const savedEntries = historyKey ? await accessSubformHistory(historyKey) : new Map();
            const reuseSaved = await promptToReuseSubforms(nestedSubforms, savedEntries);
            const updates = await resolveNestedSubforms(nestedSubforms, savedEntries, reuseSaved);
            if (historyKey && updates.size) await accessSubformHistory(historyKey, updates);
        }

        document.getElementById('clientScriptEditor').textContent = clientScript;
        document.getElementById('serverScriptEditor').textContent = serverScript;

        const classicScript = typeof formioData.ClassicFormScript === 'string' ? formioData.ClassicFormScript : '';
        const hasClassicScript = Boolean(classicScript.trim());
        const classicEditor = document.getElementById('classicScriptEditor');
        classicEditor.textContent = classicScript;
        classicEditor.parentElement.hidden = !hasClassicScript;
        document.getElementById('classicScriptEmpty').hidden = hasClassicScript;
        document.getElementById('copyClassicScriptBtn').disabled = !hasClassicScript;

        document.getElementById('templateEditor').textContent = templateJson;
        document.querySelector('.preview-container').style.display = 'block';
        renderFormInIframe(formDefinition);

        setupCopyButtons();
        Prism.highlightAll();
        document.getElementById('viewer-tab').click();
    }
    catch (error)
    {
        console.error('Error loading form:', error);
        errorMessage.textContent = `Could not load the form. ${error.message}`;
        errorMessage.hidden = false;
    }
    finally
    {
        formUpload.disabled = false;
    }
});

// Function to extract embedded client and server scripts from form definition
function extractScriptsFromForm(formDefinition)
{
    let clientScript = '';
    let serverScript = '';

    // Helper function to process a single component for embedded scripts
    function processComponent(component)
    {
        if (component.customConditional)
        {
            clientScript += `// ${component.label || component.key} - Custom Condition\n${component.customConditional}\n\n`;
        }

        if (component.calculateValue)
        {
            clientScript += `// ${component.label || component.key} - Calculate Value\n${component.calculateValue}\n\n`;
        }

        if (component.customDefaultValue)
        {
            clientScript += `// ${component.label || component.key} - Default Value\n${component.customDefaultValue}\n\n`;
        }

        if (component.customValidation)
        {
            clientScript += `// ${component.label || component.key} - Custom Validation\n${component.customValidation}\n\n`;
        }

        if (component.customCode)
        {
            clientScript += `// ${component.label || component.key} - Custom Code\n${component.customCode}\n\n`;
        }

        if (component.validate?.custom)
        {
            clientScript += `// ${component.label || component.key} - Custom Validation\n${component.validate.custom}\n\n`;
        }

        if (component.validate?.json)
        {
            serverScript += `' ${component.label || component.key} - JSON Validation\n${component.validate.json}\n\n`;
        }
    }

    for (const { component } of walkComponents(formDefinition.components))
    {
        processComponent(component);
    }

    return {
        extractedClientScript: clientScript || '// No client-side scripts found',
        extractedServerScript: serverScript || "' No server-side scripts found"
    };
}

// Setup copy button functionality
function setupCopyButtons()
{
    const copyButtons = {
        'copyClientScriptBtn': 'clientScriptEditor',
        'copyServerScriptBtn': 'serverScriptEditor',
        'copyClassicScriptBtn': 'classicScriptEditor',
        'copyTemplateBtn': 'templateEditor'
    };

    Object.entries(copyButtons).forEach(([buttonId, editorId]) => {
        document.getElementById(buttonId).onclick = async () => {
            try
            {
                const content = document.getElementById(editorId).textContent;
                await navigator.clipboard.writeText(content);
                const btn = document.getElementById(buttonId);
                btn.textContent = 'Copied!';
                btn.classList.add('btn-success');

                setTimeout(() => {
                    btn.textContent = buttonId.includes('Template') ? 'Copy JSON' : 'Copy Script';
                    btn.classList.remove('btn-success');
                }, 2000);
            }
            catch (err)
            {
                console.error('Failed to copy:', err);
            }
        };
    });
}

// Ensure code highlighting is applied when switching tabs
document.querySelectorAll('[data-bs-toggle="tab"]').forEach(tab => {
    tab.addEventListener('shown.bs.tab', () => {
        Prism.highlightAll();
    });
});
