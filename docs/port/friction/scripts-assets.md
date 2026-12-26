# Friction: scripts-assets

Problems met while moving `real-asset`, `real-cast` and the tools to Blood. Numbered as in `blood-core.md`.

## 1. A ZIP file can only be read whole into memory

`pkg/zip` copies every payload it lists. The archives here hold up to gigabytes, and one small member is wanted. `blood/lib/unpack` reads the central directory from a memory map and unpacks one member at a time.

## 2. Blood's TLS says it is not for production

The same as `scripts-find.md`, number 2. `blood/lib/web` gives the request to `curl.exe`, with headers through its stdin so that a token never stands in a command line.

## 3. `find` on a text fails where other searches answer

`str.find` and `str.rfind` fail with `NotFound`, `std.bytes.find` answers the end of the range, and `Vec` searches answer an `Option`. Each call needs a look at the source.
