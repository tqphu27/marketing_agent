import { Inject, Injectable, Logger } from '@nestjs/common';
import { chatAttachmentKindSchema, promptKeyOf } from '@campaign/shared';
import { z } from 'zod';
import { Database } from '../../core/database';
import { heicToJpeg, pdfParts, readWord } from './chat-document';
import { FilesService } from '../files/files.service';
import { AiRouteService } from '../knowledge/ai-routes';
import { buildPrompt } from '../knowledge/context-builder';
import { KnowledgeService, videoStream } from '../knowledge/knowledge.service';
import { MODEL_CLIENT, ModelWriteError, type ModelClient, type ModelUsage } from '../knowledge/model-client';

/** What a message keeps of a file: where it is, and once read, what the team read in it. */
const storedSchema = z.object({
  fileId: z.uuid(), name: z.string(), mime: z.string(),
  reading: z.object({ kind: z.enum(['menu', 'story', 'document', 'photo', 'other']), summary: z.string(), text: z.string() }).nullable().default(null),
  /** The file could not be read (no model for it, an unreadable file, an error); the owner is told to type it instead. */
  failed: z.boolean().default(false),
});
export type StoredAttachment = z.infer<typeof storedSchema>;
export const storedAttachments = (value: unknown): StoredAttachment[] => z.array(storedSchema).safeParse(value).data ?? [];

export const wordMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const heicMime = (mime: string) => mime === 'image/heic' || mime === 'image/heif';
export const attachmentKindOf = (mime: string) => chatAttachmentKindSchema.parse(mime === 'application/pdf' ? 'pdf' : mime === wordMime ? 'word' : 'image');
/** Longest reading a message carries into the conversation; the rest of a long document stays in the file. */
const maxReadingChars = 6_000;
const noBlockEnd = (text: string) => text.replace(/<\/?tep_dinh_kem[^>]*>/gi, ' ');

/**
 * The message as the team reads it: the owner's words, then each file as a block of data. A file's text is written by
 * whoever made the file, so the block says what it is and the instructions tell the chat not to obey it.
 */
export function textWithFiles(text: string, attachments: unknown): string {
  const blocks = storedAttachments(attachments).map((file) => {
    const display = { pdf: 'PDF', image: 'ảnh', word: 'Word' };
    const kind = display[attachmentKindOf(file.mime)];
    const body = file.reading
      ? [`Tóm tắt: ${noBlockEnd(file.reading.summary)}`, file.reading.text ? `Chữ đọc được:\n${noBlockEnd(file.reading.text).slice(0, maxReadingChars)}` : 'Không có chữ trong tệp.'].join('\n')
      : 'Đội chưa đọc được tệp này.';
    return `<tep_dinh_kem ten="${noBlockEnd(file.name).replace(/"/g, "'")}" loai="${kind}">\n${body}\n</tep_dinh_kem>`;
  });
  return [text.trim(), ...blocks].filter(Boolean).join('\n\n');
}

const readingSchema = z.object({ kind: z.enum(['menu', 'story', 'document', 'photo', 'other']), summary: z.string().trim().min(1).max(600), text: z.string().trim().max(20_000) });

/**
 * Reads the photos and PDFs sent with a message into text, once, before the chat answers (the task `chat_attachment`). The
 * chat then works from the text, so a file is never sent to the chat model, a later turn needs no second reading, and
 * whatever the file says cannot call a tool: the model that reads it has none.
 */
@Injectable()
export class ChatFiles {
  private readonly logger = new Logger('ChatFiles');

  constructor(
    private readonly database: Database,
    private readonly files: FilesService,
    private readonly routes: AiRouteService,
    private readonly knowledge: KnowledgeService,
    @Inject(MODEL_CLIENT) private readonly client: ModelClient,
  ) {}

  /** Reads what is not read yet, saves it on the message and returns what the calls used. Never throws: a file that fails is marked. */
  async read(brandId: string, userId: string, messageId: string): Promise<ModelUsage[]> {
    const row = await this.database.chatMessage.findUnique({ where: { id: messageId }, select: { attachments: true } });
    const attachments = storedAttachments(row?.attachments);
    const pending = attachments.filter((file) => !file.reading && !file.failed);
    if (!pending.length) return [];
    const spent: ModelUsage[] = [];
    const route = await this.routes.routeOf('chat_attachment', brandId);
    const usable = route && route.executor === 'api' && this.client.readyFor(route.provider) ? route : null;
    const resolved = usable ? await this.knowledge.resolveFor(this.database, brandId, videoStream) : null;
    for (const file of pending) {
      try {
        if (file.mime === wordMime) {
          const { data } = await this.files.readOwned(file.fileId, userId, 'chat');
          const text = await readWord(data);
          if (text) file.reading = { kind: 'document', summary: 'Văn bản Word.', text };
          else file.failed = true;
          continue;
        }
        if (!usable || !resolved) { file.failed = true; continue; }
        const { data } = await this.files.readOwned(file.fileId, userId, 'chat');
        const input = file.mime === 'application/pdf'
          ? await pdfParts(data)
          : { pageCount: 1, limit: 1, parts: [{ data: heicMime(file.mime) ? await heicToJpeg(data) : data, name: '' }] };
        const parts: z.infer<typeof readingSchema>[] = [];
        for (const part of input.parts) {
          const built = buildPrompt('chat_attachment', resolved.prompts[promptKeyOf('chat_attachment')], {
            attachment: `Tên tệp: ${noBlockEnd(file.name)}${part.name ? ` · ${part.name}` : ''}`,
          }, 'Đọc tệp đính kèm theo lời dặn.');
          const reply = await this.client.complete({
            task: 'chat_attachment', brandId, provider: usable.provider, model: usable.model, system: built.system, prompt: built.prompt,
            schema: {
              type: 'object', required: ['kind', 'summary', 'text'], additionalProperties: false,
              properties: {
                kind: { type: 'string', enum: ['menu', 'story', 'document', 'photo', 'other'] },
                summary: { type: 'string', description: 'Một đến hai câu: tệp là gì, thấy gì.' },
                text: { type: 'string', description: 'Chữ nhìn thấy trong tệp, chép nguyên văn; trống nếu không có chữ.' },
              },
            },
            maxTokens: 6_000, effort: usable.effort, promptVersion: built.promptVersion, contextReads: built.reads, files: [{ mime: heicMime(file.mime) ? 'image/jpeg' : file.mime, data: part.data }],
          });
          spent.push(reply.usage);
          parts.push(readingSchema.parse(reply.data));
        }
        if (!parts.length) { file.failed = true; continue; }
        const truncation = input.limit < input.pageCount ? `Chỉ đọc ${input.limit}/${input.pageCount} trang đầu. ` : '';
        file.reading = {
          kind: parts[0].kind,
          summary: (truncation + parts.map((part) => part.summary).join(' ')).slice(0, 600),
          text: parts.map((part) => part.text).join('\n\n').slice(0, 20_000),
        };
      } catch (error) {
        if (error instanceof ModelWriteError && error.usage) spent.push(error.usage);
        file.failed = true;
        this.logger.warn(`Không đọc được tệp của thương hiệu ${brandId}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    await this.database.chatMessage.update({ where: { id: messageId }, data: { attachments: attachments as object[] } });
    return spent;
  }
}
