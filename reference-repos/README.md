# Reference repositories

Repositories the owner asked to have checked on 2026-12-25. One file per repository, including the ones we take nothing from.

Each file answers, in this order:

1. **Verdict:** `use in repo`, `take parts`, `already have`, `install later` or `skip`.
2. **What it is**, in one or two plain sentences.
3. **What we take**, why, and where it goes. Name the exact files or functions.
4. **What we leave out**, and why.
5. **Weight:** size on disk, bytes added to a film, GPU and CPU cost, dependencies.
6. **Fit:** licence, WebGPU or WebGL, whether a picture depends only on time, seeds, Windows support, how alive the project is.
7. **Evidence:** the commit read, and what was actually run or looked at.

Tools that would be installed on a whole computer are described in `../install-later/`.

## Following upstream

Anything taken from another repository, here or in `install-later/`, records where it came from, so that a later agent can bring in updates:

- the repository, branch, full commit hash, commit date, and the release or package version if there is one
- for each part taken: the upstream path, our path, and whether it is copied, adapted, only the idea, installed as a package, or a tool we run and whose output we keep
- what we changed on purpose and must keep
- how to update: the `git diff <commit>..HEAD -- <paths>` to read upstream, and the check that proves our version still works

The same facts live in `upstream.json`, one entry per part taken, so that a script can list what has moved. An idea we rewrote from scratch gets an entry too. Repositories we took nothing from keep the commit that was judged, so that nobody judges the same version twice.
