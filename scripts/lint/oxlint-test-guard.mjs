import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { normalizeRelPath } from "./comment-rules.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = resolve(HERE, "../..");
const DEFAULT_RATCHET = resolve(HERE, "test-ratchet.json");

const TEST_FILE_RE = /\.(?:test|spec)\.[cm]?[jt]sx?$/i;
const VITE_ASSET_QUERY_RE = /\?(?:url|worker|raw|inline)(?:&|$)/;
const IGNORED_TEST_RE =
  /(?:^|\/)(?:node_modules|renders|chunks|demo|test\/fixtures|__fixtures__)(?:\/|$)|^(?:vault|films)(?:\/|$)/;

const SOURCE_EXT_RE = /\.(?:ts|tsx|mts|cts|js|mjs|cjs|jsx|css|scss|wgsl|glsl|md)$/i;
const REPO_SOURCE_DIR_RE =
  /(?:^|[\\/])(?:src|app|packages|scripts|templates|\.claude[\\/]skills)(?:[\\/]|$)/i;
const FIXTURE_OR_TMP_RE = /(?:^|[\\/])(?:fixtures|__fixtures__|tmp|temp|demo)(?:[\\/]|$)/i;
const REPO_ROOT_IDENT_RE = /^(?:REPO_ROOT|ROOT|STUDIO|PKG_ROOT|APP_ROOT|PROJECT_ROOT)$/;
const TMP_IDENT_RE = /(?:tmp|temp|out|work|dir|film|scratch|sandbox|dest|target|generated)/i;

const ALLOW_COMMENT_RE = /test-guard-allow:\s*([a-z-]+)\s*--\s*(.+)/;
const QUARANTINE_RE = /quarantine:\s*#\d+|https:\/\/github\.com\/[^\s/]+\/[^\s/]+\/issues\/\d+/;

const TEST_ROOTS = new Set(["test", "it", "describe", "suite"]);
const LEAF_TESTS = new Set(["test", "it"]);
const FOCUS_MODS = new Set(["only"]);
const SKIP_MODS = new Set(["skip", "todo"]);
const LEGACY_FOCUS_FNS = new Set(["fit", "ftest", "fdescribe"]);
const LEGACY_SKIP_FNS = new Set(["xit", "xtest", "xdescribe"]);
const TIMER_FNS = new Set(["setTimeout", "setInterval", "setImmediate"]);
const MOCK_CALL_MATCHERS = new Set([
  "toHaveBeenCalled",
  "toHaveBeenCalledTimes",
  "toHaveBeenCalledWith",
  "toHaveBeenLastCalledWith",
  "toHaveBeenNthCalledWith",
  "toReturn",
  "toHaveReturned",
  "toHaveReturnedTimes",
  "toHaveReturnedWith",
]);
const LOOPS = new Set(["ForStatement", "ForInStatement", "ForOfStatement"]);
const FUNCTIONS = new Set(["ArrowFunctionExpression", "FunctionExpression", "FunctionDeclaration"]);
const ASSERT_HELPER_RE = /^(?:assert|expect|check|verify)[A-Z_]/;

const loadRatchet = () => {
  const ratchetPath = process.env.MC_TEST_RATCHET || DEFAULT_RATCHET;
  if (!existsSync(ratchetPath)) return null;
  const parsed = JSON.parse(readFileSync(ratchetPath, "utf8"));
  if (
    !parsed ||
    typeof parsed.files !== "object" ||
    parsed.files === null ||
    Array.isArray(parsed.files)
  ) {
    throw new Error(`Invalid test ratchet schema in ${ratchetPath}: expected "files" object`);
  }
  return parsed;
};

const getRepoRoot = () =>
  process.env.MC_TEST_ROOT ? resolve(process.env.MC_TEST_ROOT) : DEFAULT_ROOT;

const isTestFile = (filename, root) => {
  if (!filename || !TEST_FILE_RE.test(filename)) return false;
  const rel = normalizeRelPath(filename, root);
  return !IGNORED_TEST_RE.test(rel);
};

const unwrap = (node) => {
  let cur = node;
  while (
    cur &&
    (cur.type === "ChainExpression" ||
      cur.type === "TSAsExpression" ||
      cur.type === "TSSatisfiesExpression" ||
      cur.type === "TSNonNullExpression" ||
      cur.type === "ParenthesizedExpression")
  ) {
    cur = cur.expression;
  }
  return cur;
};

const propName = (node) => {
  if (!node) return null;
  if (node.type === "Identifier") return node.name;
  if (node.type === "Literal" && typeof node.value === "string") return node.value;
  return null;
};

const calleeChain = (callee) => {
  const members = [];
  let cur = unwrap(callee);
  while (cur) {
    if (cur.type === "Identifier") {
      return { root: cur.name, members: members.reverse(), node: cur };
    }
    if (cur.type === "MemberExpression") {
      if (cur.computed && cur.property?.type !== "Literal") return null;
      const name = propName(cur.property);
      if (!name) return null;
      members.push(name);
      cur = unwrap(cur.object);
      continue;
    }
    if (cur.type === "CallExpression") {
      cur = unwrap(cur.callee);
      continue;
    }
    return null;
  }
  return null;
};

const enclosingTestLine = (node) => {
  let cur = node.parent;
  while (cur) {
    if (cur.type === "CallExpression") {
      const chain = calleeChain(cur.callee);
      if (chain && TEST_ROOTS.has(chain.root)) return cur.loc?.start?.line ?? null;
    }
    cur = cur.parent;
  }
  return null;
};

const isLineDisabledByOxlint = (sourceCode, line, ruleId) => {
  if (!line || typeof sourceCode.getDisableDirectives !== "function") return false;
  for (const d of sourceCode.getDisableDirectives().directives ?? []) {
    if (d.type === "enable" || !d.justification?.trim()) continue;
    const targetsRule =
      !d.rules?.length || d.rules.some((r) => r === ruleId || r === `mc-test/${ruleId}`);
    if (!targetsRule) continue;
    const dLine = d.node?.loc?.end?.line;
    if (d.type === "disable") {
      if (dLine <= line) return true;
    } else if (d.type === "disable-next-line" && dLine === line - 1) {
      return true;
    } else if (d.type === "disable-line" && dLine === line) {
      return true;
    }
  }
  return false;
};

const hasAllowComment = (sourceCode, node, kind, ruleId) => {
  const line = node.loc?.start?.line;
  if (!line) return false;
  const testLine = enclosingTestLine(node);
  if (
    isLineDisabledByOxlint(sourceCode, line, ruleId) ||
    (testLine && isLineDisabledByOxlint(sourceCode, testLine, ruleId))
  ) {
    return true;
  }
  for (const comment of sourceCode.getAllComments()) {
    const cLine = comment.loc?.end?.line;
    const nearNode = cLine === line || cLine === line - 1;
    const nearTest = testLine !== null && (cLine === testLine || cLine === testLine - 1);
    const topOfFile = (comment.loc?.start?.line ?? 99) <= 3;
    if (!nearNode && !nearTest && !topOfFile) continue;
    const match = ALLOW_COMMENT_RE.exec(comment.value);
    if (match && (match[1] === kind || match[1] === "all") && match[2].trim().length > 0) {
      return true;
    }
  }
  return false;
};

const hasQuarantineComment = (sourceCode, node) => {
  const line = node.loc?.start?.line;
  if (!line) return false;
  if (isLineDisabledByOxlint(sourceCode, line, "no-unreasoned-skip")) return true;
  for (const comment of sourceCode.getAllComments()) {
    const cLine = comment.loc?.end?.line;
    if (cLine !== line && cLine !== line - 1) continue;
    if (QUARANTINE_RE.test(comment.value) || ALLOW_COMMENT_RE.test(comment.value)) return true;
  }
  return false;
};

const collectPathEvidence = (
  node,
  evidence = { strings: [], idents: [], hasImportMeta: false },
) => {
  const cur = unwrap(node);
  if (!cur) return evidence;
  if (cur.type === "Literal" && typeof cur.value === "string") {
    evidence.strings.push(cur.value);
  } else if (cur.type === "TemplateLiteral") {
    for (const q of cur.quasis ?? []) {
      if (q.value?.raw) evidence.strings.push(q.value.raw);
    }
    for (const ex of cur.expressions ?? []) collectPathEvidence(ex, evidence);
  } else if (cur.type === "Identifier") {
    evidence.idents.push(cur.name);
  } else if (cur.type === "MetaProperty") {
    evidence.hasImportMeta = true;
  } else if (cur.type === "MemberExpression") {
    if (cur.object?.type === "MetaProperty") evidence.hasImportMeta = true;
    else collectPathEvidence(cur.object, evidence);
    collectPathEvidence(cur.property, evidence);
  } else if (cur.type === "CallExpression" || cur.type === "NewExpression") {
    for (const arg of cur.arguments ?? []) collectPathEvidence(arg, evidence);
  } else if (cur.type === "BinaryExpression") {
    collectPathEvidence(cur.left, evidence);
    collectPathEvidence(cur.right, evidence);
  }
  return evidence;
};

const isSourceGrepArg = (arg) => {
  const ev = collectPathEvidence(arg);
  const joined = ev.strings.join("/");
  if (FIXTURE_OR_TMP_RE.test(joined)) return false;
  if (
    ev.idents.some((id) => TMP_IDENT_RE.test(id)) &&
    !ev.hasImportMeta &&
    !ev.idents.some((id) => REPO_ROOT_IDENT_RE.test(id))
  ) {
    return false;
  }
  const hasSourceExt = ev.strings.some((s) => SOURCE_EXT_RE.test(s));
  const hasRepoRoot = ev.hasImportMeta || ev.idents.some((id) => REPO_ROOT_IDENT_RE.test(id));
  const hasSourceDir = REPO_SOURCE_DIR_RE.test(joined) || ev.strings.some((s) => s.includes(".."));
  if (hasSourceExt && (hasRepoRoot || hasSourceDir)) return true;
  if (hasRepoRoot && ev.strings.some((s) => /(?:^|[\\/])(?:src|app|SKILL\.md)/i.test(s)))
    return true;
  return false;
};

const walkSubtree = (root, onNode, stopAtFunctions = false) => {
  const stack = [root];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node || typeof node !== "object") continue;
    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]);
      continue;
    }
    if (typeof node.type !== "string") continue;
    onNode(node);
    if (stopAtFunctions && node !== root && FUNCTIONS.has(node.type)) continue;
    for (const [key, val] of Object.entries(node)) {
      if (key === "parent" || key === "loc" || key === "range") continue;
      if (val && typeof val === "object") stack.push(val);
    }
  }
};

const isInsideTestCallback = (node) => {
  let cur = node.parent;
  while (cur) {
    if (cur.type === "CallExpression") {
      const chain = calleeChain(cur.callee);
      if (chain && LEAF_TESTS.has(chain.root)) return true;
    }
    cur = cur.parent;
  }
  return false;
};

const isLiteralEqual = (a, b) => {
  const ua = unwrap(a);
  const ub = unwrap(b);
  return ua?.type === "Literal" && ub?.type === "Literal" && ua.value === ub.value;
};

const inspectExpectChain = (callNode) => {
  let cur = callNode.parent;
  if (!cur || cur.type !== "MemberExpression") return null;
  const expectArgs = callNode.arguments ?? [];
  let negated = false;
  while (cur && cur.type === "MemberExpression") {
    const name = propName(cur.property);
    if (name === "not" || name === "resolves" || name === "rejects") {
      if (name === "not") negated = !negated;
      cur = cur.parent;
      continue;
    }
    if (cur.parent?.type === "CallExpression" && cur.parent.callee === cur) {
      const matcherArgs = cur.parent.arguments ?? [];
      if (MOCK_CALL_MATCHERS.has(name)) return "mock";
      if (name === "toBeDefined" && !negated) return "smoke";
      if (name === "toBeUndefined" && negated) return "smoke";
      if ((name === "toThrow" || name === "toThrowError") && negated && matcherArgs.length === 0) {
        return "smoke";
      }
      if (
        name === "toBe" &&
        expectArgs[0]?.type === "UnaryExpression" &&
        expectArgs[0].operator === "typeof"
      ) {
        return "smoke";
      }
      if (
        (name === "toBe" || name === "toEqual") &&
        matcherArgs.length === 1 &&
        isLiteralEqual(expectArgs[0], matcherArgs[0])
      ) {
        return "smoke";
      }
      return "real";
    }
    return "real";
  }
  return "real";
};

const analyzeTestBody = (fnNode) => {
  const body = fnNode?.body;
  if (!body) return { real: 0, smoke: 0, mock: 0, helpers: 0, empty: true };
  if (body.type === "BlockStatement" && body.body.length === 0) {
    return { real: 0, smoke: 0, mock: 0, helpers: 0, empty: true };
  }
  let real = 0;
  let smoke = 0;
  let mock = 0;
  let helpers = 0;
  let statements = body.type === "BlockStatement" ? body.body.length : 1;

  walkSubtree(body, (node) => {
    if (node.type !== "CallExpression") return;
    const chain = calleeChain(node.callee);
    if (!chain) return;
    if (chain.root === "expect" && chain.members.length === 0) {
      const kind = inspectExpectChain(node);
      if (kind === "mock") mock++;
      else if (kind === "smoke") smoke++;
      else real++;
      return;
    }
    if (chain.root === "assert") {
      const leaf = chain.members.at(-1);
      if (leaf === "doesNotThrow" && (node.arguments?.length ?? 0) <= 1) smoke++;
      else real++;
      return;
    }
    if (
      ASSERT_HELPER_RE.test(chain.root) ||
      (chain.root === "rule" && (chain.members[0] === "valid" || chain.members[0] === "invalid"))
    ) {
      helpers++;
    }
  });

  return {
    real,
    smoke,
    mock,
    helpers,
    empty: real === 0 && smoke === 0 && mock === 0 && helpers === 0 && statements <= 1,
  };
};

const findTestCallback = (callNode) => {
  for (const arg of callNode.arguments ?? []) {
    const u = unwrap(arg);
    if (u && FUNCTIONS.has(u.type)) return u;
  }
  return null;
};

const hasBoolTrueOption = (arg, keyName) => {
  const u = unwrap(arg);
  if (!u || u.type !== "ObjectExpression") return false;
  return (u.properties ?? []).some(
    (p) =>
      p.type === "Property" &&
      propName(p.key) === keyName &&
      unwrap(p.value)?.type === "Literal" &&
      unwrap(p.value).value === true,
  );
};

const isTimeoutDeadlinePromise = (callNode) => {
  let cur = callNode.parent;
  while (cur && !FUNCTIONS.has(cur.type)) cur = cur.parent;
  if (!cur) return false;
  let hasReject = false;
  walkSubtree(
    cur.body,
    (n) => {
      if (
        n.type === "CallExpression" &&
        n.callee?.type === "Identifier" &&
        n.callee.name === "rej"
      ) {
        hasReject = true;
      }
      if (
        n.type === "NewExpression" &&
        n.callee?.type === "Identifier" &&
        n.callee.name === "Error"
      ) {
        hasReject = true;
      }
    },
    true,
  );
  return hasReject;
};

const isFakeTimerMethod = (node) => {
  let cur = node.parent;
  while (cur) {
    if (FUNCTIONS.has(cur.type)) {
      const owner = cur.parent;
      if (
        owner &&
        (owner.type === "Property" || owner.type === "MethodDefinition") &&
        TIMER_FNS.has(propName(owner.key))
      ) {
        return true;
      }
    }
    cur = cur.parent;
  }
  return false;
};

const isInsideTestLoop = (node) => {
  let cur = node.parent;
  while (cur) {
    if (LOOPS.has(cur.type)) return true;
    if (FUNCTIONS.has(cur.type)) return false;
    cur = cur.parent;
  }
  return false;
};

const collectFileDiagnostics = (context, root) => {
  const sourceCode = context.sourceCode;
  const filename = context.filename ?? "";
  const relPath = normalizeRelPath(filename, root);
  const text = sourceCode.text;
  const usesNodeTest = /["']node:test["']/.test(text);
  const totalLines = text.length === 0 ? 0 : text.replace(/\r?\n$/, "").split(/\r?\n/).length;

  const byRule = {
    sourceGrep: [],
    realTimeWait: [],
    tautological: [],
    skipOnlyTodo: [],
    mockChoreography: [],
    testInLoop: [],
  };
  let testCount = 0;

  const visit = (ast) => {
    walkSubtree(ast, (node) => {
      if (node.type !== "CallExpression") return;
      const chain = calleeChain(node.callee);
      if (!chain) return;

      if (
        (chain.root === "readFileSync" && chain.members.length === 0) ||
        (chain.root === "readFile" && chain.members.length === 0) ||
        (chain.root === "Bun" && chain.members[0] === "file") ||
        ((chain.root === "fs" || chain.root === "promises") && chain.members.includes("readFile"))
      ) {
        if (
          !hasAllowComment(sourceCode, node, "source-grep", "no-source-grep") &&
          isSourceGrepArg(node.arguments?.[0])
        ) {
          byRule.sourceGrep.push({
            node,
            message:
              "Do not grep or read production source files in tests. Import the module and test its runtime behavior or exports directly. (Architectural guards: // test-guard-allow: source-grep -- <reason>)",
          });
        }
      }

      if (
        (chain.root === "Bun" && chain.members[0] === "sleep") ||
        (TIMER_FNS.has(chain.root) && chain.members.length === 0) ||
        ((chain.root === "globalThis" || chain.root === "window") &&
          TIMER_FNS.has(chain.members[0]))
      ) {
        if (
          isInsideTestCallback(node) &&
          !hasAllowComment(sourceCode, node, "real-time-wait", "no-real-time-wait") &&
          !isTimeoutDeadlinePromise(node) &&
          !isFakeTimerMethod(node)
        ) {
          byRule.realTimeWait.push({
            node,
            message:
              "Real-clock wait in test (`setTimeout` / `Bun.sleep`). Await the event, promise, or state transition directly, or inject a deterministic clock. (Boundary wait: // test-guard-allow: real-time-wait -- <reason>)",
          });
        }
      }

      if (
        ((chain.root === "mock" && chain.members[0] === "module") ||
          ((chain.root === "vi" || chain.root === "jest") && chain.members[0] === "mock")) &&
        node.arguments?.[0]?.type === "Literal" &&
        typeof node.arguments[0].value === "string" &&
        node.arguments[0].value.startsWith(".") &&
        !VITE_ASSET_QUERY_RE.test(node.arguments[0].value) &&
        !hasAllowComment(sourceCode, node, "mock-choreography", "no-mock-choreography")
      ) {
        byRule.mockChoreography.push({
          node,
          message:
            "Avoid mocking internal relative modules (`mock.module('./...')`). Test real modules together or pass fakes at system boundaries.",
        });
      }

      if (LEGACY_FOCUS_FNS.has(chain.root) && chain.members.length === 0) {
        byRule.skipOnlyTodo.push({
          node,
          message: `Focused test (\`${chain.root}\`) must never be committed.`,
        });
      } else if (LEGACY_SKIP_FNS.has(chain.root) && chain.members.length === 0) {
        if (!hasQuarantineComment(sourceCode, node)) {
          byRule.skipOnlyTodo.push({
            node,
            message: `Disabled test (\`${chain.root}\`) needs \`// quarantine: #123\` above it or should be deleted.`,
          });
        }
      }

      if (!TEST_ROOTS.has(chain.root)) return;
      if (chain.members.includes("extend")) return;

      const isLeaf = LEAF_TESTS.has(chain.root);
      if (isLeaf) testCount++;

      if (!usesNodeTest && isInsideTestLoop(node)) {
        byRule.testInLoop.push({
          node: node.callee,
          message: `Do not declare \`${chain.root}(...)\` inside a loop. Use \`${chain.root}.each(cases)(...)\` instead.`,
        });
      }

      if (chain.members.some((m) => FOCUS_MODS.has(m))) {
        byRule.skipOnlyTodo.push({
          node: node.callee,
          message: "Focused test (`.only`) must never be committed.",
        });
        return;
      }

      const hasSkipMod =
        chain.members.some((m) => SKIP_MODS.has(m)) ||
        hasBoolTrueOption(node.arguments?.[1], "skip") ||
        hasBoolTrueOption(node.arguments?.[1], "todo") ||
        hasBoolTrueOption(node.arguments?.[2], "skip") ||
        hasBoolTrueOption(node.arguments?.[2], "todo");
      if (hasSkipMod) {
        if (!hasQuarantineComment(sourceCode, node)) {
          byRule.skipOnlyTodo.push({
            node: node.callee,
            message:
              "Skipped/todo test needs `// quarantine: #123` above it or should be deleted (no dead placeholders).",
          });
        }
        return;
      }

      if (!isLeaf || chain.members.includes("skipIf") || chain.members.includes("runIf")) return;
      const fn = findTestCallback(node);
      if (!fn) return;
      const stats = analyzeTestBody(fn);
      if (stats.empty) {
        byRule.tautological.push({
          node: node.callee,
          message:
            "Empty test body with zero assertions. Assert real behavioral output or delete this test.",
        });
      } else if (stats.smoke > 0 && stats.real === 0 && stats.mock === 0 && stats.helpers === 0) {
        byRule.tautological.push({
          node: node.callee,
          message:
            "Smoke-only/tautological test (only asserts `.toBeDefined()` / `.not.toThrow()` / `typeof`). Assert actual return values, state transitions, or error messages.",
        });
      }

      if (
        !hasAllowComment(sourceCode, node, "mock-choreography", "no-mock-choreography") &&
        (stats.mock >= 4 || (stats.mock >= 2 && stats.real === 0 && stats.helpers === 0))
      ) {
        byRule.mockChoreography.push({
          node: node.callee,
          message: `Excessive mock-call choreography (${stats.mock} \`toHaveBeenCalled*\` checks, ${stats.real} state assertions). Test observable state/output instead of internal call sequences.`,
        });
      }
    });
  };

  return { relPath, totalLines, testCount: () => testCount, byRule, visit };
};

const makeRule = (ruleKey, description, ratchetField) => ({
  meta: {
    type: "problem",
    docs: { description },
  },
  create(context) {
    const root = getRepoRoot();
    if (!isTestFile(context.filename ?? "", root)) return {};
    const ratchet = loadRatchet();
    return {
      Program(ast) {
        const collected = collectFileDiagnostics(context, root);
        collected.visit(ast);
        const items = collected.byRule[ruleKey] ?? [];
        const entry = ratchet?.files?.[collected.relPath];
        const ceiling =
          ratchet === null
            ? 0
            : Number.isInteger(entry?.[ratchetField]) && entry[ratchetField] > 0
              ? entry[ratchetField]
              : 0;
        for (const item of items.slice(ceiling)) {
          context.report(item);
        }
      },
    };
  },
});

const extractRule = {
  meta: {
    type: "suggestion",
    docs: { description: "Internal AST extractor for scripts/test-guard.mjs." },
  },
  create(context) {
    const outPath = process.env.MC_TEST_EXTRACT_OUT;
    if (!outPath) return {};
    const root = getRepoRoot();
    if (!isTestFile(context.filename ?? "", root)) return {};
    return {
      Program(ast) {
        const collected = collectFileDiagnostics(context, root);
        collected.visit(ast);
        const counts = {
          sourceGrep: collected.byRule.sourceGrep.length,
          realTimeWait: collected.byRule.realTimeWait.length,
          tautological: collected.byRule.tautological.length,
          skipOnlyTodo: collected.byRule.skipOnlyTodo.length,
          mockChoreography: collected.byRule.mockChoreography.length,
          testInLoop: collected.byRule.testInLoop.length,
        };
        const record = {
          file: collected.relPath,
          loc: collected.totalLines,
          tests: collected.testCount(),
          counts,
        };
        appendFileSync(outPath, `${JSON.stringify(record)}\n`);
      },
    };
  },
};

export default {
  meta: { name: "mc-test" },
  rules: {
    "no-source-grep": makeRule(
      "sourceGrep",
      "Ban reading/grepping production source files in tests.",
      "sourceGrep",
    ),
    "no-real-time-wait": makeRule(
      "realTimeWait",
      "Ban real-clock sleeps (setTimeout/Bun.sleep) in tests.",
      "realTimeWait",
    ),
    "no-tautological-test": makeRule(
      "tautological",
      "Ban empty and smoke-only/tautological tests.",
      "tautological",
    ),
    "no-unreasoned-skip": makeRule(
      "skipOnlyTodo",
      "Ban .only and unquarantined .skip/.todo tests.",
      "skipOnlyTodo",
    ),
    "no-mock-choreography": makeRule(
      "mockChoreography",
      "Ban excessive mock-call choreography mirrors and internal module mocking.",
      "mockChoreography",
    ),
    "no-test-in-loop": makeRule(
      "testInLoop",
      "Ban declaring tests inside loops; use test.each instead.",
      "testInLoop",
    ),
    extract: extractRule,
  },
};
