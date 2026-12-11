# Changelog

## 0.5.0

<!-- release:start -->

### New Features

- **Command line**: `tui build`, `tui run`, `tui check` and `tui doctor` ship with the package. `build` compiles an entry to a native executable with release, dev and speed modes, strip and static options, a target triple, defines, strict findings and JSON diagnostics; `run` builds into a private temporary directory, starts the app, forwards the arguments after `--`, and handles Windows `.exe` outputs and `start` scripts; `check` type-checks and reports how much compiles statically; `doctor` checks the compiler, toolchain, Node.js and project. `tui init` writes a script for each command and pins scriptc, and the command finds scriptc in the project or beside the `tui` entry and explains blocked install scripts. The docs site adds a Command line reference.
- **Behaviors**: the input, selection and drawing pieces the built-in components use are exported, so a component of your own gets the same behavior without the component around it. `createCollection` reads items, groups and separators in draw order; `createTreeCollection` reads a tree's visible rows, parents, children, ancestors and branches, and `treeFromPaths` builds the same items from slash-separated paths. `createListNavigation`, `createGridNavigation` and `createSelection` answer where a key moves and what it chooses, `createTypeahead` matches labels and skips disabled items, and `createList` composes a collection, a highlight and scrolling into a list, with selection and typeahead passed in as opt-in builders (`createSelection`, `createTypeahead`).
- **Behaviors**: the layer and pointer pieces are exported too. `createPress` shares Enter, Space and left-click activation; `createDismiss` closes a layer on Escape or a press outside it; `createFocusTrap` says which part takes the focus when a modal layer opens, which part gets it when it closes, and whether the previous part gets it back. `positionRect` fits a popup beside its anchor and flips, slides and shrinks to stay inside its bounds, and `createPopup` composes open state, dismissal, focus and placement into one anchored layer.
- **Behaviors**: `createRange` steps a slider's number or row of thumbs on a cell track with exact decimals and one commit per interaction. `createDrag` follows a press across the frame until release or Escape, and `createResize` resizes a box edge or split divider with the pointer and the arrows, clamped to its bounds and limits. `createScroll` keeps a row in view as content changes, and `createTextEditing`, `createMultilineEditing` and `createInputHistory` edit one line or wrapped text with the shell shortcuts and recall earlier entries. A callback that settles an interaction receives `CommitDetails` with its reason, source and key.
- **Components**: `Form` draws labeled fields, validates on submit, draws each error under its field, and focuses the first invalid field. A field can be `required`, `readOnly`, `disabled`, have a `maxLength`, a description and a `validate(value, values)`. A form marked `agent: "secret"` or `"hidden"` applies that setting to every field, and a field's own stricter setting wins.
- **Components**: `Input` and `Textarea` take `disabled`, `readOnly`, `error`, `description`, `required`, `maxLength` and `onKey`, and add a `Message` part that draws an error or a description in a row under the field.
- **Components**: `Slider`, `CheckboxGroup`, `RadioGroup`, `Button`, `Switch`, `Listbox`, `Select` and `Tabs` are built on the behavior units, so they handle keys, disabled items, ranges, typeahead and the pointer the same way, and the key paths allocate nothing.
- **Pointer**: `capturePointer(frame, handler, options)` gives a part every drag, move and release from a press until the release, wherever the pointer goes. The terminal losing focus ends the capture, and `cancelOnEscape` ends it before a dialog or the app sees Escape.
- **Markdown**: tables are boxed by default with a rule under the header and between body rows, and the border fits the width the table is drawn in. Pass `{ tables: { border: "open" } }` to keep the earlier open style. Raw HTML shows its text: tags are dropped, `<br>` starts a new row, and an HTML block is laid out literally, following CommonMark's HTML block and inline HTML rules.
- **Docs site**: a Behaviors section covers each unit with a type-checked example, and the components reference covers `Form`, the field props, `CommitDetails` and the layer options.

### Improvements

- **Selection**: `createSelection` adds `selectAll`, `toggleAll` and a `selectable(value)` rule that says which values a pick, toggle or range may include, and reports the selection in item order.
- **Navigation**: `createListNavigation` takes an orientation and skips disabled items in the direction of travel, `createGridNavigation` keeps grid edges and page moves on enabled cells, and `createTypeahead` searches by index so a large collection needs no value array.
- **Performance**: Markdown builds its patterns, and the image and canvas state is set up, on first use, so an app that never draws them pays nothing for them at startup. Collection rows are built with `pop` instead of a spread, a large table is read without spreading its arrays, and `Listbox`, `Select` and `Tabs` read an item directly when the highlight moves.
- **Performance**: typing in a `Textarea` tests for breaking whitespace by code unit for ASCII lines instead of slicing the draft at every character.
- **Performance**: Markdown finds long case-insensitive matches and parses unclosed emphasis in linear time, so a long query on a long line and unclosed markers no longer rescan the text.
- **Size**: `createList` links selection and typeahead only when the caller passes those builders, and the agent tool schemas are typed, so an agent app compiles its snapshot schema statically.
- **Builds**: the behavior units, the focus trap, `createResize`, and the press and popup adapters stay in scriptc's static tier, and focus transactions are installed on use, so an app that does not use agents links none of them.
- **Text**: `wrap`, `Textarea` and Markdown break lines beside Chinese and Japanese characters, without breaking Korean or Latin words beside theirs.
- **Theming**: overriding a theme role keeps the surface it inherited, and a focused `CheckboxGroup`, `RadioGroup`, `Select` or `Switch` draws its off mark in the highlight's colors instead of dimmed, so it stays readable.
- **Builds**: tui builds with scriptc 0.5.2 and lists it as an optional peer package (`>=0.5.1 <0.6.0`); `tui init` pins the same version. The command line stays out of the library copy scriptc compiles, so a built app does not link it.

### Fixes

- **Input**: an escaped Escape or arrow arrives as an Alt-held key, an escaped Enter keeps its Alt, and a `modifyOtherKeys` sequence with no valid character is skipped instead of typed.
- **Text**: a joined BMP emoji cluster takes two columns, as it draws.
- **Layout**: `split` keeps each part at its minimum, and a clip clips what starts left of it.
- **Markdown**: boxed tables keep wide characters aligned at narrow widths and fit their widths without a quadratic loop.
- **Prompt**: a piped multiselect matches whole labels.
- **Terminal**: the Rex terminal draws images with the kitty graphics protocol.
- **Form**: secret values stay out of change events and agent results, hidden fields are blank in agent snapshots, a disabled form disables every field, messages are clipped to their rect, text stays at `maxLength`, and a non-focusable form's fields stay out of the focus order.
- **Markdown**: link addresses keep balanced parentheses, angle brackets, escapes and every title form; images draw as links, and a link with empty text shows its address.
- **Trees**: deep chains and wide branches are walked with their own stack, so very deep or very wide trees no longer overflow the call stack.
- **Components**: a page key that lands on a disabled item continues to the last enabled one, Up and Down stay on the wrapped row they target, and a scrolled input's view starts at a character, so a wide character is never cut in half.
- **Docs site**: switching examples keeps the last full frame until the next one draws.

### Contributors

- @fatwang2
- @saieshshirodkar

<!-- release:end -->

## 0.4.1

### Improvements

- **Performance**: large `Listbox` and `Table` views draw frames faster. A list reads its first value directly instead of building its full value list for every row, and a table draws its default rows directly instead of making a part and a click region for each row.
- **Performance**: typing in a `Textarea` is faster. It tests for breaking whitespace by code unit instead of slicing the draft at every character, and wraps its value once per frame, so sizing and drawing share one layout.
- **Startup**: when the terminal reports its background color after the first frame, only the cells whose look depends on it are repainted instead of the whole view running again. A view with no raised surface does no extra work, and terminals that never answer draw the same first frame as before.
- **Size and memory**: the default look parses the terminal's background reply and writes color channels with integer math, so an app no longer links libm or the regex engine for its theme. Apps use less memory, and binaries are smaller.

### Fixes

- **Terminal**: a suspend whose stop the system ignores no longer leaves the app stopped. When no SIGCONT arrives, it takes the terminal back after a short wait.
- **Builds**: Markdown's prefixed rows are built with a loop instead of a spread, so the markdown, chat, agent-chat, and assistant examples build under `scriptc build --strict`.

## 0.4.0

### New Features

- **Components**: `Listbox` and `Table` take `selectionMode: "multiple"` to choose several values. `selectedValues` controls the selection, `defaultSelectedValues` starts it, and `onSelectedValuesChange` reports changes in item order. Shift with the navigation keys extends a range, Shift+click extends it, and Space, Ctrl+Space, or Ctrl+click toggles one value. `createSelection` gives a component of your own the same behavior, and an agent gets a `toggle` action and `selectedValues`.
- **Components**: a body for `Listbox`, `CheckboxGroup`, `RadioGroup`, `Select`, `Tabs`, `Table`, or `Tree` draws each item with `Item`, and a `Slider` body draws `Track`. Each item keeps its click and gets the state style as `item.style`. `Slider` adds `format` and `showValue`, and `ScrollArea` adds `scrollbar`. A body that draws only text, as 0.3.0 bodies did, keeps the whole-area click and drag behavior.
- **Theme**: the default look changes: the highlighted row uses the accent color with inverse text, the open tab is accent, bold, and underlined, switches draw a track and knob, selects use ▾ / ▴, and a chosen list row ends with a check. `classic`, `classicTheme`, and `classicGlyphs` bring the earlier look back.
- **Customization**: `runApp` and every component take `glyphs` and `spacing` tables for characters and the cells between parts. `Glyphs` names marks, arrows, controls, and borders; a Dialog border can be `none`. `Spacing` names `gap`, `padding`, `indent`, and `columnGap`. `defaultGlyphs`, `asciiGlyphs`, `defaultSpacing`, `mergeGlyphs`, and `mergeSpacing` provide and merge them.
- **Mouse**: `mouse` takes `true` for pointer moves and drags, `{ motion: false }` for clicks and the wheel only, and `false` to leave the terminal's native selection on and send the wheel as arrow keys to the focused part. With `{ motion: false }`, the terminal still captures the mouse, so selecting text needs its override key. `frame.mouse` switches capture while an app runs, and `bindTerminal` returns `setMouse` for the same modes; exit, suspend, and resume restore the mode in force.
- **Images**: `updateImage(image, pixels?, width?, height?)` replaces an image's pixels under the same terminal id, and `freeImage(frame, image)` frees an image that won't be drawn again.
- **Focus**: `focusable: false` keeps a scrollable part out of Tab order, `autoFocus`, and `app.focus`, and takes no keys; the wheel over it still scrolls it.
- **Docs site**: a Customizing Components guide covers theme roles, glyphs, spacing, and item bodies for each component, with a type-checked example for each.

### Improvements

- **Components**: every disabled component draws with the `disabled` theme role, placeholders use `muted` unless the field is disabled, and Dialog and the scroll bar take the instance style.
- **Images**: encode an image's pixels directly into one byte buffer instead of a base64 string, and send the image data, its placement, and the frame's cells in one synchronized update, so a full-window image takes less work to send.

### Fixes

- **Layout**: `center()` clamps sizes at zero and handles non-finite values like `align()`, so negative or NaN sizes no longer produce invalid rects.
- **Components**: a disabled `CheckboxGroup` refuses `toggle`, `submit`, and `navigate` from its API and agent actions, like other disabled selection components.
- **Components**: `Tabs.List` ignores clicks on tabs it did not draw, so a click past the visible tabs no longer opens a hidden one.
- **Theming**: a role's own background stays over an instance style's `bg`, so a highlighted or selected row stays visible on a raised surface.
- **Text**: `wrap` breaks lines only at spaces, tabs, and line breaks. A no-break space, a narrow no-break space, and a word joiner keep the words on both sides together.
- **Input**: `matchesShortcut(key, "space")` matches a Space press, which arrives as a `char` key with text `" "`, with or without modifiers.
- **Agents**: a change record keeps a secret part's flag from the time of the change, so a value stays `[redacted]` even when its part hides or is removed in the same step.

### Contributors

- @Mahdiarjmandi007
- @saieshshirodkar

## 0.3.0

### New Features

- **Command line**: the package ships a `tui` command. `npx tui` lists the examples and runs the one you choose, `npx tui <example>` runs one directly, and `npx tui init [directory]` writes `app.ts` and `package.json` for a new project. `--example <name>` starts the project from one of the examples.
- **Agent skill**: `npx skills add vercel-labs/tui` installs a skill for coding agents that covers the app model, components, input, layout, prompts, the agent server, and builds. The skill's TypeScript examples are type-checked with the rest of the repository.
- **Components**: `Tree` draws nested nodes with controlled expanded and selected state, keyboard, typeahead, and mouse input, and `flattenTree` returns the visible rows. `Button`, `RadioGroup`, `Switch`, `Slider`, and `Select` add controlled and uncontrolled state, disabled handling, keyboard and mouse input, and agent actions; `Select` opens its list below the field inside its own rect.
- **Focus**: `app.focus(id)` and `frame.focus(id)` move the focus to a component or part by id, `app.focused()` returns the focused part, and `autoFocus` asks for the focus when the component is drawn. `tabIndex` sets the Tab order, a negative value keeps a part out of it, and `acceptsTab` lets a part insert a tab instead of moving the focus. `onFocus` and `onBlur` report each change with its reason, and closing a dialog restores the focus it saved. An agent's focus step checks the new part before its callbacks run, so a denied part's `onFocus` never fires.
- **Layout**: `split` takes `{ cells, percent, grow, min, max }` parts alongside plain number arrays, with gaps and limits; `grow` shares and percentages that add up to 100 fill the remaining space. Number-only splits return the same rects as before. `align` returns a rect at the start, center, or end of another and clips sizes larger than its parent.
- **Scrolling**: the wheel scrolls the nearest scrollable part under the pointer, a `ScrollArea`, `Listbox`, `Table`, or `Tree`, and leaves the highlight and selection where they are; at an end, the report bubbles to the scrollable part around it. A report scrolls three rows by default, and `wheelRows` sets another count on the app or a `ScrollArea`. `wheelAsArrows` turns the wheel into the arrow keys for a component, or for every part when set on the app. Home, End, the page keys, and the arrows bring the highlight back into view. `ScrollArea`, `Listbox`, `Table`, and `Tree` take `anchor: "end"`, which keeps the view's distance from the last row as rows are added or removed.
- **Keybindings**: `createKeymap` collects named actions with scopes, `when` conditions, and help entries, and `drawHelp` draws the active bindings as a single line cut to its rect.
- **Apps**: `runApp` takes `onSignal`, which runs after the terminal is restored on SIGHUP, SIGINT, SIGQUIT, or SIGTERM and is awaited for up to two seconds, so an app can clean up before it exits; the handlers are registered again after a suspend and resume. `frame.cellSize` and `frame.pixelSize` report a cell's size and the screen's size in device pixels, or `null` when the terminal doesn't report them, and the image example renders at the window's pixel size.
- **Docs site**: the homepage toggles between `npm install tui` and `npx skills add vercel-labs/tui` in one command box, and the installation and quick start pages lead with `npx tui init`. A design guide covers surfaces, semantic accents, layout hierarchy, and checking the result at several sizes, with a matching skill reference; it shows drawing the app on stderr to keep stdout for data, and falling back to line-by-line prompts when stdin isn't a terminal.

### Improvements

- **Agents**: in a snapshot's screen text, the cells a secret part draws read as `#` and the cells a hidden part draws are blank, so a snapshot never shows their text. A secret component's state values still read `[redacted]`, a hidden component stays unlisted, and the app's own screen is unchanged. Long server names map to a short stable folder so an agent socket path stays under the system limit, and a failed listen is reported as a warning instead of crashing the app.
- **Performance**: keys from one terminal read are handled in order, and the app draws once at the end of the read for movement keys (the arrows, the page keys, Home and End, and the wheel), so a key repeat or a wheel burst redraws once; keys that type, act, or change a controlled value still draw before the next key. `bindTerminal` takes an optional `onKeys` callback for the read.
- **Builds**: tui builds with scriptc 0.5.1, and CI builds every example and the `index`, `agent`, and `prompt` entry points with `scriptc build --strict`. Controls create their instance on first use, so an app links and initializes only the controls it uses, which makes binaries smaller and builds faster.

### Fixes

- **Command line**: the launcher preview takes its title from the example whose picture it shows, and keeps the previous picture until the next example draws, so switching examples never shows a blank pane.
- **Input**: a read that ends partway through an escape sequence is joined with the next one, so a split mouse report parses as one event and a held `ESC [` no longer eats the text typed after it. A lone Esc arrives after 25 ms, and an unfinished multi-byte prefix is dropped after 250 ms.
- **Examples**: the dashboard keeps its chart and hover glows inside the plot, leaves out card sparklines too narrow to read, and ends long deploy messages with an ellipsis. The examples show no fps rate until a full second of frames has passed, and the million example truncates its status line before its key hints.

### Contributors

- @mggarofalo

## 0.2.1

### Fixes

- **Apps**: the app object from `runApp` has `done()`, a promise that settles with the app's exit code when it stops: `0` for `stop()`, the code given to `exit()`, or `130` for an unhandled Ctrl+C. Awaiting it lets an unhandled Ctrl+C stop the app and return control to the caller instead of exiting the process.
- **Input**: a bracketed paste whose end marker is split across reads now ends correctly, so keys typed after the paste are not read as pasted text.
- **Markdown**: quotes and lists nest up to 16 levels. Deeper input is laid out as text instead of exhausting the stack.
- **Testing**: `press("space")` sends the key a terminal sends for Space: `name: "char"`, `text: " "`, and `base: "space"`.
- **Text**: `wrap("")` returns no lines. Text made only of line breaks keeps its empty lines.
- **Textarea**: typing at the start of text that begins with a line break inserts the character before it.

### Contributors

- @gerardbalaoro
- @dev-dami
- @aloki-alok

## 0.2.0

The first release of tui, a TypeScript library for fast terminal apps that compile to native executables with scriptc. tui is experimental, and its API will change before 1.0.

### New Features

- **Apps**: `runApp` runs an app from a `view` function that draws the whole screen from your state. tui handles keys, paste, the mouse, Unicode widths, and screen diffing.
- **Components**: `Listbox`, `CheckboxGroup`, `Tabs`, `Table`, `Input`, `Textarea`, `Dialog`, and `ScrollArea`, drawn every frame from your state. `definePrimitive` builds your own on the same state, focus, and change contract.
- **Native executables**: the same file runs on Node.js 24 or later and compiles with scriptc to one native executable that starts in about 2 ms, up to 80x faster to the first frame than Node.js, in about 20x less memory.
- **Agents and tests**: `tui/agent` is an MCP server that lets an agent read and act on a running app with `snapshot` and `act`. `createTestApp` runs an app with no terminal, so a test presses keys, types, clicks, and reads the screen back.
- **Prompts**: `tui/prompt` asks text, select, multiselect, confirm, spinner, and progress questions below the cursor.
- **Drawing**: Markdown laid out to a width, canvases, braille dots, shaders, charts, images, meters, and sparklines, with `split`, `inset`, and `center` for layout.
- **Motion and long lists**: springs, transitions, and easings over the next frames, and `createFilter` for matching lines in a long list.
- **Text**: `widthOf`, `wrap`, and `truncate` with Unicode 17 widths.
