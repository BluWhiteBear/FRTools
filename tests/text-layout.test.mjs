import { test } from 'node:test';
import assert from 'node:assert/strict';
import { htmlToReportMarkup, ReportTextMeasurer, waitForReportFonts } from '../scripts/Tools/PrintoutFromForm/textLayout.js';
import { ComponentProcessor } from '../scripts/Tools/PrintoutFromForm/componentProcessor.js';
import { XMLProcessor } from '../scripts/Tools/PrintoutFromForm/xmlProcessor.js';
import { LAYOUT } from '../scripts/Tools/PrintoutFromForm/layoutConfig.js';
import { consentMarkup } from './fixtures/consentText.mjs';
import { readFileSync } from 'node:fs';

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

test('side label and output fill their allocated row with a compact gap', () => {
    for (const labelPosition of ['left-left', 'left-right', 'right-left', 'right-right']) {
        const p = processor();
        p.textMeasurer.measureWidth = () => 42;
        const [label, value] = p.processComponents([field('member', { label: 'Member ID', labelPosition })], 180, 15);
        const w = node => Number(node.attributes.SizeF.split(',')[0]);
        const x = node => Number(node.attributes.LocationFloat.split(',')[0]);
        assert.equal(w(label), 42);
        assert.equal(w(label) + LAYOUT.LABEL_HORIZONTAL_GAP + w(value), 180);
        assert.equal(Math.min(x(label), x(value)), 15);
        assert.equal(Math.max(x(label) + w(label), x(value) + w(value)), 195);
        const left = labelPosition.startsWith('left') ? label : value;
        const right = left === label ? value : label;
        assert.equal(x(right) - x(left) - w(left), 2);
    }
});

test('field outputs use the complete available width for every built-in profile', () => {
    for (const type of ['textfield', 'textarea', 'number', 'select', 'email', 'url', 'phoneNumber', 'address', 'datetime', 'day', 'currency', 'signature']) {
        const p = processor();
        const [value] = p.processComponents([field('value', { type, hideLabel: true })], 137, 12);
        assert.equal(Number(value.attributes.SizeF.split(',')[0]), 137, type);
    }
});

test('checkboxes and radio options explicitly override parent top alignment', () => {
    const p = processor();
    const nodes = p.processComponents([
        field('check', { type: 'checkbox' }),
        field('choice', { type: 'radio', hideLabel: true, inline: true, values: [
            { label: 'Yes', value: 'yes' }, { label: 'No', value: 'no' }
        ] })
    ], 300);
    const check = nodes.find(node => node.attributes.Name === 'check');
    const radio = nodes.find(node => node.attributes.Name === 'radioPanel_choice');
    assert.equal(check.attributes.TextAlignment, 'BottomLeft');
    for (const option of controls(radio)) assert.equal(option.attributes.TextAlignment, 'BottomLeft');
    const xml = new XMLProcessor();
    const output = xml.generateXML(xml.buildNode('Controls', {}, nodes));
    const checkTags = output.match(/<Item\d+\b[^>]*ControlType="XRCheckBox"[^>]*>/g);
    assert.equal(checkTags.length, 3);
    for (const tag of checkTags) assert.match(tag, /TextAlignment="BottomLeft"/);
});

const cellLayout = (type, groups) => type === 'table'
    ? { type, rows: [groups.map(components => ({ components }))] }
    : { type, columns: groups.map(components => ({ width: 12 / groups.length, components })) };
const rowCells = root => root.children[0].children[0].children[0].children;

test('sole checkboxes and outputs retain natural height beside much taller cells', () => {
    for (const type of ['table', 'columns']) {
        const p = processor();
        const [root, following] = p.processComponents([cellLayout(type, [
            [{ type: 'content', key: 'tall', html: 'Wrap content' }],
            [field('county', { type: 'checkbox' }), { type: 'hidden', key: 'hidden' }, { type: 'button', key: 'submit' }],
            [field('other', { hideLabel: true })]
        ]), field('following', { hideLabel: true })], 600);
        const cells = rowCells(root);
        for (const cell of cells) {
            const [child] = controls(cell);
            assert.equal(height(child), cell === cells[0] ? 90 : LAYOUT.INPUT_HEIGHT);
            assert.equal(y(child), 0);
            assert.equal(Number(child.attributes.SizeF.split(',')[0]), 200 - 2 * (type === 'table' ? LAYOUT.TABLE_CELL_PADDING : LAYOUT.COLUMN_PADDING));
        }
        assert.deepEqual(controls(cells[1])[0].attributes.GlyphOptions, { Size: '13,13' });
        assert.equal(y(following), 90 + LAYOUT.VERTICAL_SPACING);
    }
});

test('sole label/output pairs retain natural layout in much taller cells', () => {
    for (const type of ['table', 'columns']) for (const labelPosition of ['top', 'bottom', 'left-left', 'right-left']) {
        const [root] = processor().processComponents([cellLayout(type, [
            [{ type: 'content', key: 'tall', html: 'Wrap content' }],
            [field('value', { labelPosition })]
        ])], 600);
        const children = controls(rowCells(root)[1]);
        const label = children.find(node => node.attributes.Name === 'label_value');
        const value = children.find(node => node.attributes.Name === 'value');
        if (labelPosition === 'top') {
            assert.equal(height(label), LAYOUT.LABEL_HEIGHT);
            assert.equal(y(value), height(label) + LAYOUT.LABEL_VALUE_GAP);
            assert.equal(height(value), LAYOUT.INPUT_HEIGHT);
        } else if (labelPosition === 'bottom') {
            assert.equal(y(label) + height(label), LAYOUT.INPUT_HEIGHT + LAYOUT.LABEL_VALUE_GAP + LAYOUT.LABEL_HEIGHT);
            assert.equal(y(value) + height(value) + LAYOUT.LABEL_VALUE_GAP, y(label));
        } else {
            assert.equal(height(label), LAYOUT.LABEL_HEIGHT);
            assert.equal(height(value), LAYOUT.INPUT_HEIGHT);
            assert.equal(y(label), 0);
            assert.equal(y(value), 0);
        }
    }
});

test('cells with several visible fields retain their original stack and spacing', () => {
    for (const type of ['table', 'columns']) {
        const [root] = processor().processComponents([cellLayout(type, [
            [{ type: 'content', key: 'tall', html: 'Wrap content' }],
            [field('first', { hideLabel: true }), field('second', { hideLabel: true })]
        ])], 600);
        const [first, second] = controls(rowCells(root)[1]);
        assert.equal(height(first), LAYOUT.INPUT_HEIGHT);
        assert.equal(height(second), LAYOUT.INPUT_HEIGHT);
        assert.equal(y(second), LAYOUT.INPUT_HEIGHT + LAYOUT.VERTICAL_SPACING);
        assert.equal(height(root), 90);
    }
});

test('radio groups retain natural height and option arrangement in tall cells', () => {
    for (const inline of [true, false]) {
        const [root] = processor().processComponents([cellLayout('table', [
            [{ type: 'content', key: 'tall', html: 'Wrap content' }],
            [field('radio', { type: 'radio', hideLabel: true, inline, values: [
                { label: 'Yes', value: 'yes' }, { label: 'No', value: 'no' }
            ] })]
        ])], 600);
        const [panel] = controls(rowCells(root)[1]);
        const options = controls(panel);
        assert.equal(height(panel), (inline ? 1 : 2) * LAYOUT.INPUT_HEIGHT);
        assert.equal(panel.attributes.CanShrink, 'false');
        options.forEach(option => assert.deepEqual(option.attributes.GlyphOptions, { Size: '13,13' }));
        if (inline) options.forEach(option => { assert.equal(height(option), LAYOUT.INPUT_HEIGHT); assert.equal(y(option), 0); });
        else {
            options.forEach(option => assert.equal(height(option), LAYOUT.INPUT_HEIGHT));
            assert.equal(y(options[0]), 0);
            assert.equal(y(options[1]) - y(options[0]), LAYOUT.INPUT_HEIGHT);
        }
    }
});

test('inline radio captions determine option width and excess options wrap without overlap', () => {
    const p = processor();
    p.textMeasurer.measureWidth = text => text.length * 5 + 4;
    const radio = width => p.processComponents([field('radio', { type: 'radio', hideLabel: true, inline: true, values: [
        { label: 'A', value: 'a' }, { label: 'B', value: 'b' }, { label: 'A longer option', value: 'long' }
    ] })], width)[0];
    const wide = controls(radio(500));
    const w = node => Number(node.attributes.SizeF.split(',')[0]);
    const x = node => Number(node.attributes.LocationFloat.split(',')[0]);
    assert.ok(w(wide[0]) < 40);
    assert.ok(w(wide[2]) > w(wide[0]));
    assert.equal(x(wide[1]) - x(wide[0]) - w(wide[0]), LAYOUT.RADIO_OPTION_GAP);
    assert.ok(x(wide[2]) + w(wide[2]) < 200);
    const narrow = radio(100), options = controls(narrow);
    assert.ok(y(options[2]) > y(options[1]));
    assert.equal(height(narrow), 2 * LAYOUT.INPUT_HEIGHT + LAYOUT.VERTICAL_SPACING);
    for (const option of options) assert.ok(x(option) + w(option) <= 100);
});

test('wrapped inline radio rows retain natural bounds beside a much taller cell', () => {
    const p = processor();
    p.textMeasurer.measureWidth = () => 80;
    const [root] = p.processComponents([cellLayout('table', [
        [field('tall', { label: 'Wrap label' })],
        [field('choice', { type: 'radio', hideLabel: true, inline: true, values: [
            { label: 'A', value: 'a' }, { label: 'B', value: 'b' }
        ] })]
    ])], 200);
    const [panel] = controls(rowCells(root)[1]);
    const [first, second] = controls(panel);
    assert.equal(height(panel), 2 * LAYOUT.INPUT_HEIGHT + LAYOUT.VERTICAL_SPACING);
    assert.equal(height(first), LAYOUT.INPUT_HEIGHT);
    assert.equal(height(second), LAYOUT.INPUT_HEIGHT);
    assert.ok(y(second) >= y(first) + height(first) + LAYOUT.VERTICAL_SPACING);
    assert.ok(y(second) + height(second) <= height(panel));
});

test('field labels and outputs are bottom aligned, including grid cells', () => {
    const p = processor();
    const [label, value] = p.processComponents([field('name')], 300);
    assert.equal(label.attributes.TextAlignment, 'BottomLeft');
    assert.equal(value.attributes.TextAlignment, 'BottomLeft');
    const [grid] = p.processComponents([{ type: 'datagrid', key: 'grid', components: [field('name')] }], 300);
    for (const table of [...grid.headerContent, ...grid.dataContent]) {
        const cells = table.children[0].children[0].children[0].children;
        assert.ok(cells.every(cell => cell.attributes.TextAlignment === 'BottomLeft'));
    }
});

test('datetime output uses each component display format with safe expression quoting', () => {
    for (const [settings, expected] of [
        [{ format: 'MM/dd/yyyy' }, 'MM/dd/yyyy'],
        [{ format: 'dd/MM/yyyy HH:mm' }, 'dd/MM/yyyy HH:mm'],
        [{ format: 'yyyy-MM-dd', widget: { format: 'MM/dd/yyyy' } }, 'yyyy-MM-dd'],
        [{ widget: { format: 'dd.MM.yyyy' } }, 'dd.MM.yyyy'],
        [{ format: '', enableTime: false }, 'MM/dd/yyyy'],
        [{}, 'MM/dd/yyyy hh:mm tt'],
        [{ format: "dd 'of' MMMM yyyy" }, "dd ''of'' MMMM yyyy"]
    ]) {
        const [value] = processor().processComponents([field('date', { type: 'datetime', hideLabel: true, ...settings })], 300);
        assert.equal(value.children[0].children[0].attributes.Expression, `FormatString('{0:${expected}}', [date])`);
    }
});

test('datetime formats are also preserved in repeating grid cells', () => {
    for (const type of ['datagrid', 'formgrid', 'editgrid']) {
        const [grid] = processor().processComponents([{ type, key: 'dates', components: [
            field('dateOnly', { type: 'datetime', format: 'MM/dd/yyyy' }),
            field('dateTime', { type: 'datetime', format: 'dd-MM-yyyy HH:mm' }), field('ordinary')
        ] }], 600);
        const cells = grid.dataContent[0].children[0].children[0].children[0].children;
        assert.deepEqual(cells.map(cell => cell.children[0].children[0].attributes.Expression), [
            "FormatString('{0:MM/dd/yyyy}', [dateOnly])", "FormatString('{0:dd-MM-yyyy HH:mm}', [dateTime])", '[ordinary]'
        ]);
    }
});

test('signature retains natural frame height and proportional image sizing beside tall content', () => {
    const [root] = processor().processComponents([cellLayout('columns', [
        [field('tall', { label: 'Wrap label' })],
        [field('signature', { type: 'signature', hideLabel: true })]
    ])], 600);
    const [image] = controls(rowCells(root)[1]);
    assert.equal(height(image), 100);
    assert.equal(image.attributes.Sizing, 'ZoomImage');
});

test('long side labels preserve output space and narrow rows stay within bounds', () => {
    for (const available of [1, 8, 75, 300]) {
        const p = processor();
        p.textMeasurer.measureWidth = () => 1000;
        const [label, value] = p.processComponents([field('long', { labelPosition: 'left-left' })], available);
        const width = node => Number(node.attributes.SizeF.split(',')[0]);
        assert.ok(width(value) >= Math.min(1, available));
        assert.ok(Number(value.attributes.LocationFloat.split(',')[0]) + width(value) <= available);
        assert.ok(width(label) <= available / 2);
    }
});

test('fields reach the content edge inside table cells and columns', () => {
    const member = field('member', { label: 'Member ID', labelPosition: 'left-left' });
    for (const component of [
        { type: 'table', rows: [[{ components: [member] }]] },
        { type: 'columns', columns: [{ width: 12, components: [member] }] }
    ]) {
        const p = processor();
        p.textMeasurer.measureWidth = () => 42;
        const [root] = p.processComponents([component], 180);
        const descendants = node => [node, ...(node.children || []).flatMap(descendants)];
        const all = descendants(root);
        const label = all.find(node => node.attributes?.Name === 'label_member');
        const value = all.find(node => node.attributes?.Name === 'member');
        const inset = component.type === 'table' ? LAYOUT.TABLE_CELL_PADDING : LAYOUT.COLUMN_PADDING;
        assert.equal(Number(label.attributes.LocationFloat.split(',')[0]), inset);
        assert.equal(Number(value.attributes.LocationFloat.split(',')[0]) + Number(value.attributes.SizeF.split(',')[0]), 180 - inset);
    }
});

test('the supplied consent section wraps six half-width columns into two printable rows', () => {
    const section = JSON.parse(readFileSync(new URL('./fixtures/consentColumns.json', import.meta.url), 'utf8'));
    const original = JSON.stringify(section), p = processor();
    p.textMeasurer.measureWidth = text => text.length * 3 + 4;
    const [table, following] = p.processComponents([section, field('following', { hideLabel: true })], 750);
    const rows = table.children[0].children;
    assert.equal(rows.length, 2, 'Submit-only third row must not add report space');
    const cells = row => row.children[0].children;
    assert.deepEqual(rows.map(row => cells(row).length), [2, 2]);
    for (const row of rows) for (const cell of cells(row)) {
        assert.equal(Number(cell.attributes.WidthF), 375);
        assert.equal(Number(cell.attributes.Weight), 0.5);
    }
    assert.equal(controls(cells(rows[0])[0])[0].attributes.Name, 'label_txtClientsNameInformed');
    assert.equal(controls(cells(rows[0])[1])[0].attributes.Name, 'chkInformedClientIsMinor');
    const signatureControls = controls(cells(rows[1])[0]);
    const dateControls = controls(cells(rows[1])[1]);
    const dateValue = dateControls.find(node => node.attributes.Name === 'txtInformedSignDate');
    assert.equal(height(dateValue), LAYOUT.INPUT_HEIGHT);
    assert.equal(y(dateValue), LAYOUT.LABEL_HEIGHT + LAYOUT.LABEL_VALUE_GAP);
    const image = signatureControls.find(node => node.attributes.Name === 'signature6');
    assert.equal(Number(image.attributes.SizeF.split(',')[0]), 359);
    const options = controls(signatureControls.find(node => node.attributes.Name === 'radioPanel_rdoInformedSignatureOf'));
    assert.ok(options.every(option => y(option) === 0));
    assert.ok(Number(rows[0].attributes.Weight) < Number(rows[1].attributes.Weight));
    assert.equal(height(table), rows.reduce((sum, row) => sum + Number(row.attributes.Weight), 0));
    assert.equal(y(following), height(table) + LAYOUT.VERTICAL_SPACING);
    assert.equal(JSON.stringify(section), original);
});

test('incomplete column rows and offsets retain their intended blank width', () => {
    const [table] = processor().processComponents([{ type: 'columns', columns: [
        { width: 4, offset: 2, components: [field('value', { hideLabel: true })] }
    ] }], 120);
    const cells = rowCells(table);
    assert.deepEqual(cells.map(cell => Number(cell.attributes.WidthF)), [20, 40, 60]);
    assert.equal(Number(controls(cells[1])[0].attributes.SizeF.split(',')[0]), 40 - 2 * LAYOUT.COLUMN_PADDING);
    const [wrapped] = processor().processComponents([{ type: 'columns', columns: Array.from({ length: 3 }, (_, i) => ({
        width: 6, components: [field('v' + i, { hideLabel: true })]
    })) }], 120);
    assert.equal(wrapped.children[0].children.length, 2);
    assert.ok(wrapped.children[0].children[1].children[0].children[1].attributes.Name.endsWith('_column_remaining_1'));
});

test('column table, row and cell names are unique across repeated keys and nested layouts', () => {
    const schema = [
        { type: 'columns', key: 'reused', columns: [
            { width: 4, offset: 2, components: [field('first')] },
            { width: 6, components: [field('second')] },
            { width: 6, components: [field('third')] }
        ] },
        { type: 'columns', key: 'reused', columns: [
            { width: 6, components: [{ type: 'columns', key: 'nested', columns: [
                { width: 4, offset: 2, components: [field('fourth')] }
            ] }] }
        ] }
    ];
    const collect = nodes => nodes.flatMap(node => [
        ...(node.attributes?.ControlType === 'XRTableCell' ? [node.attributes.Name] : []),
        ...collect(node.children || [])
    ]);
    const rendered = processor().processComponents(schema, 600);
    const names = collect(rendered);
    const allNames = nodes => nodes.flatMap(node => [
        ...(node.attributes?.Name ? [node.attributes.Name] : []), ...allNames(node.children || [])
    ]);
    const controlNames = allNames(rendered);
    assert.equal(new Set(controlNames).size, controlNames.length);
    assert.notEqual(rendered[0].attributes.Name, rendered[1].attributes.Name);
    assert.ok(names.length >= 8);
    assert.equal(new Set(names).size, names.length);
    assert.ok(names.every(name => /^columns_\d+_column_/.test(name)));
    assert.ok(names.some(name => name.includes('_column_offset_')));
    assert.ok(names.some(name => name.includes('_column_remaining_')));
    assert.deepEqual(collect(processor().processComponents(schema, 600)), names);
});

test('near-full sole fields absorb small gaps but respect both fill thresholds', () => {
    const cases = [
        { natural: 90, available: 98, expected: 98 },
        { natural: 89, available: 100, expected: 89 },
        { natural: 900, available: 1000, expected: 900 },
        { natural: 100, available: 109, expected: 100 },
        { natural: 35, available: 38, expected: 38 }
    ];
    for (const type of ['table', 'columns']) for (const { natural, available, expected } of cases) {
        const p = new ComponentProcessor(new XMLProcessor(), [], {
            measure: text => text === 'neighbor' ? available : natural
        });
        const [table] = p.processComponents([cellLayout(type, [
            [{ type: 'content', key: 'neighbor', html: 'neighbor' }],
            [{ type: 'content', key: 'target', html: 'target' }]
        ])], 600);
        assert.equal(height(controls(rowCells(table)[1])[0]), expected, `${type}: ${natural}/${available}`);
    }
});

test('near-full label/value pairs close small gaps for all label positions', () => {
    for (const position of ['top', 'bottom', 'left-left', 'right-left']) {
        const p = new ComponentProcessor(new XMLProcessor(), [], { measure(text, width, attrs, minimum) {
            return text === 'neighbor' ? (/^(left|right)-/.test(position) ? 38 : 70) : minimum;
        } });
        const [table] = p.processComponents([cellLayout('table', [
            [{ type: 'content', key: 'neighbor', html: 'neighbor' }], [field('value', { labelPosition: position })]
        ])], 600);
        const nodes = controls(rowCells(table)[1]);
        assert.equal(Math.max(...nodes.map(node => y(node) + height(node))), /^(left|right)-/.test(position) ? 38 : 70);
    }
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

test('grid headers serialize the tallest measured cell as both row and table height', () => {
    const title = 'Family/Household members (Please list all members in your household) and age for each number';
    for (const type of ['datagrid', 'formgrid', 'editgrid']) {
        const xml = new XMLProcessor(), calls = [];
        const p = new ComponentProcessor(xml, [], { measure(text, width, attrs, minimum, markup) {
            calls.push({ text, width, attrs, markup });
            return text.includes('Family/Household') ? 90 : minimum;
        } });
        const [grid] = p.processComponents([{ type, key: 'family', components: [
            field('name', { label: '<b>' + title + '</b>' }), field('age'), field('hidden', { hidden: true })
        ] }], 300);
        const table = grid.headerContent[0];
        const row = table.children[0].children[0];
        assert.equal(height(table), 90);
        assert.equal(row.attributes.HeightF, 90);
        assert.equal(row.children[0].children.length, 2);
        assert.ok(calls.every(call => call.width === 150 && call.markup));
        assert.equal(calls[0].text, '<b>' + title + '</b>');
        assert.equal(calls[0].attrs.Padding, '5,5,5,5,100');
        assert.equal(calls[0].attrs.CanGrow, 'true');
        assert.equal(table.attributes.CanGrow, 'true');
        const serialized = xml.generateXML(table);
        assert.match(serialized, /SizeF="300,90"/);
        assert.match(serialized, /HeightF="90"/);
        assert.match(serialized, /AllowMarkupText="true"/);
    }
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
                getBoundingClientRect() { measurements++; return { height: 80, width: 96 }; },
                remove() { this.isConnected = false; } };
            Object.defineProperty(element, 'innerHTML', { set() { throw new Error('Measurement must not insert uploaded HTML'); } });
            made.push(element); return element;
        }, body: { appendChild(element) { element.isConnected = true; } } };
    globalThis.document = doc;
    try {
        const measurer = new ReportTextMeasurer();
        const attrs = { Font: 'Arial, 12pt, style=Bold, Italic', Padding: '10,10,4,4,200' };
        assert.equal(measurer.measure('<b>text</b>', 200, attrs, 30, true), 81);
        const element = made[0];
        assert.equal(element.style.width, '200px');
        assert.equal(element.style.paddingLeft, '5px');
        assert.equal(element.style.fontSize, 12 * 100 / 72 + 'px');
        assert.equal(element.style.fontWeight, 'bold');
        assert.equal(element.style.fontStyle, 'italic');
        assert.ok(element.style.cssText.includes('all:initial'));
        measurer.measure('<b>text</b>', 200, attrs, 30, true);
        assert.equal(measurements, 1);
        measurer.measure('<b>text</b>', 200, { ...attrs, Font: 'Arial, 14pt' }, 30, true);
        assert.equal(measurements, 2);
        assert.equal(measurer.measureWidth('Member ID', attrs), 97);
        assert.equal(element.style.width, 'max-content');
        assert.equal(element.style.whiteSpace, 'pre');
        assert.equal(measurer.measureWidth('Member ID', attrs), 97);
        assert.equal(measurements, 3);
        const snapped = new ReportTextMeasurer(undefined, { snapGridSize: 10 });
        assert.equal(snapped.measure('<size=24>text</size>', 177, attrs, 30, true), 90);
        assert.equal(snapped.element.style.width, '180px');
        assert.equal(made.find(node => node.style.fontSize === 24 * 100 / 72 + 'px')?.tag, 'span');
        snapped.dispose();
        measurer.dispose();
        assert.equal(element.isConnected, false);
    } finally { globalThis.document = original; }
});

test('font readiness requests the actual report fonts, with no duplicate waits', async () => {
    const fonts = [];
    await waitForReportFonts(['Arial, 12pt, style=Bold', 'Arial, 12pt, style=Bold'], { fonts: { load: async font => fonts.push(font) } });
    assert.deepEqual(fonts, ['bold 12pt "Arial"']);
});

test('consent HTML reserves its complete measured height before grid layout and moves following fields', () => {
    const originalDocument = globalThis.document, originalFont = LAYOUT.FONT_FIELDOUTPUT;
    globalThis.document = {
        createTextNode: text => ({ textContent: text }),
        createElement: () => ({ style: {}, children: [], appendChild(node) { this.children.push(node); },
            replaceChildren() { this.children = []; }, getBoundingClientRect() { return { height: 63 }; }, remove() {} }),
        body: { appendChild(element) { element.isConnected = true; } }
    };
    LAYOUT.FONT_FIELDOUTPUT = 'Times New Roman, 8pt';
    const p = new ComponentProcessor(new XMLProcessor(), [], null, { snapGridSize: 10 });
    try {
        const [html, following] = p.processComponents([
            { type: 'content', key: 'html1', html: consentMarkup }, field('following', { hideLabel: true })
        ], 750);
        // Independent geometry above represents a measured block between grid
        // steps. Reserve 70 before positioning; nearest-grid 60 would clip it.
        assert.equal(height(html), 70);
        assert.equal(y(following), 70 + LAYOUT.VERTICAL_SPACING);
        assert.equal(html.attributes.Text, consentMarkup);
        assert.equal(html.attributes.Font, 'Times New Roman, 8pt');
        assert.equal(p.textMeasurer.element.style.width, '750px');
        assert.equal(p.textMeasurer.element.style.fontSize, 8 * 100 / 72 + 'px');
    } finally { p.dispose(); globalThis.document = originalDocument; LAYOUT.FONT_FIELDOUTPUT = originalFont; }
});
