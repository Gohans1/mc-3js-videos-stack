# Script Desk: when the server is gone

The owner's rule "Nobody writes into a dead app" (docs/port/CHARTER.md on `blood-port`) needs one shared library, which comes from blood-studio. This is what Script Desk does without it, and where it goes in. The TypeScript version behaved the same in every case below.

## Today

"Read" means taken from the source, "test" that a test holds it. The cases marked "read" still have to be tried by hand in a browser.

| Case | While nobody saves | On `Lưu nội dung` | What was typed | |
| --- | --- | --- | --- | --- |
| Server killed | Nothing shows it. Every field stays open | The browser's own words, `Failed to fetch`, in the form. Pressing again tries again | Stays in the form | read |
| Server frozen | Nothing shows it | No end: the request has no time limit, all buttons are off and the field is read only, without a word why. If the server wakes up, the save is done late | Stays, can be selected, `Sao chép` is off too | read |
| Network gone (Tailscale) | Nothing shows it | As killed when the browser gives up at once, as frozen until it does | As above | read |
| Disk full | Nothing shows it | 500, `Không lưu được dữ liệu.` in the form, the reason on stderr. The change is undone as a whole | Stays in the form | test in `script_store` |
| File locked by another program | Nothing shows it | After 5 s as disk full. Until then the server answers nobody, because one lock guards the store | Stays in the form | read |
| Page reloaded or closed in the middle of a beat | | | Lost without a question, also an unsent note and the fields of a dialog. Only the open script's id is remembered | read |
| Page reloaded while the server is dead | | | The browser's error page: the page itself comes from the server | read |

`Đã lưu` is shown only after a 200, and that is sent after `COMMIT`; `synchronous` is `FULL`, so the change is on the disk by then.

A save whose answer is lost is the dangerous one to repeat. A change names the `revision` it was made on, so a second one is refused with 409 `Kịch bản vừa thay đổi. Tải lại trước khi lưu.` and nothing is written twice, but the page then calls its own change somebody else's. `POST /api/scripts` and `/restore` name no revision: repeated, they make a second script.

## Where the library goes in

| Place | What it needs |
| --- | --- |
| `script_server/serve.blood`, `Routes.handle` | The route that answers "I can write". It must not wait for the store's lock for 5 s, and must be open to the tailnet origin like the others |
| `script_page/request.blood`, `Page.work` and `Page.change` | The one door for everything that writes. Blocked, it starts nothing. Each request gets an id here, and the store keeps the last ones, so that a repeated request gets the first answer |
| `script_page/page.blood`, `Page.is_busy` | Beside it `is_blocked`: fields read only, buttons and Enter off. Copying stays possible, so `Page.copy_out` asks only `is_busy` |
| `script_page/view.blood`, `Page.view` | The message, outside what is `inert` behind a dialog, and at the form when one is open |
| `script_page/update.blood`, `.Typed`, `.Paint`, `.Uppercase`, `.NoteTyped`, `.DropExcerpt` | What is written changes only here: keep it on the device after each |
| `script_page/dialogs.blood` | The fields of `Kịch bản mới`, `Thêm bản nháp` and `Lưu mốc` are read only when the form is sent. They need an `input` event to be kept |
| `script_page/answers.blood`, `Page.start` and `Page.loaded` | What the device kept is put back: the form with its beat as it was then, the notes. A beat that changed or went meanwhile already keeps its form open; a changed one must also show the text of now |
| `script_desk/page_tests.blood` | `serve` starts the server as a child of the test, so a test can kill it and start it again on the same file and port |

## To decide with the library

- Saving every few seconds must not write the beat: `Hủy` has to bring the old text back, each save raises `revision`, and an agent would read half sentences. Proposed: the server keeps unfinished writing in a table of its own, by script and beat, with the revision it started from; `Lưu` writes the beat and removes it.
- A reload while the server is dead shows the browser's error page. Keeping the page itself on the device needs a service worker, which browsers allow on 127.0.0.1 and on the https tailnet address. Without one the text is kept but cannot be seen until the server is back.
