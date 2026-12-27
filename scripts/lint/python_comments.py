import ast, io, json, re, sys, tokenize

DIRECTIVE_RE = re.compile(
    r"^#[ \t]*(?:type:[ \t]*ignore(?:$|\s|\[)|noqa(?:$|\s|:)|pyright:|ruff:|pylint:|pragma:|fmt:|isort:|mypy:|coding[:=]|-\*-)"
)


def scan(path):
    try:
        text = open(path, "rb").read().decode("utf-8")
    except Exception as exc:
        return {"path": path, "error": str(exc)}
    text = text.removeprefix("\ufeff")
    try:
        ast.parse(text, filename=path)
    except SyntaxError as exc:
        return {"path": path, "error": f"SyntaxError: {exc}"}
    lines = io.StringIO(text).readlines()
    directives = 0
    tokens = 0
    blocks = []
    cur = None
    try:
        for tok in tokenize.generate_tokens(io.StringIO(text).readline):
            if tok.type != tokenize.COMMENT:
                continue
            line_no, col = tok.start
            val = tok.string
            if (line_no == 1 and col == 0 and val.startswith("#!")) or DIRECTIVE_RE.match(val):
                directives += 1
                cur = None
                continue
            tokens += 1
            before = lines[line_no - 1][:col].strip() if line_no - 1 < len(lines) else ""
            standalone = before == ""
            span = {"line": line_no, "col": col}
            if cur and standalone and line_no == cur["end"] + 1 and col == cur["col"]:
                cur["end"] = line_no
                cur["tokens"] += 1
                cur["shedLines"] += 1
                cur["spans"].append(span)
                cur["text"] += "\n" + val
                continue
            block = {
                "line": line_no,
                "end": line_no,
                "col": col,
                "tokens": 1,
                "shedLines": 1 if standalone else 0,
                "trailing": not standalone,
                "kind": "line",
                "text": val,
                "spans": [span],
            }
            blocks.append(block)
            cur = block if standalone else None
    except (tokenize.TokenError, IndentationError) as exc:
        return {"path": path, "error": f"TokenError: {exc}"}
    return {"path": path, "loc": len(lines), "tokens": tokens, "directives": directives, "blocks": blocks}


def strip(task):
    rel = task["file"]
    try:
        raw = open(task["absPath"], "rb").read().decode("utf-8")
    except Exception as exc:
        return {"file": rel, "error": str(exc)}
    text = raw.removeprefix("\ufeff")
    full_delete = set()
    inline_edits = {}
    for blk in task["blocks"]:
        for sp in blk["spans"]:
            if blk["trailing"]:
                inline_edits[sp["line"]] = sp["col"]
            else:
                full_delete.add(sp["line"])

    out = []
    for ln, line in enumerate(io.StringIO(text).readlines(), start=1):
        if ln in full_delete:
            continue
        if ln in inline_edits:
            eol = "\r\n" if line.endswith("\r\n") else ("\n" if line.endswith("\n") else "")
            line = line[: inline_edits[ln]].rstrip(" \t") + eol
        out.append(line)
    new_text = "".join(out)

    try:
        before_ast = ast.dump(ast.parse(text, filename=rel))
        after_ast = ast.dump(ast.parse(new_text, filename=rel))
    except SyntaxError as exc:
        return {"file": rel, "error": f"SyntaxError: {exc}"}
    if before_ast != after_ast:
        return {"file": rel, "error": "AST changed after stripping"}
    return {"file": rel, "candidate": raw[: len(raw) - len(text)] + new_text}


if __name__ == "__main__":
    work = {"scan": scan, "strip": strip}[sys.argv[1]]
    for item in json.load(sys.stdin):
        print(json.dumps(work(item)))
