import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import ts from "typescript";

const DEFAULT_SOURCE_DIRECTORY = "artifacts/api-server/src";
const EXCLUDED_DIRECTORY_NAMES = new Set([
  "__fixtures__",
  "__generated__",
  "__mocks__",
  "__tests__",
  "fixtures",
  "generated",
  "mocks",
  "test-fixtures",
]);
const EXCLUDED_FILE_PATTERN = /(?:^|\.)(?:fixture|generated|mock|spec|test)\.[cm]?tsx?$/;
const ARRAY_TYPE = String.raw`(?:"[^"]+"|[A-Za-z_][\w$]*)(?:\s*\.\s*(?:"[^"]+"|[A-Za-z_][\w$]*))?(?:\s+(?:"[^"]+"|[A-Za-z_][\w$]*))*\s*\[\s*\]`;
const UNSAFE_ANY_PATTERNS = [
  new RegExp(String.raw`\bANY\s*\(\s*__EXPR_\d+__\s*::\s*${ARRAY_TYPE}\s*\)`, "i"),
  new RegExp(String.raw`\bANY\s*\(\s*CAST\s*\(\s*__EXPR_\d+__\s+AS\s+${ARRAY_TYPE}\s*\)\s*\)`, "i"),
];

function templateShape(template) {
  if (ts.isNoSubstitutionTemplateLiteral(template)) return template.text;

  let result = template.head.text;
  template.templateSpans.forEach((span, index) => {
    result += `__EXPR_${index}__${span.literal.text}`;
  });
  return result;
}

function isRawSqlTag(tag) {
  return ts.isIdentifier(tag) && tag.text === "sql";
}

export function findUnsafeArraySql(sourceText, fileName = "source.ts") {
  const sourceFile = ts.createSourceFile(
    fileName,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const findings = [];

  function visit(node) {
    if (ts.isTaggedTemplateExpression(node) && isRawSqlTag(node.tag)) {
      const shape = templateShape(node.template);
      if (UNSAFE_ANY_PATTERNS.some((pattern) => pattern.test(shape))) {
        const start = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
        findings.push({
          fileName,
          line: start.line + 1,
          column: start.character + 1,
        });
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return findings;
}

export function isExcludedSourcePath(filePath) {
  const parsed = path.parse(filePath);
  const segments = filePath.split(/[\\/]+/);
  return (
    segments.some((segment) => EXCLUDED_DIRECTORY_NAMES.has(segment)) ||
    EXCLUDED_FILE_PATTERN.test(parsed.base)
  );
}

async function sourceFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = await Promise.all(
    entries.map(async (entry) => {
      const entryPath = path.join(directory, entry.name);
      if (isExcludedSourcePath(entryPath)) return [];
      if (entry.isDirectory()) return sourceFiles(entryPath);
      return /\.[cm]?tsx?$/.test(entry.name) ? [entryPath] : [];
    }),
  );
  return files.flat();
}

export async function checkDirectories(directories) {
  const files = (await Promise.all(directories.map(sourceFiles))).flat();
  const findings = (
    await Promise.all(
      files.map(async (fileName) =>
        findUnsafeArraySql(await readFile(fileName, "utf8"), fileName),
      ),
    )
  ).flat();
  return findings;
}

async function main() {
  const directories = process.argv.slice(2);
  const findings = await checkDirectories(
    directories.length ? directories : [DEFAULT_SOURCE_DIRECTORY],
  );

  if (findings.length === 0) {
    console.log("No unsafe raw SQL ANY() array interpolations found.");
    return;
  }

  console.error(
    "Unsafe raw SQL ANY() array interpolation found. Use typed inArray() or build an explicitly parameterized list:",
  );
  findings.forEach(({ fileName, line, column }) => {
    console.error(`  ${fileName}:${line}:${column}`);
  });
  process.exitCode = 1;
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedPath === path.resolve(new URL(import.meta.url).pathname)) {
  await main();
}