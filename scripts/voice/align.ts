import { existsSync, lstatSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { cliArgs, envTypos, jsonFile, needFilm } from "../../packages/live-studio/src/cli.mjs";
import { startJob } from "../../packages/live-studio/src/tell.mjs";
import {
  assertInsideDir,
  TAKE_ID,
  takeAudios,
  wordsCommand,
} from "../../packages/live-studio/src/voice-map.mjs";
import { resolveLanguage } from "./genvoice.ts";
import { runAsrWords } from "./words-runner.ts";

const HELP = `Writes the word timings voice:assemble needs (voice/takes/<take>.words.json) with Cohere Transcribe 2 Nano, for every
take of src/edit.json that has none or has newer audio than its timings. Local and free: seconds a take on a GPU, slower
on a CPU; each take is kept as it finishes, so a stopped run picks up where it was. Run inside the film.
  bun run voice:align          every take with no or stale word timings
  bun run voice:align 03 07    these takes, again even if they are already aligned
The python is ASR_PYTHON (INSTALL.md, the ASR row says how to make it).
  bun run voice:align inbox/take.mp3 [more files] [--lang en]
                               any audio file by its path (one the creator handed over, an audition): writes
                               <file>.words.json beside it, src/edit.json is not read. Next: bun run voice:tighten
Next: bun run voice:assemble.`;

const fail = (msg: string, code = 1): never => {
  console.error(msg);
  process.exit(code);
};

const hasEntry = (path: string): boolean => {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
};

const assertRegularInside = (baseDir: string, targetPath: string, label: string): void => {
  try {
    assertInsideDir(baseDir, targetPath, label);
  } catch (e) {
    fail((e as Error).message);
  }
  if (hasEntry(targetPath) && !statSync(targetPath).isFile()) {
    fail(`${label} is not a regular file: "${targetPath}"`);
  }
};

const isAlignedWord = (w: unknown): boolean =>
  Boolean(
    w &&
    typeof w === "object" &&
    typeof (w as { w?: unknown }).w === "string" &&
    Number.isFinite((w as { s?: unknown }).s) &&
    Number.isFinite((w as { e?: unknown }).e) &&
    (w as { s: number }).s >= 0 &&
    (w as { e: number }).e >= (w as { s: number }).s,
  );

const wordsStatus = (
  takesDir: string,
  audioPath: string,
): { valid: boolean; fresh: boolean; mtimeNs: bigint | null } => {
  const wf = `${audioPath}.words.json`;
  if (!hasEntry(wf)) return { valid: false, fresh: false, mtimeNs: null };
  assertRegularInside(takesDir, wf, "Word alignment file");
  const mtimeNs = statSync(wf, { bigint: true }).mtimeNs;
  const wfMs = statSync(wf).mtimeMs;
  const audioMs = statSync(audioPath).mtimeMs;
  try {
    const info = jsonFile(wf, takesDir) as { words?: unknown };
    const valid = Array.isArray(info?.words) && info.words.some(isAlignedWord);
    return { valid, fresh: valid && wfMs >= audioMs, mtimeNs };
  } catch {
    return { valid: false, fresh: false, mtimeNs };
  }
};

const resolvePython = (cmd: string): string | null => {
  if (/[\\/]/.test(cmd)) {
    try {
      return statSync(cmd).isFile() ? cmd : null;
    } catch {
      return null;
    }
  }
  return Bun.which(cmd) ?? null;
};

export const parseAlignArgs = (
  rawArgs: readonly string[],
): { lang?: string; named: string[]; normalizedArgv: string[] } => {
  let lang: string | undefined;
  const normalizedArgv: string[] = [];
  const rest: string[] = [];
  let afterDoubleDash = false;
  for (let i = 0; i < rawArgs.length; i++) {
    const a = rawArgs[i]!;
    if (afterDoubleDash) {
      normalizedArgv.push(a);
      rest.push(a);
      continue;
    }
    if (a === "--") {
      afterDoubleDash = true;
      normalizedArgv.push(a);
      continue;
    }
    if (a === "--lang") {
      const next = rawArgs[i + 1];
      if (!next || /^--?[a-z]/i.test(next)) {
        throw new Error("--lang needs a value: --lang <code> (--help for everything)");
      }
      lang = next;
      normalizedArgv.push("--lang", next);
      i++;
      continue;
    }
    if (a.startsWith("--lang=")) {
      const val = a.slice("--lang=".length);
      if (!val || /^--?[a-z]/i.test(val)) {
        throw new Error("--lang needs a value: --lang <code> (--help for everything)");
      }
      lang = val;
      normalizedArgv.push("--lang", val);
      continue;
    }
    normalizedArgv.push(a);
    if (!a.startsWith("-")) rest.push(a);
  }
  return { lang, named: [...new Set(rest)], normalizedArgv };
};

const isMain =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const cleanArgv: string[] = cliArgs(HELP, ["--lang <code>"], Infinity);
  const parsed = (() => {
    try {
      return parseAlignArgs(cleanArgv);
    } catch (e) {
      return fail((e as Error).message, 2);
    }
  })();
  const { lang, named } = parsed;
  const isPath = (word: string): boolean => /[\\/.]/.test(word);
  const requestedFiles = named.filter(isPath);
  const requestedIds = named.filter((word) => !isPath(word));
  envTypos(["LIVE_PROJECT", "ASR_PYTHON", "THREEJS_LAB", "ASR_DEVICE"]);
  const film = needFilm(process.env.LIVE_PROJECT);

  if (requestedFiles.length) {
    if (requestedIds.length)
      fail(
        `take ids (${requestedIds.join(", ")}) and file paths (${requestedFiles.join(", ")}) in one run: align them in two runs`,
        2,
      );
    const lost = requestedFiles.filter((file) => !existsSync(file) || !statSync(file).isFile());
    if (lost.length)
      fail(`no audio file ${lost.join(", ")} (paths are read from ${process.cwd()})`, 2);
    const [py, script, ...files] = wordsCommand(requestedFiles);
    const pyExec =
      resolvePython(py) ??
      fail(
        `no ASR python at ${py}: set ASR_PYTHON to the python INSTALL.md (the ASR row) makes, then bun run voice:align again`,
      );
    console.log(
      `aligning ${files.length} file${files.length === 1 ? "" : "s"} with Cohere Transcribe 2 Nano; torch and the model load first (about 15 s, much longer off a busy hard disk)`,
    );
    const run = await runAsrWords({
      python: pyExec,
      args: [script, ...(lang ? ["--lang", lang] : []), ...files],
      film,
      env: { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" },
      timeoutMs: (20 + 3 * files.length) * 60_000,
    });
    const unwritten = files.filter((file) => !existsSync(`${file}.words.json`));
    if (run.status !== 0 || unwritten.length) {
      const errTail = (run.stderr ?? "").trim().split(/\r?\n/).slice(-15).join("\n").trim();
      if (errTail) console.error(errTail);
      fail(
        `word timing ${run.error ? `did not finish (${run.error.message})` : `failed (exit ${run.status ?? "unknown"})`}: no timings for ${unwritten.join(", ") || "some files"}`,
      );
    }
    console.log(
      `${files.map((file) => `${file}.words.json`).join(", ")} written.\nnext: bun run voice:tighten ${files[0]} voice/takes/<id>.wav cuts the pauses (--help), or score the candidates first`,
    );
    process.exit(0);
  }

  const editFile = join(film, "src/edit.json");
  if (!existsSync(editFile)) fail(`Missing src/edit.json in "${film}"`);
  const editData = ((): { takes?: unknown } => {
    try {
      return jsonFile(editFile, film) as { takes?: unknown };
    } catch (e) {
      return fail((e as Error).message);
    }
  })();
  if (!editData || typeof editData !== "object" || Array.isArray(editData)) {
    fail("src/edit.json must be a JSON object: fix it, then run bun run voice:align again");
  }
  if (editData?.takes !== undefined && !Array.isArray(editData.takes)) {
    fail('src/edit.json "takes" must be an array');
  }

  const takeMetaById = new Map<string, { text?: unknown; language?: unknown }>();
  for (const entry of (editData?.takes as unknown[] | undefined) ?? []) {
    if (
      !entry ||
      typeof entry !== "object" ||
      typeof (entry as { id?: unknown }).id !== "string" ||
      !TAKE_ID.test((entry as { id: string }).id)
    ) {
      const rawId = (entry as { id?: unknown } | null | undefined)?.id;
      const shownId = typeof rawId === "string" ? rawId : JSON.stringify(rawId ?? "");
      fail(`Invalid take id "${shownId}" in src/edit.json`);
    }
    const typed = entry as { id: string; text?: unknown; language?: unknown };
    if (!takeMetaById.has(typed.id)) takeMetaById.set(typed.id, typed);
  }

  const voiceDir = join(film, "voice");
  const takesDir = join(film, "voice/takes");
  if (hasEntry(voiceDir)) {
    try {
      assertInsideDir(film, "voice", "Voice directory");
      if (hasEntry(takesDir)) assertInsideDir(film, "voice/takes", "Voice takes directory");
    } catch (e) {
      fail((e as Error).message);
    }
  }

  const seenIds = new Set<string>();
  const all = takeAudios(film).filter((x) => {
    if (seenIds.has(x.id)) return false;
    seenIds.add(x.id);
    return true;
  });

  const unknown = requestedIds.filter((id) => !all.some((x) => x.id === id));
  if (unknown.length) {
    fail(
      `no take ${unknown.join(", ")} with audio in voice/takes (takes of src/edit.json with audio: ${all.map((x) => x.id).join(", ") || "none"}; bun run voice:gen makes them)`,
      2,
    );
  }

  const statusBefore = new Map(all.map((x) => [x.audio, wordsStatus(takesDir, x.audio)]));
  const todo = requestedIds.length
    ? all.filter((x) => requestedIds.includes(x.id))
    : all.filter((x) => !statusBefore.get(x.audio)?.fresh);

  if (!todo.length) {
    console.log(
      all.length
        ? `every take (${all.length}) has its word timings.\nnext: bun run voice:assemble`
        : "no takes with audio in voice/takes yet.\nnext: bun run voice:gen",
    );
    process.exit(0);
  }

  const [py, script, ...takeFiles] = wordsCommand(todo.map((x) => x.audio));
  const args = [script, ...(lang ? ["--lang", lang] : []), ...takeFiles];
  const pyExec =
    resolvePython(py) ??
    fail(
      `no ASR python at ${py}: set ASR_PYTHON to the python INSTALL.md (the ASR row) makes, then bun run voice:align again`,
    );

  const langByAudio = Object.fromEntries(
    todo.map((x) => [x.audio, resolveLanguage(takeMetaById.get(x.id))]),
  );

  console.log(
    `aligning ${todo.length} take${todo.length === 1 ? "" : "s"} (${todo.map((x) => x.id).join(", ")}) with Cohere Transcribe 2 Nano; torch and the model load first (about 15 s, much longer off a busy hard disk), then about a second a take on a GPU, longer on a CPU`,
  );
  const ended = await startJob(film, "voice:align", {
    surface: "sound",
    say: `Aligning the words of take${todo.length > 1 ? "s" : ""} ${todo.map((x) => x.id).join(", ")}`,
  });

  const run = await (async () => {
    try {
      // stderr is library warnings on every run: shown only when it fails. A cold start (torch read off a busy hard disk) took
      // over 8 min before any take, so the limit only ends a model that is stuck
      return await runAsrWords({
        python: pyExec,
        args,
        film,
        env: {
          ...process.env,
          ASR_LANGS: lang ? "" : JSON.stringify(langByAudio),
          PYTHONUTF8: "1",
          PYTHONIOENCODING: "utf-8",
        },
        timeoutMs: (20 + 3 * todo.length) * 60_000,
      });
    } catch (e) {
      await ended({ say: "Word alignment failed to start", level: "fail" });
      return fail(`word timing failed to run (${(e as Error).message})`);
    }
  })();

  const done = todo.filter((x) => {
    const prevNs = statusBefore.get(x.audio)?.mtimeNs ?? null;
    const after = wordsStatus(takesDir, x.audio);
    return after.fresh && (prevNs === null || (after.mtimeNs !== null && after.mtimeNs > prevNs));
  });

  if (run.status !== 0 || done.length < todo.length) {
    const errTail =
      typeof run.stderr === "string"
        ? run.stderr.trim().split(/\r?\n/).slice(-15).join("\n").trim()
        : "";
    if (errTail) console.error(errTail);
    const left = todo.filter((x) => !done.includes(x)).map((x) => x.id);
    const why = run.error
      ? `did not finish (${run.error.message})`
      : run.status !== 0
        ? `failed (exit ${run.status ?? "unknown"})`
        : "did not write valid word timings for all takes";
    console.error(
      `word timing ${why}: ${done.length} of ${todo.length} aligned; still without timings: ${left.join(", ")}. bun run voice:align again resumes`,
    );
    await ended({
      say: `Aligned ${done.length} of ${todo.length} take${todo.length > 1 ? "s" : ""}: word timing failed`,
      level: "fail",
    });
    process.exit(1);
  }

  await ended({
    say: `Aligned the words of ${done.length} take${done.length > 1 ? "s" : ""}`,
    level: "ok",
  });
  console.log(
    `wrote ${done.length} word timing file${done.length === 1 ? "" : "s"} (${relative(film, `${done[0].audio}.words.json`).replaceAll("\\", "/")}${done.length > 1 ? " and the rest beside their takes" : ""})\nnext: bun run voice:assemble`,
  );
}
