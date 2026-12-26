# Blood friction: blood-studio

Blood 0.0.22 (`#bf91a928`) on Windows 11, unless a line says otherwise. "Reproduced" means the code below was run on its own; the rest was met in `packages/blood-studio` and is told as it happened.

## A struct literal after `!=` in an `if` gives a message about newlines (reproduced)

```blood
pub enum Key { Escape, Char { code: u32 } }

pub fn other(x: a.Key) -> bool {
    if x != .Char { code: 3 } { return true }
    false
}
```

```
blood check a
[load] rejected syntax_error: expected a newline or ';' (a/a.blood) at a/a.blood:6:25
```

The brace is read as the start of the `if` body. Nothing says that parentheses fix it: `if x != (.Char { code: 3 })` checks (with `@derive(Eq)`). Did instead: `is` with a pattern. Wanted: a hint that names the parentheses.

## A workspace that pins 0.0.19 cannot be checked with 0.0.22

```
blood check app
blood: ./workspace.blood pins Blood 0.0.19, which is older than the minimum allowed checkout pin 0.0.20; raise the pin, or set BLOOD_TOOLCHAIN=0.0.19 (or BLOOD_TOOLCHAIN=local) if you trust this checkout
```

The message is clear. It is here because `packages/blood-studio/workspace.blood` still pinned 0.0.19 on this branch; `blood-core` owns that file. Did instead: a scratch copy with the pin raised.

## The pinned `ui.web` does not check with the 0.0.22 compiler

```
blood check app
[check] rejected sealed_field_read: bytes (ui.web.finish_step) at .blood/pkgs/7a03373ff0e87dd29082f11df9319dc5a1460cd2d31d694407f8f7ac44d3796d/surface.blood:424:31 (expr 728)
[check] rejected sealed_field_read: bytes (ui.web.Surface.copy_names) at .blood/pkgs/7a03373ff0e87dd29082f11df9319dc5a1460cd2d31d694407f8f7ac44d3796d/surface.blood:1049:14 (expr 2)
```

A package pinned to a git revision older than the compiler breaks on a rule that came later, and the error points into the package, not at the pin. Did instead: the `.Blood` source, which follows the compiler. Wanted: a hint that the dependency is older than the toolchain.

## `View.describe_heading` is in the source and not in 0.0.22

```
[check] rejected dot_call: no method `.describe_heading` on `ui.View<app.Msg>` (app.title_bar) at app/panel.blood:131:13 (expr 112)
```

It is at `view.blood:3003` of the reference checkout. Did instead: no heading role; titles are plain text to a screen reader.

## Web: text is squeezed when it is wider than its box

`render.js` calls `ink.fillText(text, x, y, w)`. The fourth argument makes the canvas squeeze the letters sideways instead of clipping them, so a label a few pixels too wide is drawn narrower than the ones beside it. Fixed in 0.0.23, which clips to the box; the hunk in `web/host.patch` is gone.

## Web: an app cannot measure text

Layout needs the width of a label, and nothing found in 0.0.22 answers it on the web. Did instead: `web/boot.js` measures 95 letters in two weights with a canvas and sends the table to the app (`app/text.blood`). Wanted: one text measure for native and web.

## `surface_styled` paints no background

`v.surface_styled("picture", id, .Fill, .Fill, style)` with a `bg` in the style shows nothing until the host puts an element there. Did instead: a `v.rect` with the same style before it.

## A focus effect is lost when its target is made by the next draw

`cmds.focus(id)` in answer to a message that also creates the node does nothing and reports nothing. Did instead: the focus message is sent 1 ms later with `cmds.after`. Wanted: focus applied after the next draw, or a diagnostic.

## A field without a `bg` takes a dark colour of the theme

A `ui.FieldSpec` whose style sets no `bg` is painted in the theme's own dark colour over the box it stands in. Did instead: the field repeats the colour of its box.

## A process started with `spawn_io` dies with its parent

The server starts a picture tool that must outlive it. On Windows the child is ended together with the server, in silence. Did instead: `detached: true` in `std.sys.SpawnOptions`, and the tool starts itself once more. Wanted: a line about this in the documentation of `SpawnOptions`.

## The web host has no hook for an app that starts it itself

The page has to receive each frame (to lay pictures over surfaces) and to call the app's own exports. Did instead: hunks in `web/host.patch` for `host.js` and `window.js`, which must be made again for each toolchain. Wanted: `start({ onFrame })` and a public handle.

## No command scrolls a node into view

`v.scroll` keeps its own position and `ui.Cmds` has `focus` but no way to scroll. A folder opened by its address, not by a click in the list, is marked in the sidebar and can lie outside what is visible. Did instead: nothing; the result grid avoids it by keeping its own scroll position. Wanted: `cmds.reveal(id)`.

## The web host draws no icon

`v.icon` shows nothing on the web, in silence, while the desktop draws it. Did instead: signs that the font has (a star, arrows, a cross), one size for all. Wanted: the same icon set on both hosts, or a diagnostic on the web build.

## The web host has no field of several lines

`ui.editor` has no `textarea` behind it on the web, so a longer note can only be typed in one line. Did instead: the field stays one line and the whole note stands under it in a box that grows. Wanted: `editor` on the web host.

## A field cannot be read-only

`ui.FieldSpec` has no disabled or read-only state. While the server cannot write, the note must stay in sight and take no letters. Did instead: the field is replaced by drawn text with the reason beside it, so the words cannot be selected there, only copied with a button. Wanted: `read_only: true`, kept by both hosts.

## A pressed button cannot shrink

`ui.Style` has colours for hover and press and no scale. Did instead: a pressed colour. Wanted: `pressed_scale`.

## A button that names no background is painted near-black

`resolve_quad_fill` paints a `Button` with `bg: .None` in the colour of the theme, while every other node stays clear, and the web host never leaves the dark theme. In light colours a button with only `hover_bg` was a black square with a black sign on it. Did instead: `bg: .Some(ui.Color.clear())`. Wanted: `.None` clear as soon as the style names any other colour, or a way to set the theme on the web host.
