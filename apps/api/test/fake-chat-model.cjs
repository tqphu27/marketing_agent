// Preloaded into `chat-trial` by its test: the chat answers with a fixed line, so no provider is ever called.
const { ModelGateway } = require('../dist/modules/knowledge/model-gateway');

ModelGateway.prototype.readyFor = () => true;
ModelGateway.prototype.converse = async () => ({
  text: 'Dạ, mình nghe bạn.', toolCalls: [], usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, costMicroUsd: 0 },
});
