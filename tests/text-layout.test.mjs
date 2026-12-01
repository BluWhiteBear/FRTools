import { test } from 'node:test';
import assert from 'node:assert/strict';
import { htmlToReportMarkup, ReportTextMeasurer, waitForReportFonts } from '../scripts/Tools/PrintoutFromForm/textLayout.js';
import { ComponentProcessor } from '../scripts/Tools/PrintoutFromForm/componentProcessor.js';
import { XMLProcessor } from '../scripts/Tools/PrintoutFromForm/xmlProcessor.js';
import { LAYOUT } from '../scripts/Tools/PrintoutFromForm/layoutConfig.js';

globalThis.window = { LAYOUT };
const field = (key, extra = {}) => ({ type: 'textfield', key, label: key, input: true, ...extra });
const height = node => Number(node.attributes.SizeF.split(',')[1]);
const y = node => Number(node.attributes.LocationFloat.split(',')[1]);
const controls = node => node.children.find(child => child.type === 'Controls').children;
function processor(calls = []) {
    // Inject an independent measurement result to test how layout consumes it.
    return new ComponentProcessor(new XMLProcessor(), [], { measure(text, width, attrs, minimum, markup) {
        calls.push({ text, width, attrs, markup });
        return String(text).includes('Wrap') ? 90 : minimum;
    } });
}

test('long top labels move their values and the next sibling by the measured height', () => {
    for (const labelPosition of [undefined, 'top', 'bottom', 'left-left', 'right-left']) {
        const p = processor();
        const nodes = p.processComponents([field('first', { label: 'Wrap label', labelPosition }), field('next')], 300);
        const label = nodes.find(node => node.attributes.Name === 'label_first');
        const value = nodes.find(node => node.attributes.Name === 'first');
        assert.equal(height(label), 90);
        assert.equal(label.attributes.WordWrap, 'true');
        assert.equal(label.attributes.CanShrink, 'false');
        if (!labelPosition || labelPosition === 'top') assert.equal(y(value), 90 + LAYOUT.LABEL_VALUE_GAP);
        if (labelPosition === 'bottom') assert.equal(y(label), LAYOUT.INPUT_HEIGHT + LAYOUT.LABEL_VALUE_GAP);
        if (labelPosition?.startsWith('left') || labelPosition?.startsWith('right')) assert.equal(y(value), y(label));
        assert.equal(y(nodes.find(node => node.attributes.Name === 'label_next')),
            Math.max(y(label) + height(label), y(value) + height(value)) + LAYOUT.VERTICAL_SPACING);
    }
});

test('measured height propagates through nested containers and uses full heading width', () => {
    const calls = [], p = processor(calls);
    const [outer, after] = p.processComponents([
        { type: 'panel', key: 'outer', hideLabel: true, components: [
            { type: 'panel', key: 'inner', title: 'Wrap heading', components: [field('value', { label: 'Wrap field' })] }
        ] }, field('after', { hideLabel: true })
    ], 300);
    const inner = controls(outer)[0];
    assert.equal(height(inner), 90 + LAYOUT.LABEL_VALUE_GAP + 90 + LAYOUT.INPUT_HEIGHT + LAYOUT.LABEL_VALUE_GAP);
    assert.equal(height(outer), height(inner));
    assert.equal(y(after), height(outer) + LAYOUT.VERTICAL_SPACING);
    assert.equal(inner.attributes.CanShrink, 'false');
    assert.equal(calls.find(call => call.text === 'Wrap heading').width, 300);
    assert.equal(calls.find(call => call.text === 'Wrap heading').attrs.Font, LAYOUT.FONT_SECTIONHEADER);
});

test('HTML/content is measured once using the exact converted markup, font and padding', () => {
    for (const component of [{ type: 'content', html: '<p>Wrap</p><p><strong>second</strong></p>' },
        { type: 'htmlelement', tag: 'h2', content: 'Wrap heading' }]) {
        const calls = [], p = processor(calls);
        const [text, following] = p.processComponents([{ ...component, key: 'content' }, field('next', { hideLabel: true })], 200);
        assert.equal(height(text), 90);
        assert.equal(y(following), 90 + LAYOUT.VERTICAL_SPACING);
        assert.equal(calls.length, 1);
        assert.equal(calls[0].text, text.attributes.Text);
        assert.equal(calls[0].width, 200);
        assert.equal(calls[0].attrs.Font, text.attributes.Font);
        assert.equal(calls[0].attrs.Padding, text.attributes.Padding);
        assert.equal(calls[0].markup, true);
        assert.equal(text.attributes.WordWrap, 'true');
        assert.equal(text.attributes.Multiline, 'true');
    }
});

test('columns, tables, tabs and grid headers consume measured heights', () => {
    const wrapped = field('value', { label: 'Wrap field' });
    const p = processor();
    const [columns] = p.processComponents([{ type: 'columns', columns: [
        { components: [wrapped] }, { components: [field('short')] }
    ] }], 400);
    assert.equal(height(columns), 90 + LAYOUT.INPUT_HEIGHT + LAYOUT.LABEL_VALUE_GAP);
    const [table] = p.processComponents([{ type: 'table', rows: [[{ components: [wrapped] }]] }], 300);
    assert.equal(height(table), height(columns));
    const [tab] = p.processComponents([{ type: 'tabs', components: [{ label: 'Wrap tab', components: [wrapped] }] }], 300);
    assert.equal(height(tab), 90 + LAYOUT.LABEL_VALUE_GAP + height(columns));
    const [grid] = p.processComponents([{ type: 'datagrid', key: 'grid', components: [wrapped] }], 300);
    assert.equal(height(grid.headerContent[0]), 90);
});

test('HTML conversion preserves blocks, explicit line breaks, escaped literals and nested formatting', () => {
    assert.equal(htmlToReportMarkup('<p>one</p><p>two</p>'), 'one<br>two');
    assert.equal(htmlToReportMarkup('<p>one<br><br>two</p>'), 'one<br><br>two');
    assert.equal(htmlToReportMarkup('&lt;b&gt;literal&lt;/b&gt; &amp; text'), '&lt;b&gt;literal&lt;/b&gt; &amp; text');
    assert.equal(htmlToReportMarkup('<span style="color:red;font-size:16px"><b>bold</b></span>'), '<size=12><color=red><b>bold</b></color></size>');
    assert.equal(htmlToReportMarkup('<p>a</p><p>&nbsp;</p><p>b</p>'), 'a<br>\u00a0<br>b');
    assert.equal(htmlToReportMarkup('<ul><li>&copy; &reg; &hellip; &ndash; &mdash; &bull;</li></ul>'), '\u2022 \u00a9 \u00ae \u2026 \u2013 \u2014 \u2022');
    assert.doesNotMatch(htmlToReportMarkup('<script>alert(1)</script><p onclick="x()">safe</p>'), /alert|onclick/);
});

test('measurement isolates CSS, converts units/padding and invalidates cached font measurements', () => {
    const original = globalThis.document;
    const made = [];
    let measurements = 0;
    const doc = { createTextNode: text => ({ textContent: text }),
        createElement(tag) {
            const element = { tag, style: {}, children: [], isConnected: false,
                appendChild(child) { this.children.push(child); }, replaceChildren() { this.children = []; },
                getBoundingClientRect() { measurements++; return { height: 80 }; },
                remove() { this.isConnected = false; } };
            Object.defineProperty(element, 'innerHTML', { set() { throw new Error('Measurement must not insert uploaded HTML'); } });
            made.push(element); return element;
        }, body: { appendChild(element) { element.isConnected = true; } } };
    globalThis.document = doc;
    try {
        const measurer = new ReportTextMeasurer();
        const attrs = { Font: 'Arial, 12pt, style=Bold, Italic', Padding: '10,10,4,4,200' };
        assert.equal(measurer.measure('<b>text</b>', 200, attrs, 30, true), 85);
        const element = made[0];
        assert.equal(element.style.width, '192px');
        assert.equal(element.style.paddingLeft, '4.8px');
        assert.equal(element.style.fontWeight, 'bold');
        assert.equal(element.style.fontStyle, 'italic');
        assert.ok(element.style.cssText.includes('all:initial'));
        measurer.measure('<b>text</b>', 200, attrs, 30, true);
        assert.equal(measurements, 1);
        measurer.measure('<b>text</b>', 200, { ...attrs, Font: 'Arial, 14pt' }, 30, true);
        assert.equal(measurements, 2);
        measurer.dispose();
        assert.equal(element.isConnected, false);
    } finally { globalThis.document = original; }
});

test('font readiness requests the actual report fonts, with no duplicate waits', async () => {
    const fonts = [];
    await waitForReportFonts(['Arial, 12pt, style=Bold', 'Arial, 12pt, style=Bold'], { fonts: { load: async font => fonts.push(font) } });
    assert.deepEqual(fonts, ['bold 12pt "Arial"']);
});
