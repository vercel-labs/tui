# Changelog

## 0.4.1

<!-- release:start -->

### Improvements

- **Performance**: large `Listbox` and `Table` views draw frames faster. A list reads its first value directly instead of building its full value list for every row, and a table draws its default rows directly instead of making a part and a click region for each row.
- **Performance**: typing in a `Textarea` is faster. It tests for breaking whitespace by code unit instead of slicing the draft at every character, and wraps its value once per frame, so sizing and drawing share one layout.
- **Startup**: when the terminal reports its background color after the first frame, only the cells whose look depends on it are repainted instead of the whole view running again. A view with no raised surface does no extra work, and terminals that never answer draw the same first frame as before.
- **Size and memory**: the default look parses the terminal's background reply and writes color channels with integer math, so an app no longer links libm or the regex engine for its theme. Apps use less memory, and binaries are smaller.

### Fixes

- **Terminal**: a suspend whose stop the system ignores no longer leaves the app stopped. When no SIGCONT arrives, it takes the terminal back after a short wait.
- **Builds**: Markdown's prefixed rows are built with a loop instead of a spread, so the markdown, chat, agent-chat, and assistant examples build under `scriptc build --strict`.

<!-- release:end -->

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
