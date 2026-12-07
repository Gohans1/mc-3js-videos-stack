import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { isAllowedComment, normalizeRelPath } from "./comment-rules.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = resolve(HERE, "../..");
const getRepoRoot = () =>
  process.env.MC_COMMENTS_ROOT ? resolve(process.env.MC_COMMENTS_ROOT) : DEFAULT_ROOT;

const DIRECTIVE_LINE_RE =
  /^\s*\*?\s*(?:(?:oxlint|eslint)-(?:disable|enable)|@ts-(?:expect-error|ignore))/;
const TS_DIRECTIVE_RE = /^\s*\*?\s*@ts-(?:expect-error|ignore)(?![\w-])(.*)$/s;
const EMPTY_COMMENT_RE = /^[\s*]*$/;

const DIVIDER_LINE_RE = /^(?:[-=*#~_/+]{3,}.*|.*[-=*#~_]{3,})$/;
const TEST_STEP_RE = /^(?:arrange|act|assert|given|when|then)\s*[:.]?$/i;
const TASK_MARKER_RE = /\b(?:TODO|FIXME|XXX|HACK)\b/;
const TASK_LINK_RE = /#\d+|https?:\/\//;
const LICENSE_RE = /^!|@license|\bcopyright\b|\bSPDX-License-Identifier\b/i;
const COMMENTED_CODE_RE =
  /^(?:(?:(?:const|let|var)\s+[\w${}[\], ]+=.*|import\s.+\sfrom\s+["'].+["']|(?:await\s+|return\s+)?[\w$.]+\(.*\)|[\w$.[\]]+\s*=\s*.+);|(?:if|for|while|switch)\s*\(.*\)\s*\{|\}(?:\s*else\s*\{)?)$/;
const DECLARATION_RE =
  /^\s*(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:async\s+)?(?:static\s+)?(?:readonly\s+)?(?:(?:const|let|var|function\*?|class|interface|type|enum)\s+)?([A-Za-z_$][\w$]*)\s*[?!]?\s*[:=(<{]/;
const FILLER_WORDS = new Set(
  "a an the of for to in on at by with from and or is are be this that it its as get set return create new current value given whether".split(
    " ",
  ),
);
const MAX_COMMENT_LINES = 4;

const stem = (word) => (word.length > 3 ? word.replace(/([^s])s$/, "$1") : word);

const contentWords = (text) =>
  (text.toLowerCase().match(/[a-z0-9]+/g) ?? [])
    .filter((w) => !FILLER_WORDS.has(w))
    .map(stem)
    .filter((w) => !FILLER_WORDS.has(w));

const identifierWords = (name) =>
  contentWords(
    name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2"),
  );

const cleanCommentLines = (comment) =>
  String(comment.value ?? "")
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*\*?\s?/, "").trim())
    .filter((line) => line !== "");

const collectOwnLineComments = (sourceCode) => {
  const map = new Map();
  for (const comment of sourceCode.getAllComments()) {
    const { line, column } = comment.loc.start;
    if ((sourceCode.lines[line - 1] ?? "").slice(0, column).trim() === "") {
      map.set(comment.loc.end.line, comment);
    }
  }
  return map;
};

const hasExplanationAbove = (comment, ownLineMap) => {
  let above = ownLineMap.get(comment.loc.start.line - 1);
  while (above && (DIRECTIVE_LINE_RE.test(above.value) || EMPTY_COMMENT_RE.test(above.value))) {
    above = ownLineMap.get(above.loc.start.line - 1);
  }
  return above !== undefined;
};

const requireSuppressionReasonRule = {
  meta: {
    type: "suggestion",
    docs: { description: "Require every lint or TypeScript suppression directive to state why." },
    schema: [
      {
        type: "object",
        properties: {
          legacyMax: { type: "object", additionalProperties: { type: "integer" } },
        },
        additionalProperties: false,
      },
    ],
  },
  create(context) {
    return {
      Program() {
        const sourceCode = context.sourceCode;
        const relPath = normalizeRelPath(context.filename ?? "", getRepoRoot());
        const legacyMax = context.options?.[0]?.legacyMax ?? {};
        const ceiling = Number.isInteger(legacyMax[relPath]) ? legacyMax[relPath] : 0;
        const ownLineMap = collectOwnLineComments(sourceCode);
        const unreasoned = [];

        if (typeof sourceCode.getDisableDirectives === "function") {
          for (const directive of sourceCode.getDisableDirectives().directives ?? []) {
            if (directive.type === "enable" || directive.justification?.trim()) continue;
            if (hasExplanationAbove(directive.node, ownLineMap)) continue;
            unreasoned.push({
              loc: directive.node.loc,
              message:
                "Suppression lacks a reason. Append `-- <why>` to the directive or explain why on the line above.",
            });
          }
        }

        for (const comment of sourceCode.getAllComments()) {
          const match = TS_DIRECTIVE_RE.exec(comment.value);
          if (!match) continue;
          const after = match[1].replace(/^[\s:-]+/, "").trim();
          if (after) continue;
          if (hasExplanationAbove(comment, ownLineMap)) continue;
          unreasoned.push({
            loc: comment.loc,
            message:
              "TypeScript suppression lacks a reason. State why after the directive or on the line above.",
          });
        }

        for (const item of unreasoned.slice(ceiling)) {
          context.report(item);
        }
      },
    };
  },
};

const groupCommentBlocks = (comments) => {
  const groups = [];
  for (const comment of comments) {
    const prev = groups.at(-1)?.comments.at(-1);
    const continues =
      comment.type === "Line" &&
      prev?.type === "Line" &&
      prev.loc.end.line === comment.loc.start.line - 1 &&
      prev.loc.start.column === comment.loc.start.column;
    if (continues) {
      groups.at(-1).comments.push(comment);
      groups.at(-1).lines.push(...cleanCommentLines(comment));
    } else {
      groups.push({ comments: [comment], lines: cleanCommentLines(comment) });
    }
  }
  return groups;
};

const restatesDeclaration = (sourceCode, lastLine, lines) => {
  if (lines.some((line) => line.startsWith("@"))) return false;
  const name = DECLARATION_RE.exec(sourceCode.lines[lastLine] ?? "")?.[1];
  if (!name) return false;
  const words = contentWords(lines.join(" "));
  if (words.length === 0 || words.length > 6) return false;
  const nameSet = new Set(identifierWords(name));
  return words.every((w) => nameSet.has(w));
};

const classifyLowValueComment = (sourceCode, filename, comments, lines) => {
  if (lines.length === 0) return null;
  if (comments.some((c) => isAllowedComment(c, filename))) return null;
  const text = comments.map((c) => c.value).join("\n");
  const isLine = comments[0].type === "Line";

  if (isLine && lines.some((l) => DIVIDER_LINE_RE.test(l))) {
    return "Drop the section divider banner; split the file or let function structure group code.";
  }
  if (isLine && lines.length === 1 && TEST_STEP_RE.test(lines[0])) {
    return "Drop the Arrange/Act/Assert or Given/When/Then comment label.";
  }
  if (TASK_MARKER_RE.test(text) && !TASK_LINK_RE.test(text)) {
    return "Link an issue (#123 or URL) on TODO/FIXME/HACK/XXX or remove it.";
  }
  if (isLine && lines.every((l) => COMMENTED_CODE_RE.test(l))) {
    return "Delete commented-out code; git keeps history.";
  }
  if (restatesDeclaration(sourceCode, comments.at(-1).loc.end.line, lines)) {
    return "Drop the comment that only restates the declaration name below it.";
  }
  if (lines.length > MAX_COMMENT_LINES && !LICENSE_RE.test(text)) {
    return `Shorten comment essay (${lines.length} lines > ${MAX_COMMENT_LINES}); fix the workaround or state only the constraint.`;
  }
  return null;
};

const noLowValueCommentsRule = {
  meta: {
    type: "suggestion",
    docs: {
      description:
        "Reject AI-slop comments (dividers, test step labels, commented-out code, restating names, long workaround essays).",
    },
    schema: [
      {
        type: "object",
        properties: {
          legacyMax: { type: "object", additionalProperties: { type: "integer" } },
        },
        additionalProperties: false,
      },
    ],
  },
  create(context) {
    return {
      Program() {
        const sourceCode = context.sourceCode;
        const filename = context.filename ?? "";
        const relPath = normalizeRelPath(filename, getRepoRoot());
        const legacyMax = context.options?.[0]?.legacyMax ?? {};
        const ceiling = Number.isInteger(legacyMax[relPath]) ? legacyMax[relPath] : 0;
        const groups = groupCommentBlocks(sourceCode.getAllComments());
        const issues = [];

        for (const { comments, lines } of groups) {
          const message = classifyLowValueComment(sourceCode, filename, comments, lines);
          if (!message) continue;
          issues.push({
            loc: { start: comments[0].loc.start, end: comments.at(-1).loc.end },
            message,
          });
        }

        for (const issue of issues.slice(ceiling)) {
          context.report(issue);
        }
      },
    };
  },
};

export default {
  meta: { name: "mc-comment-guard" },
  rules: {
    "require-suppression-reason": requireSuppressionReasonRule,
    "no-low-value-comments": noLowValueCommentsRule,
  },
};
