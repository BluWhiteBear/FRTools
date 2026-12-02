// Static text layout for reports in hundredths of an inch. HTML is first
// converted to the subset emitted to DevExpress; that exact markup is measured.
export const WRAPPING_TEXT = { WordWrap: 'true', Multiline: 'true', CanGrow: 'true', CanShrink: 'false' };

const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', copy: '©', reg: '®', hellip: '…', ndash: '–', mdash: '—', bull: '•' };
export function decodeText(text) {
    return String(text).replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (original, entity) => {
        if (entity[0] !== '#') return entities[entity.toLowerCase()] ?? original;
        const code = entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
        return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '\ufffd';
    });
}
const escape = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const colorValue = value => /^(?:#[\da-f]{3,8}|[a-z]+|\d+(?:,\s*\d+){2,3})$/i.test(value) ? value : null;

export function htmlToReportMarkup(html) {
    const source = String(html || '').replace(/<(script|style|iframe|object)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '').replace(/<!--[\s\S]*?-->/g, '');
    const out = [], stack = [];
    let lineStart = true;
    const emit = (value, boundary = false) => out.push({ value, boundary });
    const newline = (explicit = false) => {
        if (explicit || !lineStart) { emit('<br>', !explicit); lineStart = true; }
    };
    const blocks = new Set(['p', 'div', 'section', 'article', 'blockquote', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
    for (const token of source.match(/<[^>]*>|[^<]+|</g) || []) {
        const closing = /^<\/\s*([\w-]+)/.exec(token);
        const opening = /^<\s*([\w-]+)\b([^>]*)>/.exec(token);
        if (closing) {
            const tag = closing[1].toLowerCase();
            const index = stack.findLastIndex(entry => entry.tag === tag);
            if (index >= 0) while (stack.length > index) stack.pop().closes.forEach(emitValue => emit(emitValue));
            if (blocks.has(tag)) newline();
        } else if (opening) {
            const tag = opening[1].toLowerCase(), attrs = opening[2];
            if (tag === 'br') { newline(true); continue; }
            if (blocks.has(tag)) newline();
            if (tag === 'li') { emit('• '); lineStart = false; }
            const wrappers = [];
            const mapped = { strong: 'b', em: 'i', del: 's', strike: 's' }[tag] || tag;
            if (['b', 'i', 'u', 's', 'sub', 'sup'].includes(mapped)) wrappers.push([`<${mapped}>`, `</${mapped}>`]);
            const style = /\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
            const css = Object.fromEntries((style?.[1] || style?.[2] || '').split(';').map(rule => {
                const colon = rule.indexOf(':');
                return [rule.slice(0, colon).trim().toLowerCase(), rule.slice(colon + 1).trim()];
            }).filter(([key]) => key));
            const headingSize = { h1: 14, h2: 12, h3: 11, h4: 10, h5: 9, h6: 8 }[tag];
            const fontSize = /^(\d+(?:\.\d+)?)(pt|px)$/i.exec(css['font-size'] || '');
            const size = fontSize ? Number(fontSize[1]) * (fontSize[2].toLowerCase() === 'px' ? 0.75 : 1) : headingSize;
            if (size > 0 && size <= 500) wrappers.push([`<size=${size}>`, '</size>']);
            const color = colorValue(css.color || '');
            if (color) wrappers.push([`<color=${color}>`, '</color>']);
            if (headingSize || /^(bold|[6-9]00)$/i.test(css['font-weight'] || '')) wrappers.push(['<b>', '</b>']);
            if (css['font-style'] === 'italic') wrappers.push(['<i>', '</i>']);
            wrappers.forEach(([open]) => emit(open));
            if (!/\/\s*$/.test(attrs) && !['img', 'hr', 'input', 'meta', 'link', 'wbr'].includes(tag)) stack.push({ tag, closes: wrappers.map(([, close]) => close).reverse() });
        } else {
            const text = decodeText(token).replace(/[\t\r\n\f ]+/g, ' ');
            const visible = text.replace(/[\t\r\n\f ]/g, '').length > 0;
            if (lineStart && !visible) continue;
            emit(escape(text));
            if (visible) lineStart = false;
        }
    }
    while (stack.length) stack.pop().closes.forEach(value => emit(value));
    // Drop only synthetic block-boundary breaks, retaining explicit trailing BRs.
    while (out.at(-1)?.boundary) out.pop();
    return out.map(part => part.value).join('');
}

// Build safe measurement DOM from report markup. No uploaded HTML, attributes,
// event handlers, URLs, or CSS are ever inserted via innerHTML here.
export function appendReportMarkup(parent, markup, doc) {
    const stack = [parent];
    for (const token of String(markup).match(/<[^>]*>|[^<]+|</g) || []) {
        const close = /^<\/(b|i|u|s|sub|sup|size|color)>$/i.exec(token);
        const open = /^<(b|i|u|s|sub|sup|br|size|color)(?:=([^>]+))?>$/i.exec(token);
        if (close) { if (stack.length > 1) stack.pop(); }
        else if (open) {
            const tag = open[1].toLowerCase();
            const element = doc.createElement(['size', 'color'].includes(tag) ? 'span' : tag);
            element.style.all = 'revert';
            if (tag === 'size' && Number(open[2]) > 0) element.style.fontSize = Number(open[2]) * 100 / 72 + 'px';
            if (tag === 'color' && colorValue(open[2] || '')) {
                const color = open[2];
                element.style.color = /^\d+,/.test(color) ? 'rgb(' + color + ')' : color;
            }
            stack.at(-1).appendChild(element);
            if (tag !== 'br') stack.push(element);
        } else stack.at(-1).appendChild(doc.createTextNode(decodeText(token)));
    }
}

export async function waitForReportFonts(fonts, doc = globalThis.document) {
    if (!doc?.fonts?.load) return;
    await Promise.all([...new Set(fonts)].map(font => {
        const match = /^\s*(.+?),\s*([\d.]+)pt(.*)$/i.exec(font);
        if (!match) return;
        const css = (/italic/i.test(match[3]) ? 'italic ' : '') + (/bold/i.test(match[3]) ? 'bold ' : '') +
            match[2] + 'pt "' + match[1].replace(/"/g, '') + '"';
        return doc.fonts.load(css);
    }));
}

export class ReportTextMeasurer {
    constructor(onUnavailable = () => {}, { snapGridSize = 0 } = {}) {
        this.onUnavailable = onUnavailable;
        this.cache = new Map();
        this.snapGridSize = Number.isFinite(snapGridSize) && snapGridSize > 0 ? snapGridSize : 0;
    }
    measureWidth(text, attributes) {
        // Font-based fallback is used only when browser geometry is unavailable.
        const points = Number(/,\s*([\d.]+)pt/i.exec(attributes.Font || '')?.[1]) || 5;
        const padding = (attributes.Padding || '0,0,0,0,100').split(',').map(Number);
        const fallback = Math.ceil(String(text).length * points * 100 / 72 * 0.6 +
            ((padding[0] || 0) + (padding[1] || 0)) * 100 / (padding[4] || 100) + 1);
        return this.measure(text, 0, attributes, fallback, false, 'width');
    }
    measure(text, width, attributes, minimum, markup = false, dimension = 'height') {
        // Match final serialized width before wrapping. Reserve complete grid
        // steps before layout so later snapping cannot shrink measured text.
        if (dimension === 'height' && this.snapGridSize) width = Math.max(this.snapGridSize, Math.round(width / this.snapGridSize) * this.snapGridSize);
        const key = JSON.stringify([dimension, text, width, attributes.Font, attributes.Padding, attributes.Borders, minimum, markup]);
        if (this.cache.has(key)) return this.cache.get(key);
        const doc = globalThis.document;
        this.element ||= doc?.createElement('div');
        const element = this.element;
        if (!element?.getBoundingClientRect || !doc?.createTextNode || !doc?.body) {
            if (!this.warned) { this.warned = true; this.onUnavailable(); }
            return minimum;
        }
        const font = /^\s*(.+?),\s*([\d.]+)pt(.*)$/i.exec(attributes.Font || 'Times New Roman, 5pt');
        const padding = (attributes.Padding || '0,0,0,0,100').split(',').map(Number);
        // The viewer lays out in 100 report units/inch, then scales the entire
        // page to CSS pixels. Measure at that same scale to match font rounding.
        const factor = 100 / (padding[4] || 100);
        element.style.cssText = 'all:initial;position:fixed;left:-100000px;top:0;visibility:hidden;display:block;box-sizing:border-box;height:auto;min-height:0;margin:0;border:0;white-space:pre-wrap;overflow-wrap:break-word;word-break:normal;line-height:normal;';
        Object.assign(element.style, {
            width: Math.max(1, width) + 'px',
            fontFamily: font?.[1] || 'Times New Roman', fontSize: (Number(font?.[2]) || 5) * 100 / 72 + 'px',
            fontWeight: /bold/i.test(font?.[3] || '') ? 'bold' : 'normal',
            fontStyle: /italic/i.test(font?.[3] || '') ? 'italic' : 'normal',
            paddingLeft: (padding[0] || 0) * factor + 'px', paddingRight: (padding[1] || 0) * factor + 'px',
            paddingTop: (padding[2] || 0) * factor + 'px', paddingBottom: (padding[3] || 0) * factor + 'px'
        });
        if (dimension === 'width') {
            element.style.width = 'max-content';
            element.style.whiteSpace = 'pre';
        }
        const sides = (attributes.Borders || '').toLowerCase();
        for (const side of ['Top', 'Bottom', 'Left', 'Right']) if (sides === 'all' || sides.includes(side.toLowerCase())) element.style['border' + side] = (100 / 96) + 'px solid transparent';
        element.replaceChildren();
        if (markup) appendReportMarkup(element, text, doc);
        else element.textContent = String(text || '');
        if (!element.isConnected) doc.body.appendChild(element);
        const pixels = element.getBoundingClientRect()[dimension];
        const size = Math.ceil(pixels + 1);
        let result = dimension === 'width' ? size : Math.max(minimum, size);
        if (dimension === 'height' && this.snapGridSize) result = Math.ceil(result / this.snapGridSize) * this.snapGridSize;
        if ((!pixels && text) || !Number.isFinite(pixels)) {
            if (!this.warned) { this.warned = true; this.onUnavailable(); }
            return minimum;
        }
        element.replaceChildren();
        this.cache.set(key, result);
        return result;
    }
    dispose() { this.element?.remove(); this.cache.clear(); }
}
