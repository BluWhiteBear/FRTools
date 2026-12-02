# Component mapping guide

The main Printout From Form converter has one mapping registry. There is no
second string-template renderer to keep in sync.

| File | Edit here when changing… |
|---|---|
| `componentMappings.js` | A Form.io type's renderer, profile, datasource type, label policy, alias, or field expression |
| `definitions/fieldControls.js` | DevExpress control type, appearance, dimensions, or child control presentation |
| `definitions/layoutControls.js` | Panel, column, table, and tab control attributes |
| `devexpress-definitions.js` | Profile resolution, shared label styles, and sizing helpers |
| `componentProcessor.js` | Structural algorithms that build and position controls |

These are JavaScript modules rather than JSON because profiles need live getters
for settings, and bindings need expression functions. No build step is required.
All dimensions use report units (hundredths of an inch).

## Spacing and padding

`layoutConfig.js` owns spacing defaults. `VERTICAL_SPACING` is a gap **between**
visible sibling components, with no trailing gap after the final child. Report
flow sections similarly receive one separating gap. Label/value spacing uses
`LABEL_VALUE_GAP` and `LABEL_HORIZONTAL_GAP`, independently of section spacing.
The default horizontal label gap is 2 report units. Built-in field profiles use
the complete allocated width; a side label and output share that width. Side
labels use their measured single-line text width, capped at half the row so
long labels leave room for values. The output fills the remaining width. Column
and cell insets still apply once around the pair. Custom profiles may explicitly
set `widthMultiplier` when a narrower output is intended.

Form.io column widths are spans in a 12-unit grid, not relative weights. A
6-unit column uses half the report width, and additional columns wrap when
their spans exceed 12. `getColumnRows` owns that planning, including offsets.
The builder emits an XRTableRow per printable wrapped row; spacer cells preserve
offsets and incomplete rows. Each row calculates its own height and applies
single-field filling independently, with one vertical gap between rows.
Empty and submit-only rows add no print space. The consent-section fixture
checks six 6-unit columns: the first four become two rows of halves; the final
submit/empty pair is omitted.
Column table and cell names include a per-conversion layout identifier, including offset
and trailing spacer cells. This keeps names unique across multiple or nested
Columns components even when their Form.io component keys repeat.

Once all cells in a table row or column layout have been measured,
`fillSingleFieldCell` expands a sole visible field only when its natural layout
occupies at least `CELL_FILL_MIN_RATIO` (0.9) of the usable row height and no
individual control would gain more than `CELL_FILL_MAX_GROWTH` (8 report units).
These defaults close small gaps without stretching short fields beside large
signature/content blocks. Otherwise, the field keeps its natural height and
position. Horizontal width filling is independent of this vertical threshold.
Hidden and skipped components do not count as occupants. A field's label and
output are one logical occupant: side labels share its height, while top/bottom
labels retain their measured height and the output uses the remaining space.
Multiple visible fields keep their stacked layout. Nested structural components
keep their own layout rules. Checkbox glyph sizes and picture sizing modes are
unchanged; only their control frames expand. Inline radio options fill the
expanded frame; vertical option lists stay together and are centered inside it.

Field labels, outputs, and checkbox captions use `BottomLeft` alignment. Inline
radio options use measured caption widths plus glyph width and text padding,
separated by `RADIO_OPTION_GAP` (8 report units). `CHECKBOX_TEXT_GAP` reserves 5
units between glyph and caption. Options that cannot fit wrap into another row;
their panel and enclosing layouts grow to accommodate the additional rows.

## Signature data

The signature mapping defines a derived value with suffix `Sig` and a 22-character
prefix removal. A signature with key `approval` retains its original datasource
column and adds `approvalSig`. SQL projects
`SUBSTRING(main.[approval], 23, LEN(main.[approval])) AS [approvalSig]`; the embedded
datasource schema exposes the derived string and the picture's `ImageSource`
expression uses `[approvalSig]`. Grid procedures apply the same policy in their
own datasource scope, including the dialog alias for linked FormGrids. Colliding
field names produce a conversion error. Empty and null values do not require a
negative substring length. This deliberately strips the fixed prefix provided
by the application; it does not infer other data-URL prefix lengths.

Plain panels, fieldsets, and tab panes default to `CONTAINER_PADDING: 0` so
nesting a grouping wrapper does not enlarge the layout. Bordered wells use
`WELL_PADDING: 8`; each deliberately nested well has its own visible inset.
Columns and tables use horizontal cell insets of 8 and 5 respectively, with no
implicit vertical inset. `BAND_PADDING` defaults to zero.

`definitions/layoutControls.js` exposes these values through live `insets`
getters. Builders apply them to child coordinates and available width exactly
once. Layout containers serialize `Padding="0,0,0,0,100"` to avoid a second
DevExpress inset. Ordinary field and grid-cell text padding remains in their
presentation profiles. Container height is the actual child extent plus its
bottom inset, without adding a second estimate or trailing sibling gap. Empty
untitled panels are omitted. Titles and field labels still occupy their own
configured minimum height and intentionally increase the report height.

## Wrapped static text

`textLayout.js` owns text measurement and HTML-to-report markup conversion.
Labels, section titles, grid headers, and HTML/content blocks are measured at
their final width using the report font, text padding, and supported markup.
`LABEL_HEIGHT` and `INPUT_HEIGHT` are minimum heights. Taller text changes the
child extent, which resizes enclosing layouts and moves following siblings.
Side labels share a row with the value; the taller control sets the row height.
Grid headers measure each emitted cell's markup, font, and padding at its share
of the table width. The tallest cell sets both `XRTableRow.HeightF` and table
`SizeF`; the enclosing group header band uses that complete table extent.
Header cells and tables enable growth for native DevExpress font differences.

The upload and settings paths wait for report fonts before conversion. Browser
measurements use the same report-coordinate font scale as the viewer (100 units
per inch); the viewer converts the whole page to CSS pixels with its page zoom.
Measurement runs outside preview containers and is isolated from page CSS.
The viewer explicitly uses normal font line spacing so website line-height
styles cannot enlarge report paragraphs. With Align to Grid enabled, text is
measured at its final snapped width and height is rounded upward to complete
grid steps before placing siblings and sizing parents. Generated text enables `WordWrap`,
`Multiline`, and `CanGrow`; panels retain `CanShrink: false`. Browser and native
DevExpress font metrics can differ, so check the generated report in DevExpress.

HTML conversion preserves paragraph/list boundaries and explicit line breaks,
and translates supported emphasis, color, and point sizes into DevExpress
markup. Uploaded HTML is never inserted directly into the measurement DOM.
Arbitrary browser CSS, images, and interactive HTML are not rendered by this
text-only projection. Change conversion and measurement together so both see
the same markup. Run `tests/text-layout.test.mjs` for geometry/markup checks and
open `tests/text-layout.browser.html` over HTTP for actual browser font checks.

## Add a regular input component

Add an entry to `COMPONENT_MAPPINGS`. Reuse a target profile when possible:

```js
customAmount: {
    profile: 'number',
    renderer: 'field',
    dataType: 'Decimal',
    dataField: true,
    requiresLabel: true,
    expression: key => `Round([${key}], 2)`
}
```

This entry drives both rendering and datasource discovery. No processor switch
or datasource type table needs updating. The `input: true` and `key` properties
are still required on the Form.io component to collect a datasource field.

If appearance differs, add a new profile to `FIELD_CONTROLS` and reference it:

```js
amountWithBorder: {
    controlType: 'XRLabel',
    get defaultHeight() { return LAYOUT.INPUT_HEIGHT; },
    widthMultiplier: 0.5,
    attributes: {
        Borders: 'All',
        Padding: '2,2,0,0,100',
        TextAlignment: 'MiddleRight'
    }
}
```

Keep Form.io keys, aliases, datasource types, and field expressions out of the
target presentation profile. Profiles can be shared by several mappings. Use
getters for settings-dependent values so regeneration reads current settings.

## Mapping properties

| Property | Meaning |
|---|---|
| `profile` | Key in `FIELD_CONTROLS` |
| `renderer` | `field`, `container`, `columns`, `table`, `tabs`, `grid`, `subreport`, or `skip` |
| `layout` | Key in `LAYOUT_CONTROLS`, for structural layouts |
| `dataField` | Whether this type contributes a scalar datasource field |
| `dataType` | DevExpress datasource type; defaults to `String` |
| `requiresLabel` | Generate a separate label control |
| `useTextAsLabel` | Put the component label on the value control |
| `useContentAsText` / `useHtmlAsText` | Render static markup instead of a data binding |
| `expression` | Function accepting a field key and returning a DevExpress expression |
| `formatInGrid` | Apply the mapping's expression to repeating grid cells (for example, date display formats) |
| `alias` | Reuse another complete mapping (for example, Edit Grid uses Data Grid) |

Unknown input types retain textfield fallback with a conversion warning. An alias
is a complete reuse; use a separate explicit entry to customize behavior.

Expression functions receive `(key, component)` so formatting can use the source
component's settings. Date/time fields use `format`, then `widget.format`, in
standalone fields and grid cells. With neither supplied, date-only fields
(`enableTime: false`) default to `MM/dd/yyyy`; other date/time fields retain
`MM/dd/yyyy hh:mm tt`. Format text is copied as configured and apostrophes are
escaped for the DevExpress expression string literal.

## Structural components

New layouts and repeating structures may need a builder in `ComponentProcessor`.
Register their renderer and layout profile here; keep coordinate calculations,
collection construction, and report-band algorithms in the builder. A registry
entry alone cannot implement a new structural algorithm.

Grid cells are text-based projections of fields; their text bindings intentionally
differ from standalone checkbox/image controls. Subreport sources, SQL backend
mapping, conditional logic, and nested data limitations remain as described in
the repository README. This refactor does not expand that support.

Run `node --experimental-default-type=module --test tests/printout.test.mjs`.
Tests check registry references, existing conversion behavior, and adding a new
field mapping without processor edits. The separately embedded Mini Printout
Module still owns an independent core and does not consume this registry.
