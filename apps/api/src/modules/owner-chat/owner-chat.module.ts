import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { FilesModule } from '../files/files.module';
import { KnowledgeModule } from '../knowledge/knowledge.module';
import { BrandLinks, BrandLinksController } from './brand-links';
import { ChatAdminController, ChatAdminService } from './chat-admin';
import { ChatAgent } from './chat-agent';
import { ChatArchive } from './chat-archive';
import { CHAT_ARCHIVE_STORAGE, R2ChatArchiveStorage } from './chat-archive-storage';
import { ChatBudget } from './chat-budget';
import { ChatFacts } from './chat-facts';
import { ChatFiles } from './chat-files';
import { ChatMemory } from './chat-memory';
import { ChatTurns } from './chat-turns';
import { ProfileQuestions } from './profile-questions';
import { SettingsModule } from '../settings/settings.module';

/** The owner's chat with a model (plan section 10). The chat UI and its SSE route stay in the assistant module. */
@Module({ imports: [KnowledgeModule, AuditModule, SettingsModule, FilesModule], controllers: [ChatAdminController, BrandLinksController], providers: [{ provide: CHAT_ARCHIVE_STORAGE, useClass: R2ChatArchiveStorage }, ChatArchive, BrandLinks, ChatAgent, ChatAdminService, ChatBudget, ChatFacts, ChatFiles, ChatMemory, ChatTurns, ProfileQuestions], exports: [ChatArchive, ChatAgent, ChatTurns, ProfileQuestions] })
export class OwnerChatModule {}
