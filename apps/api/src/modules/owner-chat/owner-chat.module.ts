import { Module } from '@nestjs/common';
import { KnowledgeModule } from '../knowledge/knowledge.module';
import { ChatAgent } from './chat-agent';

/** The owner's chat with a model (plan section 10). The chat UI and its SSE route stay in the assistant module. */
@Module({ imports: [KnowledgeModule], providers: [ChatAgent], exports: [ChatAgent] })
export class OwnerChatModule {}
