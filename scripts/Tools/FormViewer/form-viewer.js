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

function* walkComponents(components)
{
    if (!Array.isArray(components)) return;
    for (const component of components)
    {
        if (!component || typeof component !== 'object' || Array.isArray(component))
        {
            throw new Error('The form contains an invalid component.');
        }

        yield component;
        yield* walkComponents(component.components);

        const columns = Array.isArray(component.columns) ? component.columns : [];
        const rows = Array.isArray(component.rows) ? component.rows : [];
        const tabs = Array.isArray(component.tabs) ? component.tabs : [];
        for (const layout of [...columns, ...rows.flat(), ...tabs])
        {
            yield* walkComponents(layout?.components);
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

    const nestedSubforms = [...walkComponents(formDefinition.components)]
        .filter(component => component.type === 'nestedsubform');
    return { formioData, formDefinition, nestedSubforms };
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

function promptForSubform(name, formId)
{
    const dialog = document.getElementById('nestedSubformDialog');
    const fileInput = document.getElementById('nestedSubformFile');
    const reference = document.getElementById('nestedSubformReference');
    const errorMessage = document.getElementById('nestedSubformError');
    document.getElementById('nestedSubformName').textContent = name;
    reference.textContent = formId ? `Form ID ${formId}` : '';
    reference.hidden = !formId;
    fileInput.value = '';
    fileInput.disabled = false;
    errorMessage.hidden = true;

    return new Promise(resolve => {
        const listeners = new AbortController();
        let uploadedForm = null;
        dialog.addEventListener('close', () => {
            listeners.abort();
            resolve(uploadedForm);
        }, { once: true });

        fileInput.addEventListener('change', async () => {
            const file = fileInput.files[0];
            if (!file) return;

            fileInput.disabled = true;
            errorMessage.hidden = true;
            try
            {
                const subform = await readFormFile(file);
                if (listeners.signal.aborted || !dialog.open) return;
                uploadedForm = subform;
                dialog.close();
            }
            catch (error)
            {
                if (listeners.signal.aborted || !dialog.open) return;
                errorMessage.textContent = `Could not load the subform. ${error.message}`;
                errorMessage.hidden = false;
                fileInput.value = '';
                fileInput.disabled = false;
                fileInput.focus();
            }
        }, { signal: listeners.signal });

        dialog.showModal();
    });
}

async function resolveNestedSubforms(nestedSubforms, parentName = '')
{
    for (const component of nestedSubforms)
    {
        const label = component.label || component.key || 'Nested subform';
        const name = parentName ? `${parentName} / ${label}` : label;
        const uploadedForm = await promptForSubform(name, component.form);
        if (!uploadedForm) continue;

        const { formDefinition, nestedSubforms: childSubforms } = uploadedForm;
        cleanFormComponents(formDefinition.components);
        await resolveNestedSubforms(childSubforms, name);

        // A Form.io container renders the uploaded fields under the subform's key.
        component.type = 'container';
        component.input = true;
        component.components = formDefinition.components;
    }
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
        await resolveNestedSubforms(nestedSubforms);

        document.getElementById('clientScriptEditor').textContent = clientScript;
        document.getElementById('serverScriptEditor').textContent = serverScript;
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

    for (const component of walkComponents(formDefinition.components))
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
