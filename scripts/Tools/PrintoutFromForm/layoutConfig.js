// layoutConfig.js
// Centralized layout variables for global use

export const LAYOUT = {
    MARGIN_TOP: 30,
    MARGIN_LEFT: 30,
    MARGIN_RIGHT: 30,
    MARGIN_BOTTOM: 30,
    PAGE_WIDTH: 800,
    PAGE_HEIGHT: 1120,
    VERTICAL_SPACING: 8,
    CONTAINER_PADDING: 0,
    WELL_PADDING: 8,
    COLUMN_PADDING: 8,
    TABLE_CELL_PADDING: 5,
    BAND_PADDING: 0,
    LABEL_VALUE_GAP: 0,
    LABEL_HORIZONTAL_GAP: 2,
    RADIO_OPTION_GAP: 8,
    CHECKBOX_TEXT_GAP: 5,
    CELL_FILL_MIN_RATIO: 0.9,
    CELL_FILL_MAX_GROWTH: 8,
    LABEL_HEIGHT: 30,
    INPUT_HEIGHT: 35,
    DEFAULT_FONT: 'Times New Roman, 5pt',
    VERTICAL_GAP: 8,

    FONT_REPORTHEADER: 'Times New Roman, 5pt, style=Bold',
    FONT_SECTIONHEADER: 'Times New Roman, 5pt, style=Bold',
    FONT_FIELDLABEL: 'Times New Roman, 5pt, style=Bold',
    FONT_FIELDOUTPUT: 'Times New Roman, 5pt'
};

// Attach to window for non-module scripts
if (typeof window !== 'undefined') {
    window.LAYOUT = LAYOUT;
}
