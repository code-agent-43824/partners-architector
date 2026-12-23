import { ClauseStatus } from '@prisma/client';
import {
  AlignmentType,
  Document,
  HeadingLevel,
  type IParagraphOptions,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import { parseDocument } from 'htmlparser2';

import { sanitizeClauseHtml } from '../scenario/html-sanitizer';
import type { AgreementDocument, AgreementSection } from './agreement.types';

/**
 * Minimal structural view of htmlparser2's DOM nodes (from `domhandler`),
 * kept local so we don't depend on domhandler's types directly.
 */
interface DomNode {
  type: string;
  data?: string; // text nodes
  name?: string; // elements
  children?: DomNode[];
}

function isText(node: DomNode): boolean {
  return node.type === 'text' && typeof node.data === 'string';
}

function isElement(node: DomNode): boolean {
  return typeof node.name === 'string' && Array.isArray(node.children);
}

/**
 * DOCX rendering of the assembled session protocol (`docx` is pure JS — no browser).
 * The DOCX is the post-editable deliverable (architects polish it), so TipTap
 * formatting is preserved (DOC-4): bold/italic/strike runs, bullet and
 * numbered lists, headings. Formulation HTML is sanitized first (same W5
 * allowlist), then mapped via htmlparser2's DOM.
 */

const NUMBERING_REF = 'agreement-ol';

const STATUS_LABELS: Record<ClauseStatus, string> = {
  [ClauseStatus.not_started]: 'не начат',
  [ClauseStatus.in_progress]: 'в работе',
  [ClauseStatus.parked]: 'отложен',
  [ClauseStatus.agreed]: 'согласовано',
  [ClauseStatus.disputed]: 'спор',
  [ClauseStatus.not_applicable]: 'неактуально',
};

/**
 * XML 1.0 has no way to write most control characters: one of them, pasted in
 * from another program, makes Word refuse the whole file. Vertical tab and form
 * feed are Word's own line and page breaks, so they become spaces.
 */
function xmlSafe(text: string): string {
  return text
    .replace(/[\v\f]/g, ' ')
    .replace(/[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu, '');
}

interface RunStyle {
  bold?: boolean;
  italics?: boolean;
  strike?: boolean;
  code?: boolean;
}

function textRuns(nodes: DomNode[], style: RunStyle): TextRun[] {
  const runs: TextRun[] = [];
  for (const node of nodes) {
    if (isText(node)) {
      // Clean again: parsing has decoded entities such as `&#1;`.
      const text = xmlSafe(node.data ?? '').replace(/\s+/g, ' ');
      if (text) {
        runs.push(
          new TextRun({
            text,
            bold: style.bold,
            italics: style.italics,
            strike: style.strike,
            font: style.code ? 'Courier New' : undefined,
          }),
        );
      }
      continue;
    }
    if (!isElement(node)) {
      continue;
    }
    if (node.name === 'br') {
      runs.push(new TextRun({ break: 1 }));
      continue;
    }
    const next: RunStyle = {
      bold: style.bold || node.name === 'strong' || node.name === 'b',
      italics: style.italics || node.name === 'em' || node.name === 'i',
      strike: style.strike || node.name === 's',
      code: style.code || node.name === 'code',
    };
    runs.push(...textRuns(node.children ?? [], next));
  }
  return runs;
}

/** How the paragraphs of the enclosing blocks are laid out. */
interface BlockContext {
  style: RunStyle;
  /** Indent in twips. */
  indent: number;
  /** Nesting depth of the enclosing list; -1 outside of lists. */
  level: number;
}

const INDENT_STEP = 567; // 1 cm in twips
const LIST_INDENT = 720;
const MAX_LIST_LEVEL = 8; // Word knows nine levels
const HEADINGS = new Set(['h1', 'h2', 'h3']);
const BLOCKS = new Set(['p', 'ul', 'ol', 'blockquote', 'pre', ...HEADINGS]);

/** Numbers every ordered list of a document, so that each one starts from 1. */
export interface ListCounter {
  next: number;
}

/** Map sanitized TipTap HTML to docx paragraphs (blocks: p, lists, h1-3, blockquote, pre). */
export function htmlToParagraphs(html: string, lists: ListCounter = { next: 0 }): Paragraph[] {
  const paragraphs: Paragraph[] = [];
  const dom = parseDocument(html) as unknown as { children: DomNode[] };

  function add(nodes: DomNode[], context: BlockContext, options: IParagraphOptions = {}): void {
    paragraphs.push(
      new Paragraph({
        ...(context.indent > 0 ? { indent: { left: context.indent } } : {}),
        ...options,
        children: textRuns(nodes, context.style),
      }),
    );
  }

  /** `marker` belongs to the first paragraph, as the bullet of a list item does. */
  function walkBlocks(nodes: DomNode[], context: BlockContext, marker?: IParagraphOptions): void {
    let inline: DomNode[] = [];
    function flush(): void {
      if (inline.some((node) => !isText(node) || (node.data ?? '').trim() !== '')) {
        add(inline, context, marker);
        marker = undefined;
      }
      inline = [];
    }

    for (const node of nodes) {
      if (!BLOCKS.has(node.name ?? '')) {
        inline.push(node);
        continue;
      }
      flush();
      const children = node.children ?? [];
      if (node.name === 'ul' || node.name === 'ol') {
        walkList(node, context);
      } else if (node.name === 'blockquote') {
        walkBlocks(
          children,
          {
            ...context,
            style: { ...context.style, italics: true },
            indent: context.indent + INDENT_STEP,
          },
          marker,
        );
      } else if (node.name === 'pre') {
        add(children, { ...context, style: { ...context.style, code: true } }, marker);
      } else if (HEADINGS.has(node.name ?? '')) {
        add(
          children,
          { ...context, style: { ...context.style, bold: true } },
          { heading: HeadingLevel.HEADING_4, ...marker },
        );
      } else {
        add(children, context, marker);
      }
      marker = undefined;
    }
    flush();
  }

  function walkList(list: DomNode, context: BlockContext): void {
    const level = Math.min(context.level + 1, MAX_LIST_LEVEL);
    const instance = list.name === 'ol' ? lists.next++ : 0;
    const marker: IParagraphOptions =
      list.name === 'ol'
        ? { numbering: { reference: NUMBERING_REF, level, instance } }
        : { bullet: { level } };
    for (const item of list.children ?? []) {
      if (item.name === 'li') {
        walkBlocks(
          item.children ?? [],
          { ...context, level, indent: context.indent + LIST_INDENT },
          // The indent of the marked paragraph comes from its list level.
          { ...marker, indent: undefined },
        );
      }
    }
  }

  walkBlocks(dom.children, { style: {}, indent: 0, level: -1 });
  return paragraphs;
}

function meta(text: string): Paragraph {
  return new Paragraph({
    children: [new TextRun({ text, size: 17, color: '666666' })],
    spacing: { after: 80 },
  });
}

function sharesTable(section: AgreementSection): Table {
  const rows = (section.shares?.allocations ?? []).map(
    (a) =>
      new TableRow({
        children: [
          new TableCell({ children: [new Paragraph(a.partnerName)] }),
          new TableCell({
            children: [
              new Paragraph({
                text: `${Math.round(a.percent * 100) / 100}%`,
                alignment: AlignmentType.RIGHT,
              }),
            ],
          }),
        ],
      }),
  );
  rows.push(
    new TableRow({
      children: [
        new TableCell({
          children: [new Paragraph({ children: [new TextRun({ text: 'Итого', bold: true })] })],
        }),
        new TableCell({
          children: [
            new Paragraph({
              children: [
                new TextRun({
                  text: `${Math.round((section.shares?.total ?? 0) * 100) / 100}%`,
                  bold: true,
                }),
              ],
              alignment: AlignmentType.RIGHT,
            }),
          ],
        }),
      ],
    }),
  );
  return new Table({ rows, width: { size: 50, type: WidthType.PERCENTAGE } });
}

function sectionChildren(section: AgreementSection, lists: ListCounter): (Paragraph | Table)[] {
  const children: (Paragraph | Table)[] = [
    new Paragraph({
      heading: HeadingLevel.HEADING_2,
      spacing: { before: 240, after: 40 },
      children: [new TextRun(`${section.number}. ${section.title}`)],
    }),
    meta(
      `${section.category}${section.isSensitive ? ' · тяжёлый вопрос' : ''} · ${STATUS_LABELS[section.status]}`,
    ),
  ];

  if (section.status === ClauseStatus.not_applicable) {
    children.push(
      new Paragraph({
        children: [
          new TextRun({
            text: `Неактуально${section.naReason ? `: ${section.naReason}` : ''}`,
            italics: true,
          }),
        ],
      }),
    );
    return children;
  }

  const safeText = section.text ? sanitizeClauseHtml(section.text) : '';
  if (safeText.trim()) {
    children.push(...htmlToParagraphs(safeText, lists));
  } else {
    children.push(
      new Paragraph({ children: [new TextRun({ text: '— не заполнено', color: '666666' })] }),
    );
  }

  if (section.rationale) {
    children.push(
      new Paragraph({
        children: [new TextRun({ text: `Мотивация: ${section.rationale}`, italics: true })],
      }),
    );
  }

  if (section.shares) {
    children.push(sharesTable(section));
  }

  if (section.meaning) {
    const flags = [
      section.meaning.voting ? 'голосование' : null,
      section.meaning.profit ? 'прибыль' : null,
      section.meaning.ownership ? 'владение' : null,
      section.meaning.losses ? 'убытки' : null,
    ].filter((f): f is string => f !== null);
    children.push(
      new Paragraph(`Смысл долей: ${flags.length > 0 ? flags.join(', ') : 'не указано'}`),
    );
  }

  if (section.signoffs.length > 0) {
    const signed = section.signoffs.filter((s) => s.agreed).map((s) => s.partnerName);
    const line =
      signed.length === section.signoffs.length
        ? 'Подтверждено всеми партнёрами'
        : signed.length > 0
          ? `Подтвердили: ${signed.join(', ')}`
          : 'Не подтверждено';
    children.push(meta(line));
  }

  return children;
}

export function buildAgreementDocx(source: AgreementDocument): Document {
  const doc = JSON.parse(JSON.stringify(source), (_key, value: unknown) =>
    typeof value === 'string' ? xmlSafe(value) : value,
  ) as AgreementDocument;
  const lists: ListCounter = { next: 0 };
  const participants =
    doc.participants.length > 0
      ? doc.participants.map((p) => (p.role ? `${p.fullName} (${p.role})` : p.fullName)).join(', ')
      : '—';
  const assembledDate = new Date(doc.assembledAt).toLocaleDateString('ru-RU');

  const children: (Paragraph | Table)[] = [
    new Paragraph({
      heading: HeadingLevel.TITLE,
      children: [new TextRun('Протокол партнёрской сессии')],
    }),
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      spacing: { after: 120 },
      children: [new TextRun(doc.partnershipName)],
    }),
    ...(doc.sessionTitle
      ? [new Paragraph({ children: [new TextRun({ text: doc.sessionTitle, italics: true })] })]
      : []),
    new Paragraph(`Участники: ${participants}`),
    new Paragraph(`Дата сборки: ${assembledDate}`),
    new Paragraph(
      `Готовность: согласовано ${doc.summary.agreed}/${doc.summary.applicable} · подтверждено всеми: ${doc.summary.fullyConfirmed}`,
    ),
    ...(doc.sessionStatus !== 'completed'
      ? [
          new Paragraph({
            children: [
              new TextRun({
                text: 'Черновик: сессия не завершена — формулировки ещё могут измениться.',
                italics: true,
                color: '8a6d00',
              }),
            ],
          }),
        ]
      : []),
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      spacing: { before: 240 },
      children: [new TextRun('Принципы партнёрских договорённостей')],
    }),
    ...doc.principles.flatMap((p, index) => [
      new Paragraph({
        children: [
          new TextRun({ text: `${index + 1}. ${p.title} `, bold: true }),
          new TextRun(p.body),
        ],
        spacing: { after: 80 },
      }),
    ]),
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      spacing: { before: 240 },
      children: [new TextRun('Договорённости')],
    }),
    ...doc.sections.flatMap((section) => sectionChildren(section, lists)),
  ];

  return new Document({
    numbering: {
      config: [
        {
          reference: NUMBERING_REF,
          levels: Array.from({ length: MAX_LIST_LEVEL + 1 }, (_, level) => ({
            level,
            format: 'decimal' as const,
            text: `%${level + 1}.`,
            alignment: AlignmentType.START,
            style: { paragraph: { indent: { left: LIST_INDENT * (level + 1), hanging: 360 } } },
          })),
        },
      ],
    },
    styles: {
      default: {
        document: { run: { font: 'Liberation Serif', size: 22 } }, // 11pt
      },
    },
    sections: [{ children }],
  });
}

export async function agreementDocxBuffer(doc: AgreementDocument): Promise<Buffer> {
  return Packer.toBuffer(buildAgreementDocx(doc));
}
