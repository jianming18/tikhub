import { readFile, stat } from "node:fs/promises";
import { dirname, extname, isAbsolute, relative, resolve } from "node:path";
import GithubSlugger from "github-slugger";
import { fromMarkdown } from "mdast-util-from-markdown";
import { toString as textFromNode } from "mdast-util-to-string";
import { visit } from "unist-util-visit";
import { bannedTerms } from "./doc-terms.mjs";
import { listWorkspaceFiles, workspaceRoot } from "./workspace-files.mjs";

const markdownExtensions = new Set([".md", ".markdown"]);
const documents = new Map();
const exampleMarkers = ["例如", "示例", "举例"];
const repoPathPattern =
  /(?:^|\s)((?:apps|packages|scripts|deploy|docs)\/[^\s]*)/g;
const pathPlaceholderPattern = /[*{}<>…]|\.\.\./;
const trailingPunctuationPattern = /[),.;:!?，。；：、）】」》]+$/u;

async function parseDocument(path) {
  if (!documents.has(path)) {
    const content = await readFile(path, "utf8");
    const tree = fromMarkdown(content);
    const lines = content.split("\n").length - Number(content.endsWith("\n"));
    const bytes = Buffer.byteLength(content);
    const code = [];
    const prose = [];
    let inMap = false;
    const slugger = new GithubSlugger();
    const anchors = new Set();
    const links = [];

    visit(tree, (node, _index, parent) => {
      if (node.type === "heading") {
        const slug = slugger.slug(textFromNode(node, { includeHtml: false }));
        anchors.add(slug);
        if (node.depth <= 2) inMap = slug === "文档地图";
      }

      if (node.type === "html") {
        for (const match of node.value.matchAll(
          /<a\b[^>]*?\s(?:id|name)\s*=\s*["']([^"']+)["']/gi,
        )) {
          anchors.add(match[1]);
        }
      }

      if (["link", "image", "definition"].includes(node.type)) {
        links.push({
          url: node.url,
          line: node.position.start.line,
          indexed: inMap && node.type === "link",
        });
      }

      if (node.type === "inlineCode" || node.type === "code") {
        code.push({
          value: node.value,
          line: node.position.start.line + Number(node.type === "code"),
        });
      }

      if (node.type === "text") {
        const isAdrLinkText =
          parent?.type === "link" && /(?:^|\/)adr\//.test(parent.url);
        if (!isAdrLinkText)
          prose.push({ value: node.value, line: node.position.start.line });
      }
    });

    documents.set(path, {
      anchors,
      links,
      code,
      prose,
      rawLines: content.split("\n"),
      lines,
      bytes,
    });
  }

  return documents.get(path);
}

async function checkLink(source, url) {
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(url)) return;

  const hashIndex = url.indexOf("#");
  const pathAndQuery = hashIndex === -1 ? url : url.slice(0, hashIndex);
  let linkPath;
  let anchor;
  try {
    linkPath = decodeURIComponent(pathAndQuery.split("?")[0]);
    anchor =
      hashIndex === -1 ? "" : decodeURIComponent(url.slice(hashIndex + 1));
  } catch {
    return "invalid URL encoding";
  }

  const target = !linkPath
    ? source
    : linkPath.startsWith("/")
      ? resolve(workspaceRoot, `.${linkPath}`)
      : resolve(dirname(source), linkPath);

  const localPath = relative(workspaceRoot, target);
  if (
    localPath === ".." ||
    localPath.startsWith("../") ||
    isAbsolute(localPath)
  ) {
    return "path leaves the workspace";
  }

  const info = await stat(target, { throwIfNoEntry: false }).catch((error) => {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return undefined;
    throw error;
  });
  if (!info) return "target does not exist";

  if (!anchor) return;
  const anchorTarget = info.isDirectory()
    ? resolve(target, "README.md")
    : target;
  if (!markdownExtensions.has(extname(anchorTarget).toLowerCase())) return;
  const document = await parseDocument(anchorTarget).catch((error) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
  if (!document?.anchors.has(anchor)) return "heading or anchor does not exist";
}

const files = listWorkspaceFiles().filter((file) =>
  markdownExtensions.has(extname(file).toLowerCase()),
);

const { scripts } = JSON.parse(
  await readFile(resolve(workspaceRoot, "package.json"), "utf8"),
);
const readme = await parseDocument(resolve(workspaceRoot, "README.md"));
const indexed = new Set();
const categories = new Set();
for (const { url, indexed: inMap } of readme.links) {
  if (!inMap || !url || /^(?:[a-z]+:|\/\/|#)/i.test(url)) continue;
  let linkPath;
  try {
    linkPath = decodeURIComponent(url.split(/[?#]/)[0]);
  } catch {
    // checkLink reports malformed URLs with their source line.
    continue;
  }
  const path = relative(
    workspaceRoot,
    resolve(workspaceRoot, linkPath),
  ).replaceAll("\\", "/");
  indexed.add(path);
  if (/^docs\/[^/]+$/.test(path) && url.endsWith("/")) categories.add(path);
}

let checked = 0;
let errors = 0;
function report(file, line, problem) {
  console.error(`${file}:${line} ${problem}`);
  errors++;
}

function checkDocument(file, doc) {
  const isAgentsFile = file === "AGENTS.md" || file.endsWith("/AGENTS.md");
  if (file !== "README.md" && !isAgentsFile && !indexed.has(file))
    report(file, 1, "missing from README 文档地图");
  if (
    !["README.md", "AGENTS.md", "DESIGN.md", "GLOSSARY.md"].includes(file) &&
    !isAgentsFile &&
    !categories.has(dirname(file).replaceAll("\\", "/"))
  )
    report(file, 1, "outside a documented category");
  if (doc.lines > 300 || doc.bytes > 20000)
    report(file, 1, `split document (${doc.lines} lines, ${doc.bytes} bytes)`);
  if (file !== "GLOSSARY.md" && !file.startsWith("docs/adr/")) {
    for (const { value, line } of doc.prose) {
      for (const [offset, text] of value.split("\n").entries()) {
        for (const term of bannedTerms) {
          if (text.includes(term))
            report(
              file,
              line + offset,
              `avoid term "${term}" (use the GLOSSARY.md entry)`,
            );
        }
      }
    }
  }
  for (const { value, line } of doc.code) {
    for (const [offset, text] of value.split("\n").entries()) {
      const lineNumber = line + offset;
      for (const [, name] of text.matchAll(/\bpnpm\s+run\s+([\w:-]+)/g)) {
        if (!Object.hasOwn(scripts, name))
          report(file, lineNumber, `unknown root script: ${name}`);
      }
      const rawLine = doc.rawLines[lineNumber - 1] ?? "";
      if (exampleMarkers.some((marker) => rawLine.includes(marker))) continue;
      for (const [, token] of text.matchAll(repoPathPattern)) {
        if (pathPlaceholderPattern.test(token)) continue;
        const path = token
          .replace(/[?#].*$/, "")
          .replace(/:\d+(?:-\d+)?$/, "")
          .replace(trailingPunctuationPattern, "");
        if (path) doc.links.push({ url: `/${path}`, line: lineNumber });
      }
    }
  }
}

for (const file of files) {
  const source = resolve(workspaceRoot, file);
  const document = await parseDocument(source).catch((error) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
  if (!document) continue;
  checked++;
  checkDocument(file, document);

  for (const { url, line } of document.links) {
    const problem = await checkLink(source, url);
    if (!problem) continue;
    report(file, line, `${problem}: ${url}`);
  }
}

if (errors) {
  process.exitCode = 1;
} else {
  console.log(
    `Checked index, size, terms, paths, scripts, links and anchors in ${checked} Markdown files.`,
  );
}
