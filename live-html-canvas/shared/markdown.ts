import { Marked, type Tokens } from 'marked';

const MARKDOWN_EXT_RE = /\.(md|markdown|mdown|mkd|mkdn)$/i;
const MARKDOWN_MIME_SET = new Set(['text/markdown', 'text/x-markdown']);

const markdownParser = new Marked({
  gfm: true,
  breaks: false,
  renderer: {
    checkbox({ checked }: Tokens.Checkbox): string {
      return checked
        ? '<span class="md-checkbox" aria-label="erledigt">☑</span> '
        : '<span class="md-checkbox" aria-label="offen">☐</span> ';
    },
  },
});

export function isMarkdownFileName(fileName: string, mimeType?: string): boolean {
  if (MARKDOWN_EXT_RE.test(fileName.trim())) {
    return true;
  }
  const normalizedMime = mimeType?.split(';')[0]?.trim().toLowerCase();
  return Boolean(normalizedMime && MARKDOWN_MIME_SET.has(normalizedMime));
}

export function stripMarkdownExtension(fileName: string): string {
  return fileName.replace(MARKDOWN_EXT_RE, '').trim();
}

function stripYamlFrontmatter(input: string): { content: string; frontmatterTitle?: string } {
  const withoutBom = input.replace(/^\uFEFF/, '');
  const match = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(withoutBom);
  if (!match) {
    return { content: withoutBom };
  }
  const yamlBlock = match[1];
  let frontmatterTitle: string | undefined;
  const titleMatch = /^title[ \t]*:[ \t]*(.+?)[ \t]*$/im.exec(yamlBlock);
  if (titleMatch) {
    const rawVal = titleMatch[1].trim();
    const unquoted =
      (rawVal.startsWith('"') && rawVal.endsWith('"')) ||
      (rawVal.startsWith("'") && rawVal.endsWith("'"))
        ? rawVal.slice(1, -1).trim()
        : rawVal;
    if (unquoted) {
      frontmatterTitle = unquoted;
    }
  }
  return {
    content: withoutBom.slice(match[0].length),
    frontmatterTitle,
  };
}

function extractFirstH1Title(markdown: string): string | undefined {
  const tokens = markdownParser.lexer(markdown);
  for (const token of tokens) {
    if (token.type === 'heading' && (token as Tokens.Heading).depth === 1) {
      const text = (token as Tokens.Heading).text
        .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .replace(/[`*_~]+/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (text) return text;
    }
  }
  return undefined;
}

export function markdownToHtml(
  rawMarkdown: string,
  fallbackFileName?: string,
): { html: string; title: string } {
  const { content, frontmatterTitle } = stripYamlFrontmatter(rawMarkdown);
  const trimmed = content.trim();
  if (!trimmed) {
    throw new Error('Die übergebene Markdown-Datei ist leer.');
  }

  const rendered = markdownParser.parse(trimmed, { async: false });
  if (typeof rendered !== 'string' || !rendered.trim()) {
    throw new Error('Markdown konnte nicht in HTML umgewandelt werden.');
  }

  const baseName = fallbackFileName
    ? stripMarkdownExtension(fallbackFileName.split(/[\\/]/).pop() ?? fallbackFileName)
    : '';
  const title = frontmatterTitle || extractFirstH1Title(trimmed) || baseName || 'Markdown-Dokument';

  return {
    html: rendered.trim(),
    title,
  };
}
