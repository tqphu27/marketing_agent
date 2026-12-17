import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { KnowledgeModule } from '../knowledge/knowledge.module';
import { ChatAdminController, ChatAdminService } from './chat-admin';
import { ChatAgent } from './chat-agent';

/** The owner's chat with a model (plan section 10). The chat UI and its SSE route stay in the assistant module. */
@Module({ imports: [KnowledgeModule, AuditModule], controllers: [ChatAdminController], providers: [ChatAgent, ChatAdminService], exports: [ChatAgent] })
export class OwnerChatModule {}
