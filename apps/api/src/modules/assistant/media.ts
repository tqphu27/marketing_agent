import { Injectable } from '@nestjs/common';
import { mediaViewSchema, type MediaView } from '@campaign/shared';
import { Database } from '../../core/database';
import { FilesService } from '../files/files.service';

type MediaRow = { kind: string; fileId: string; posterFileId: string | null; durationSec: number | null; width: number; height: number };

/** Turns stored assets and library items into signed links the page can show. */
@Injectable()
export class MediaService {
  constructor(private readonly database: Database, private readonly files: FilesService) {}

  view(row: MediaRow): MediaView {
    return mediaViewSchema.parse({
      kind: row.kind, url: this.files.mediaUrl(row.fileId), posterUrl: row.posterFileId ? this.files.mediaUrl(row.posterFileId) : null,
      durationSec: row.durationSec, width: row.width, height: row.height,
    });
  }

  /** The poster (or the photo itself) of the first asset: what a list shows as the thumbnail. */
  thumb(media: MediaView[]) {
    const first = media[0];
    return first ? first.posterUrl ?? (first.kind === 'video' ? null : first.url) : null;
  }

  /** One query for the assets of many contents, in their order. */
  async forContents(ids: (string | null | undefined)[]) {
    const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
    const map = new Map<string, MediaView[]>();
    if (!unique.length) return map;
    const rows = await this.database.contentAsset.findMany({ where: { contentId: { in: unique } }, orderBy: [{ contentId: 'asc' }, { position: 'asc' }] });
    for (const row of rows) map.set(row.contentId, [...(map.get(row.contentId) ?? []), this.view(row)]);
    return map;
  }
}
