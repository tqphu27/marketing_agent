import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { FilesModule } from '../files/files.module';
import { KnowledgeModule } from '../knowledge/knowledge.module';
import { ChatAdminController, ChatAdminService } from './chat-admin';
import { ChatAgent } from './chat-agent';
import { ChatBudget } from './chat-budget';
import { ChatFiles } from './chat-files';
import { ChatMemory } from './chat-memory';
import { ChatTurns } from './chat-turns';
import { ProfileQuestions } from './profile-questions';
import { SettingsModule } from '../settings/settings.module';

/** The owner's chat with a model (plan section 10). The chat UI and its SSE route stay in the assistant module. */
@Module({ imports: [KnowledgeModule, AuditModule, SettingsModule, FilesModule], controllers: [ChatAdminController], providers: [ChatAgent, ChatAdminService, ChatBudget, ChatFiles, ChatMemory, ChatTurns, ProfileQuestions], exports: [ChatAgent, ChatTurns, ProfileQuestions] })
export class OwnerChatModule {}
