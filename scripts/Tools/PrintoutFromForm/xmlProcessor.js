import { htmlToReportMarkup } from './textLayout.js';
//#region Imports

import { XMLValidator } from './xmlValidator.js';

//#endregion

//#region Helpers

class XMLNode
{
    // ? Represents a node in the XML structure
    constructor(type, attributes = {}, children = [], selfClosing = false)
    {
        this.type = type;
        this.attributes = { ...attributes };
        this.children = Array.isArray(children) ? [...children] : [];
        this.ref = null;
        this.needsRef = false;
        this.selfClosing = selfClosing;
    }

    // ? Adds a child node to the current node
    addChild(child)
    {
        this.children.push(child);
    }

    // ? Marks whether this node needs a Ref attribute
    // ? Returns the node object
    setNeedsRef(needs)
    {
        this.needsRef = needs;

        return this;
    }

    // ? Determines if a node type needs a Ref attribute
    // ? Returns boolean - true if it needs a Ref, false otherwise
    static needsRef(type)
    {
        // ? List of Node types that require Ref attributes
        const refTypes = [
            'XtraReportsLayoutSerializer',
            'Item1', 'Item2', 'Item3', 'Item4',
            'Extensions', 'Parameters',
            'TopMarginBand', 'PageHeaderBand', 'DetailBand', 'BottomMarginBand',
              'StylePriority', 'GlyphOptions',
              'ReportSource'
        ];

        return refTypes.includes(type);
    }
}

//#endregion

//#region Main Processor

class XMLProcessor
{
    // ? Handles the processing of XML data
    constructor()
    {
        this.currentRef = 0;
        this.currentItemNum = 0;
        this.validateOnGenerate = true;     // ? Should we validate on generate
        this.hasBeenValidated = false;      // ? Track if we've already validated


    }

    // ? Escapes special XML characters in text content
    // ? Returns the escaped text as a string
    escapeText(text)
    {
        if (!text) return '';

        return text
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&apos;');
    }

    // ? Cleans HTML content for DevExpress markup compatibility
    // ? Whitelists allowed tags and transforms unsupported tags to supported equivalents
    cleanHtml(html) { return htmlToReportMarkup(html); }

    // ? Escapes special XML characters in attribute values (specifically for HTML display)
    // ? Returns the escaped text as a string
    escapeHtml(text)
    {
        if (!text) return '';

        return text
            .replace(/&(?!(?:amp|lt|gt|quot|apos);)/g, '&amp;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&apos;');
    }

    // ? Resets the internal state for processing a new XML structure
    reset()
    {

        this.currentRef = 0;
        this.currentItemNum = 0;
    }

    // ? Determines if a node type requires a closing tag
    // ? Returns boolean - true if it requires a closing tag, false otherwise
    requiresClosingTag(type)
    {
        // ? List of node types that require closing tags
        const requireClosing = [
            'XtraReportsLayoutSerializer',
            'Extensions',
            'Parameters',
            'Bands',
            'Controls',
            'Item1', 'Item2', 'Item3', 'Item4',
            'TopMarginBand',
            'PageHeaderBand',
            'DetailBand',
            'BottomMarginBand',
            'XRLabel',
            'XRPictureBox',
            'XRRichText',
            'XRTable',
            'XRTableRow',
            'XRTableCell'
        ];

        return requireClosing.includes(type);
    }

    // ? Increments and returns the next item number
    // ? Returns the next item number as an integer
    getNextItemNum()
    {
        return ++this.currentItemNum;
    }

    // ? First pass: Build the XML structure
    // ? Returns the created XMLNode as an object
    buildNode(type, attributes = {}, children = [], selfClosing = false)
    {
        const node = new XMLNode(type, attributes, children, selfClosing);
        node.setNeedsRef(XMLNode.needsRef(type));

        return node;
    }

    // ? Second pass: Assign references sequentially
    // ? Phase 1: collect all explicit Ref values from the entire tree into a reserved set,
    // ? then Phase 2: auto-assign refs to nodes that don't have one, skipping reserved values.
    // ? This prevents the root node from receiving Ref="0" when ComponentStorage Item1 already
    // ? claims Ref="0" explicitly, which would cause DataSource="#Ref-0" to resolve to the
    // ? report root instead of the SqlDataSource.
    assignReferences(node)
    {
        // Phase 1: pre-scan to build a set of all explicitly claimed Ref values
        this._reservedRefs = new Set();
        this._collectExplicitRefs(node);

        // Phase 2: assign refs, skipping any reserved values
        this._doAssignReferences(node);
    }

    _collectExplicitRefs(node)
    {
        if (!node) return;
        if (node.needsRef && node.attributes &&
            node.attributes.Ref !== undefined && node.attributes.Ref !== null && node.attributes.Ref !== '')
        {
            const refNum = Number.parseInt(String(node.attributes.Ref), 10);
            if (!Number.isNaN(refNum))
            {
                this._reservedRefs.add(refNum);
            }
        }
        if (node.children)
        {
            node.children.forEach(child => { if (child) this._collectExplicitRefs(child); });
        }
    }

    _doAssignReferences(node)
    {
        // ! EARLY EXIT
        if (!node)
        {
            console.warn('Skipping undefined node in assignReferences');
            return;
        }

        // ? Assign ref count if needed
        if (node.needsRef)
        {
            const hasExplicitRef = node.attributes && node.attributes.Ref !== undefined && node.attributes.Ref !== null && node.attributes.Ref !== '';

            if (!hasExplicitRef)
            {
                // Skip any ref values that are explicitly reserved by other nodes
                while (this._reservedRefs.has(this.currentRef))
                {
                    this.currentRef++;
                }
                node.attributes.Ref = this.currentRef++;
            }
            // Explicit refs are preserved as-is; no counter adjustment needed since
            // reserved values are skipped during auto-assignment above.
        }

        // ? Recursively process all children elements if they exist
        if (node.children)
        {
            node.children.forEach(child => {
                if (child)
                {
                    this._doAssignReferences(child);
                }
            });
        }
    }

    // ? Final pass: Convert to XML string with proper formatting
    // ? Returns the generated XML as a string
    generateXML(node, indent = 0, isRoot = true)
    {
        if (!node || !node.type)
        {
            console.error('Invalid node:', node);
            return '';
        }

        if (isRoot && this.validateOnGenerate) {
            const result = XMLValidator.validateAndRepair(node);
            if (!result.success) {
                const issues = result.remainingIssues;
                throw new Error('Invalid report structure: ' + [...issues.sequentialIssues, ...issues.containerIssues, ...issues.refIssues].join('; '));
            }
        }

        const indentStr = '  '.repeat(indent);
        let xml = '';

        // ? Opening tag
        xml += `${indentStr}<${node.type}`;

        // ? Add attributes
        Object.entries(node.attributes ||
        {}).forEach(([key, value]) =>
        {
            if (value !== undefined && value !== null)
            {
                xml += ` ${key}="${this.escapeText(String(value))}"`;
            }
        });

        // ? Handle self-closing vs normal tags
        if (node.selfClosing || (!this.requiresClosingTag(node.type) && (!node.children || node.children.length === 0)))
        {
            xml += ' />\n';
        }
        else
        {
            if (node.children && node.children.length > 0) {
                xml += '>\n';
                // ? Process children
                node.children.forEach(child =>
                {
                    const childXml = this.generateXML(child, indent + 1, false); // ! Pass false for non-root nodes
                    xml += childXml;
                });
                xml += `${indentStr}</${node.type}>\n`;
            } else {
                xml += `></${node.type}>\n`;
            }
        }

        return xml;
    }

    // ? Creates an Item node with a sequential item number
    // ? Returns the created Item XMLNode as an object
    createItemNode(itemNum, controlType, attributes = {})
    {
        const actualItemNum = (itemNum === undefined || itemNum === null) ? this.getNextItemNum() : itemNum;

        // ? Only add ControlType if it's provided
        const nodeAttributes = controlType ? { ControlType: controlType, ...attributes } : attributes;

        return this.buildNode(`Item${actualItemNum}`, nodeAttributes).setNeedsRef(true);
    }

    // ? Creates a StylePriority node
    // ? Returns the created StylePriority XMLNode as an object
    createStylePriorityNode(attributes = {})
    {
        return this.buildNode('StylePriority', attributes).setNeedsRef(true);
    }

    // ? Creates an ExpressionBindings node with given bindings
    // ? Returns the created ExpressionBindings XMLNode as an object
    createExpressionBindings(...bindings)
    {
        const container = this.buildNode('ExpressionBindings', {});

        // ? Reset item numbering for expression bindings
        const savedItemNum = this.currentItemNum;
        this.currentItemNum = 0;

        bindings.forEach(binding =>
        {
            const bindingNode = this.createItemNode(undefined, null,
            {
                EventName: binding.eventName,
                PropertyName: binding.propertyName,
                Expression: binding.expression
            });
            container.addChild(bindingNode);
        });

        // ? Restore item numbering
        this.currentItemNum = savedItemNum;

        return container;
    }
}

//#endregion

//#region Exports

export
{
    XMLNode,
    XMLProcessor
};

//#endregion