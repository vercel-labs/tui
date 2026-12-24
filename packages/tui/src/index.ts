export {
  type Cells,
  clear,
  createCells,
  fill,
  type Rect,
  rowText,
  setCell,
  setCluster,
  write,
} from "./cells/cells.ts"
export {
  type ColorDepth,
  colorDepthOf,
  createRenderer,
  type RendererOptions,
} from "./cells/renderer.ts"
export { type Color, createStyles, type StyleInput, type Styles } from "./cells/style.ts"
export { type Border, drawBox } from "./draw/box.ts"
export { type Canvas, type CanvasMode, createCanvas, drawCanvas } from "./draw/canvas.ts"
export { type Chart, type ChartOptions, type ChartSeries, createChart } from "./draw/chart.ts"
export { createImage, drawImage, freeImage, type Image, updateImage } from "./draw/image.ts"
export { drawShader, rgb, type Shade } from "./draw/shader.ts"
export { createFilter, drawMatches, type Filter, findMatch } from "./search/filter.ts"
export {
  createSpring,
  createTransition,
  type Easing,
  easeIn,
  easeInOut,
  easeOut,
  linear,
  type Spring,
  type SpringOptions,
  type Transition,
  type TransitionOptions,
} from "./motion/motion.ts"
export {
  type Camera,
  createCamera,
  createFixedStep,
  createSprite,
  createTilemap,
  drawSprite,
  drawTilemap,
  type FixedStep,
  type FixedStepOptions,
  Hit,
  lerp,
  moveBody,
  overlaps,
  type Paint,
  type Sprite,
  type Tile,
  type Tilemap,
  touches,
} from "./game/game.ts"
export { drawMeter, type MeterOptions } from "./draw/meter.ts"
export { drawSparkline, type SparklineOptions } from "./draw/sparkline.ts"
export {
  createKeyReader,
  type Key,
  type KeyEvent,
  type KeyName,
  type KeyReader,
  type KeyReaderOptions,
  matchesShortcut,
  type Mouse,
  type MouseAction,
  type MouseButton,
} from "./terminal/keys.ts"
export {
  createKeymap,
  drawHelp,
  type DrawHelpOptions,
  type KeyBinding,
  type KeyHelpEntry,
  type Keymap,
  type KeymapOptions,
} from "./keymap/keymap.ts"
export {
  bindTerminal,
  type MouseOptions,
  type PixelSize,
  type SignalName,
  type Terminal,
  type TerminalInput,
  type TerminalOptions,
  type TerminalOutput,
} from "./terminal/terminal.ts"
export { clusterAt, clusterEnd, clusterWidth, truncate, widthOf, wrap } from "./text/text.ts"
export { codePointWidth, isPictographic } from "./text/width.ts"
export { unicodeVersion } from "./text/width-data.ts"
export {
  align,
  type Align,
  center,
  type Cursor,
  type CursorShape,
  type FocusDetails,
  type Frame,
  type PointerCaptureOptions,
  inset,
  paint,
  split,
  type SplitSize,
  type SplitSizeOptions,
  text,
} from "./app/frame.ts"
export { type AppAgent, type AppOptions, createTestApp, runApp, type TestCell } from "./app/app.ts"
export {
  classicTheme,
  defaultTheme,
  mergeStyles,
  mergeThemes,
  surfaceFor,
  surfaceOf,
  type Theme,
} from "./app/theme.ts"
export {
  asciiGlyphs,
  classicGlyphs,
  defaultGlyphs,
  type Glyphs,
  mergeGlyphs,
} from "./app/glyphs.ts"
export { classic } from "./app/classic.ts"
export { defaultSpacing, mergeSpacing, type Spacing } from "./app/spacing.ts"
export {
  type ChangeDetails,
  type ChangeSource,
  type CommitDetails,
  type Controllable,
  controllable,
  definePrimitive,
  type LayerOptions,
  type Part,
  type PartFunction,
  type PartOptions,
  type PartProps,
  type PrimitiveContext,
  type RootFunction,
  type RootProps,
} from "./primitive/primitive.ts"
// Behaviors
// Each behavior keeps its export region here, in file order, so new units stay apart.

// capture
export { capturePointer, installPointerCapture, releasePointer } from "./behaviors/capture.ts"

// collection
export {
  createCollection,
  type CollectionEntry,
  type CollectionGroup,
  type CollectionItem,
  type CollectionRow,
  type CollectionSeparator,
} from "./behaviors/collection.ts"

// dismiss
export {
  createDismiss,
  type DismissAttempt,
  type DismissOptions,
  type DismissReason,
} from "./behaviors/dismiss.ts"

// drag
export { createDrag, type DragOptions, type DragSample } from "./behaviors/drag.ts"

// focus-trap
export {
  createFocusTrap,
  type FocusTrapConfig,
  type FocusTrapLayerOptions,
  type FocusTrapOptions,
} from "./behaviors/focus-trap.ts"

// grid-navigation
export {
  createGridNavigation,
  type GridCell,
  type GridNavigationOptions,
} from "./behaviors/grid-navigation.ts"

// input-history
export { createInputHistory, type InputHistoryOptions } from "./behaviors/input-history.ts"

// list
export {
  createList,
  createListViewState,
  listCurrent,
  listHighlight,
  listKeys,
  listResolved,
  listSettle,
  listWheel,
  type ListBehaviorOptions,
  type ListKeyHooks,
  type ListSource,
  type ListViewState,
} from "./behaviors/list.ts"

// list-navigation
export {
  createListNavigation,
  type ListNavigationOptions,
  type NavigationOrientation,
} from "./behaviors/list-navigation.ts"

// popup
export { createPopup, type PopupOptions } from "./behaviors/popup.ts"

// position
export {
  positionRect,
  type PositionOptions,
  type PositionedRect,
  type Side,
} from "./behaviors/position.ts"

// press
export { createPress, type PressOptions } from "./behaviors/press.ts"

// range
export {
  cellOfValue,
  createRange,
  fractionOfValue,
  snapToStep,
  stepValue,
  valueAtCellValue,
  type RangeOptions,
  type RangeOrientation,
} from "./behaviors/range.ts"

// resize
export { createResize, type ResizeEdge, type ResizeOptions } from "./behaviors/resize.ts"

// scroll
export {
  anchoredOffset,
  createScroll,
  type ScrollAnchor,
  type ScrollOptions,
  type ScrollThumb,
  scrollByKey,
  scrollIntoView,
  wheelOffset,
} from "./behaviors/scroll.ts"

// selection
export {
  createSelection,
  type Selection,
  type SelectionMode,
  type SelectionOptions,
} from "./behaviors/selection.ts"

// text-editing
export {
  createMultilineEditing,
  createTextEditing,
  type MultilineEditingState,
  textIndexAt,
  textRowOf,
  type TextEditReason,
  type TextEditingState,
  type TextRow,
  wrapTextRows,
} from "./behaviors/text-editing.ts"

// typeahead
export {
  createTypeahead,
  createTypeaheadState,
  type Typeahead,
  type TypeaheadOptions,
  type TypeaheadState,
} from "./behaviors/typeahead.ts"

// tree-collection
export {
  createTreeCollection,
  treeFromPaths,
  type TreeCollectionOptions,
} from "./behaviors/tree-collection.ts"

// Components

export { Dialog, type DialogProps } from "./components/dialog.ts"
export { Form, type FormField, type FormProps } from "./components/form.ts"
export { Input, type InputProps } from "./components/input.ts"
export { Listbox, type ListboxItem, type ListboxProps } from "./components/listbox.ts"
export { ScrollArea, type ScrollAreaProps } from "./components/scroll-area.ts"
export { Textarea, type TextareaProps } from "./components/textarea.ts"
export { type TextMark } from "./components/text-marks.ts"
export {
  createMarkdown,
  drawLines,
  type Line,
  type MarkdownOptions,
  type MarkdownTableOptions,
  type Span,
} from "./markdown/markdown.ts"
export { CheckboxGroup, type CheckboxGroupProps } from "./components/checkbox-group.ts"
export { Tabs, type TabsProps } from "./components/tabs.ts"
export { Table, type TableColumn, type TableProps, type TableRow } from "./components/table.ts"
export {
  flattenTree,
  Tree,
  type TreeItem,
  type TreeProps,
  type TreeRow,
} from "./components/tree.ts"
export { Button, type ButtonProps } from "./components/button.ts"
export { RadioGroup, type RadioGroupProps } from "./components/radio-group.ts"
export { Select, type SelectProps } from "./components/select.ts"
export { Slider, type SliderProps } from "./components/slider.ts"
export { Switch, type SwitchProps } from "./components/switch.ts"
