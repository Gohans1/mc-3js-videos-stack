# Friction: scripts-assets

Problems met while moving `real-asset`, `real-cast` and the tools to Blood. Numbered as in `blood-core.md`.

## 1. A ZIP file can only be read whole into memory

`pkg/zip` copies every payload it lists. The archives here hold up to gigabytes, and one small member is wanted. `blood/lib/unpack` reads the central directory from a memory map and unpacks one member at a time.

## 2. Blood's TLS says it is not for production

The same as `scripts-find.md`, number 2. `blood/lib/web` gives the request to `curl.exe`, with headers through its stdin so that a token never stands in a command line.

## 3. `find` on a text fails where other searches answer

`str.find` and `str.rfind` fail with `NotFound`, `std.bytes.find` answers the end of the range, and `Vec` searches answer an `Option`. Each call needs a look at the source.

## 4. A checkout that has built before hides a missing row in `package.lock`

`scripts-find` added `bsqlite` to four `package.blood` files without running `mc blood pkg lock`. Its own checkout goes on working, because `mc.cmd` fetches only while `dist\bin\mc.exe` is missing. A new checkout stops at `` package.lock: `bsqlite` exceeds its package.blood edge: the dep has no locked entry ``, and cannot build the `mc` it needs to write the lock. Way out: put an `mc.exe` that knows `pkg` (built after 26 December, 18:00) from another checkout in `dist\bin`, run `mc blood pkg lock`, delete that program and run `mc.cmd` again.

## 5. The first type check of a finished program comes late and all at once

`blood check` works on the whole workspace and waits for the one heavy queue, so 9,000 lines were written before the first answer: 57 definitions refused. Nearly all were four rules that cost one word each once known: a literal that holds a read parameter needs `.clone()` (`Rules { help, .. }`), a view of a `for` element does too, `.iter()` does not exist on `Vec`, and `str` has `push`, not `push_str`. They are worth a page in the guide a worker reads before writing.

## 6. A batch file cannot be started as a program

`std.sys.Process` starts `.exe` only. `ba` is on the PATH as `ba.cmd`, which its installer makes, so `blood/lib/ba` runs `cmd.exe /d /c ba.cmd ...` itself.
