/**
 * Single source of truth for form-builder length/size caps.
 *
 * MIRRORED in apps/web/src/lib/limits.ts. A unit test on each side reads both
 * files and asserts the numbers are identical, so they cannot drift.
 *
 * Keep this file to plain `export const NAME = <integer>;` lines: the drift test parses them.
 */

/** Form title (create, rename, save-as-template name). */
export const FORM_TITLE_MAX = 200;
/** Form description (rich text markers count raw). */
export const FORM_DESCRIPTION_MAX = 5000;
/** Section title. */
export const SECTION_TITLE_MAX = 200;
/** Question label / text-block title (rich text markers count raw). */
export const QUESTION_LABEL_MAX = 500;
/** Question description / hint (rich text markers count raw). */
export const QUESTION_DESCRIPTION_MAX = 2000;
/** Text-block title is QUESTION_LABEL_MAX; its body is longer. */
export const TEXT_BLOCK_DESCRIPTION_MAX = 5000;
/** Option label of a choice question. */
export const OPTION_LABEL_MAX = 500;
/**
 * Option value. The editor derives it from the label, so it must be at least as long.
 */
export const OPTION_VALUE_MAX = 500;
/** Options per choice question. */
export const OPTIONS_PER_QUESTION_MAX = 200;
/** "Other" option label/placeholder and the respondent's typed Other text. */
export const OTHER_TEXT_MAX = 200;
/** Grid row / column label. */
export const GRID_LABEL_MAX = 200;
/** Grid row / column value (derived ids such as row_3). */
export const GRID_VALUE_MAX = 200;
/** Questions per form (reorder payload cap). */
export const QUESTIONS_PER_FORM_MAX = 500;
/** Sections per form. */
export const SECTIONS_PER_FORM_MAX = 100;
/** Image caption. */
export const IMAGE_CAPTION_MAX = 300;
/** Images in a title-and-description block gallery. */
export const IMAGES_PER_BLOCK_MAX = 10;
/** Linear-scale min/max label. */
export const SCALE_LABEL_MAX = 100;
