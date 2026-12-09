/**
 * The characters components draw with, by name. An app gives its own to `runApp` as `glyphs`,
 * and one instance takes its own in its `glyphs` prop; each needs only the ones it changes.
 * A glyph can be several characters, and a wide one: the parts beside it make room.
 * @experimental
 */
interface Glyphs {
  /** A checked and an unchecked box, in a `CheckboxGroup`. */
  checked: string
  unchecked: string
  /** The chosen item and the others, in a `RadioGroup`. */
  radioOn: string
  radioOff: string
  /** A `Switch` that is on, and off. */
  switchOn: string
  switchOff: string
  /** Before a `Tree` node whose children are shown, and hidden. */
  expanded: string
  collapsed: string
  /** After a `Select`'s field while its list is open, and closed. */
  selectOpen: string
  selectClosed: string
  /** Before the chosen item in a `Select`'s list. */
  selected: string
  /** After a chosen row in a `Listbox`, at its right edge. Nothing when it's "". */
  check: string
  /** A `Slider`'s track before its knob and after it, and the knob. One cell each. */
  sliderFilled: string
  sliderEmpty: string
  sliderKnob: string
  /** A `ScrollArea`'s bar: the part in view, and the rest. One cell each. */
  scrollThumb: string
  scrollTrack: string
  /** Before and after a `Button`'s label and its padding. */
  buttonStart: string
  buttonEnd: string
  /** A `Dialog`'s border: `rounded`, `single`, `double`, `heavy` or `ascii`, or `none`. */
  border: "rounded" | "single" | "double" | "heavy" | "ascii" | "none"
}

/**
 * The glyphs components draw with unless they're given others.
 * @experimental
 */
const defaultGlyphs: Glyphs = {
  checked: "◼",
  unchecked: "◻",
  radioOn: "◉",
  radioOff: "○",
  switchOn: "━━●",
  switchOff: "○──",
  expanded: "▾",
  collapsed: "▸",
  selectOpen: "▴",
  selectClosed: "▾",
  selected: "✓",
  check: "✓",
  sliderFilled: "━",
  sliderEmpty: "─",
  sliderKnob: "●",
  scrollThumb: "┃",
  scrollTrack: " ",
  buttonStart: "[",
  buttonEnd: "]",
  border: "rounded",
}

/**
 * The glyphs components drew with before this look: `runApp({ glyphs: classicGlyphs })`, or the whole
 * look with `classic`.
 * @experimental
 */
const classicGlyphs: Glyphs = {
  checked: "◼",
  unchecked: "◻",
  radioOn: "◉",
  radioOff: "○",
  switchOn: "[●]",
  switchOff: "[ ]",
  expanded: "▾",
  collapsed: "▸",
  selectOpen: "▾",
  selectClosed: "▸",
  selected: "●",
  check: "",
  sliderFilled: "━",
  sliderEmpty: "─",
  sliderKnob: "●",
  scrollThumb: "┃",
  scrollTrack: "│",
  buttonStart: "[",
  buttonEnd: "]",
  border: "rounded",
}

/**
 * Glyphs from the characters every terminal and font has, for where the default ones don't
 * draw: `runApp({ glyphs: asciiGlyphs })`.
 * @experimental
 */
const asciiGlyphs: Glyphs = {
  checked: "[x]",
  unchecked: "[ ]",
  radioOn: "(*)",
  radioOff: "( )",
  switchOn: "[on ]",
  switchOff: "[off]",
  expanded: "v",
  collapsed: ">",
  selectOpen: "v",
  selectClosed: ">",
  selected: "*",
  check: "*",
  sliderFilled: "=",
  sliderEmpty: "-",
  sliderKnob: "O",
  scrollThumb: "#",
  scrollTrack: "|",
  buttonStart: "[",
  buttonEnd: "]",
  border: "ascii",
}

/**
 * Glyphs over others: each one `over` gives takes the place of `glyphs`'s. The glyphs
 * themselves when it's given none.
 * @experimental
 */
function mergeGlyphs(glyphs: Glyphs, over: Partial<Glyphs> | undefined): Glyphs {
  if (!over) {
    return glyphs
  }
  // Written out, so the result has one shape: a spread builds it key by key at run time.
  return {
    checked: over.checked ?? glyphs.checked,
    unchecked: over.unchecked ?? glyphs.unchecked,
    radioOn: over.radioOn ?? glyphs.radioOn,
    radioOff: over.radioOff ?? glyphs.radioOff,
    switchOn: over.switchOn ?? glyphs.switchOn,
    switchOff: over.switchOff ?? glyphs.switchOff,
    expanded: over.expanded ?? glyphs.expanded,
    collapsed: over.collapsed ?? glyphs.collapsed,
    selectOpen: over.selectOpen ?? glyphs.selectOpen,
    selectClosed: over.selectClosed ?? glyphs.selectClosed,
    selected: over.selected ?? glyphs.selected,
    check: over.check ?? glyphs.check,
    sliderFilled: over.sliderFilled ?? glyphs.sliderFilled,
    sliderEmpty: over.sliderEmpty ?? glyphs.sliderEmpty,
    sliderKnob: over.sliderKnob ?? glyphs.sliderKnob,
    scrollThumb: over.scrollThumb ?? glyphs.scrollThumb,
    scrollTrack: over.scrollTrack ?? glyphs.scrollTrack,
    buttonStart: over.buttonStart ?? glyphs.buttonStart,
    buttonEnd: over.buttonEnd ?? glyphs.buttonEnd,
    border: over.border ?? glyphs.border,
  }
}

export { asciiGlyphs, classicGlyphs, defaultGlyphs, type Glyphs, mergeGlyphs }
