# Provider-side conversation state and context features (Anthropic, OpenAI, Google Gemini), as of Dec 2026

Scope: what each provider offers for conversation state and context management, so we can decide what to hand to the provider and what to keep in our own Postgres for a multi-tenant chat assistant for Vietnamese F&B owners, where privacy matters and switching providers must stay easy.
Method note: Anthropic facts come from official docs (platform.claude.com) and from Anthropic's bundled `claude-api` skill reference (model table cached 2026-11-03). Its source URL is the official pricing page, which I did not re-fetch. OpenAI and Gemini facts come from official docs fetched 2026-12-16 (developers.openai.com and aistudio.google.com; ai.google.dev now 301-redirects to aistudio.google.com/docs). Third-party claims are labelled.

## Anthropic Claude: state and context features

### Takeaway
The Messages API is stateless, and Anthropic says your app must stay the source of truth even when you use server-side helpers. Prompt caching, compaction, context editing and the memory tool are all ZDR-eligible and keep no transcript server-side. Message threads (beta), the Files API, Batches and Managed Agents do store data and are NOT ZDR-eligible. Managed Agents sessions persist until you delete them.

### Cited Findings
**Messages API (stateless)**
- "The API is stateless - send the full conversation history each time (unless you use a message thread)." — [Anthropic claude-api skill, TS README / Working with messages](https://platform.claude.com/docs/en/build-with-claude/working-with-messages)
- Messages API is ZDR- and HIPAA-eligible. — [API and data retention](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention)
- Default commercial retention: "Conversation content (your prompts and Claude's outputs) is not retained by default". The exception is "Covered Models" (Fable 5/5.1/5.2, Mythos 5/5.1/5.2), which require 30-day retention. Flagged content may be kept up to 2 years regardless of arrangement. Retained data is "never used for model training without your express permission." — [API and data retention](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention)
- ZDR is enabled per organization through sales. ZDR orgs cannot call the API from a browser because CORS is rejected. — [API and data retention](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention)

**Prompt caching (GA)**
- Explicit `cache_control: {type: "ephemeral"}` gives a 5-minute TTL (default). `ttl: "1h"` gives 1 hour. Top-level automatic caching moves the breakpoint forward as the conversation grows. Max 4 breakpoints. Caching is a prefix match in the order tools → system → messages. — [Prompt caching docs](https://platform.claude.com/docs/en/build-with-claude/prompt-caching) (via Anthropic skill `shared/prompt-caching.md`)
- Pricing multipliers:
  - Writes cost 1.25× base input for the 5-minute TTL and 2× for 1 hour.
  - Reads cost about 0.1× base input in general, 0.05× on Opus 5.5 and Sonnet 5.5, and 0.025× on Fable 5.1/5.2.
  - Break-even is 2 requests with the 5-minute TTL and 3 with the 1-hour TTL.
  - A read refreshes the TTL at no extra cost.
  — [Prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching) (skill reference)
- Minimum cacheable prefix is 512 tokens on Opus 5.5, Sonnet 5.5 and Haiku 5.5 (the skill says to check the docs before relying on these values). It is 1024 on Opus 4.8 and Sonnet 4.6, and 4096 on Opus 4.6 and Haiku 4.5. Below the minimum, the request silently does not cache. — [Prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching) (skill reference)
- Data retention for caching: "Your prompts and Claude's outputs are not stored. KV cache representations and cryptographic hashes are held in memory for the cache TTL". ZDR: Yes. HIPAA: Yes. — [API and data retention](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention)
- A cache entry becomes readable only after the first response starts streaming. Parallel identical requests all pay full price. — skill `shared/prompt-caching.md`
- Mid-conversation `role: "system"` messages (Opus 5.5, Sonnet 5.5, Haiku 5.5 and others; GA, no beta) let you add operator instructions without invalidating the cached prefix. — [Mid-conversation system messages](https://platform.claude.com/docs/en/build-with-claude/mid-conversation-system-messages)

**Server-side compaction (BETA, header `compact-2026-01-12`)**
- The API summarizes earlier context once input approaches the trigger (default 150K tokens). The client must append the full `response.content`, including the `compaction` block, and send it back. — [Compaction](https://platform.claude.com/docs/en/build-with-claude/compaction)
- "Threshold compaction": ZDR Yes, HIPAA No. "Server-side compaction results are returned and round-tripped statelessly through the API response." — [API and data retention](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention)

**Context editing (BETA, header `context-management-2025-06-27`)**
- `clear_tool_uses_20250919` clears old tool results, optionally inputs too. `clear_thinking_20251015` clears thinking blocks. This is clearing, not summarizing. — [Context editing](https://platform.claude.com/docs/en/build-with-claude/context-editing)
- ZDR Yes, HIPAA No. "Context edits ... are applied in real time." — [API and data retention](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention)

**Memory tool (client-side)**
- Tool type `memory_20250818`. Claude issues file-like commands, and your backend stores the data. ZDR Yes, HIPAA Yes: "Client-side memory storage where you control data retention." — [Memory tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/memory-tool); [API and data retention](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention)

**Message threads (BETA, header `message-threads-2026-08-12`)**
- A `thread` field on `/v1/messages` makes the API keep the conversation briefly, so later turns send only new messages.
- Price is the same. The benefit is smaller requests and lower, steadier TTFT in long loops.
- Plan for the thread to expire 5 minutes after the last stored response (at most 1 hour). It is best-effort.
- There is "no API to list, read, or delete" a thread.
- Your application "stays the source of truth: keep every message yourself and build the replay path from the start."
— [Message threads](https://platform.claude.com/docs/en/build-with-claude/message-threads) (skill `shared/message-threads.md`)
- Threads can't be combined with compaction, most context editing, Batches or token counting. Changing `system` or `tools` requires a new thread. — same source
- NOT ZDR- or HIPAA-eligible. The thread is held in memory, encrypted, "never written to durable storage, and deleted no more than 1 hour after the thread's last use". Under ZDR, some thread requests return 400 `thread_unsupported_request`. — [API and data retention](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention)

**Managed Agents sessions (BETA, header `managed-agents-2026-04-01`)**
- These are persisted, versioned agent configs plus sessions, each with an Anthropic-hosted container. Billing is session runtime plus tokens. Memory stores are a separate beta (`agent-memory-2026-07-22`). — [Managed Agents overview](https://platform.claude.com/docs/en/managed-agents/overview); [Memory](https://platform.claude.com/docs/en/managed-agents/memory)
- Not ZDR- or HIPAA-eligible, except self-hosted Managed Agents under Legacy ZDR. "Sessions are stateful resources; transcripts persist until you delete them." — [API and data retention](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention)

**Files API (GA; the beta header `files-api-2025-04-14` is no longer needed)**
- Upload once and reference by `file_id`. Not ZDR- or HIPAA-eligible: "Files retained until explicitly deleted or they reach their configured expiration." — [Files](https://platform.claude.com/docs/en/build-with-claude/files); [API and data retention](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention)

**Other stateful items**
- Batches: 29-day retention, not ZDR.
- Code execution: up to 30 days, not ZDR.
- User profiles: kept until deleted, not ZDR.
- Structured outputs cache only the JSON schema, for up to 24 hours ("Yes (qualified)"), so don't put PII in schemas.
— [API and data retention](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention)

**Current prices (USD per 1M tokens; first-party API, skill table cached 2026-11-03)**
- Opus 5.5 (`claude-opus-5-5`): $4 input / $20 output, cache read $0.20, 1M context.
- Sonnet 5.5 (`claude-sonnet-5-5`): $2 / $10, cache read $0.10, 1M context.
- Haiku 5.5 (`claude-haiku-5-5`): $0.10 / $0.50 for prompts up to 100K tokens; $0.50 / $2.50 beyond that. 1M context.
- Fast mode on Opus 5.5 costs $8 / $40.
- Batch API is 50% off.
— [Pricing](https://platform.claude.com/docs/en/about-claude/pricing) (via Anthropic skill model table; not re-fetched)

### Inferences
- For privacy-sensitive multi-tenant use, the Anthropic features that keep no state (Messages, caching, client-side memory tool, compaction, context editing) fit a "canonical history in Postgres" design without adding provider-side copies.
- Compaction and context editing are beta. Compaction blocks are opaque and Anthropic-specific, so if we use them, keep our own uncompacted history too.
- Threads are a pure latency optimization. They must sit on top of our own copy and are unusable under ZDR.
- Managed Agents is a lock-in and retention risk for chat with restaurant owners. Transcripts live at Anthropic until we delete them.

### Gaps
- I did not re-fetch the live pricing page. The prices come from the skill's cached table (2026-11-03).
- I did not verify the 512-token cache minimum for the 5.5 models. The skill itself says to check the docs.
- Default compaction trigger, and whether compaction can be combined with caching efficiently: not separately verified beyond the skill.

## OpenAI: state and context features

### Takeaway
The Responses API stores responses for 30 days by default (`store: true`). `previous_response_id` chains turns server-side, but every prior token is still billed. The Conversations API keeps items with no 30-day TTL. The Assistants API shut down on 2026-08-26. Prompt caching is automatic. On GPT-5.6+ it has 30-minute and 12-hour TTLs with write surcharges, and it is ZDR-compatible. Server-side and standalone compaction return encrypted items.

### Cited Findings
- There are three ways to keep state:
  - Manual history in `input`. For reasoning models, preserve every `output` item.
  - The Conversations API, which keeps a durable conversation object with its own ID.
  - `previous_response_id` chaining.
  — [Conversation state guide](https://developers.openai.com/api/docs/guides/conversation-state)
- "Response objects are saved for 30 days by default". `store: false` turns saving off. Conversation objects and their items "are not subject to the 30-day TTL". — [Conversation state](https://developers.openai.com/api/docs/guides/conversation-state)
- Billing: with `previous_response_id`, "all previous input tokens for responses in the chain are billed as input tokens". It does not reduce cost. — [Conversation state](https://developers.openai.com/api/docs/guides/conversation-state)
- Top-level `instructions` apply only to the request that sends them. A `developer` message in the first input stays in the chain. — [Conversation state](https://developers.openai.com/api/docs/guides/conversation-state)
- Compaction:
  - Server-side: `context_management` with `compact_threshold` on `/responses`.
  - Explicit: the standalone `/responses/compact` endpoint.
  — [Conversation state](https://developers.openai.com/api/docs/guides/conversation-state); [Compaction guide](https://developers.openai.com/api/docs/guides/compaction)
- The compaction output is an encrypted item. `/responses/compact` is described as "fully stateless and ZDR-friendly", and server-side compaction is ZDR-friendly with `store=false`. — search summary of [Compaction guide](https://developers.openai.com/api/docs/guides/compaction) and [Oracle OCI tutorial](https://docs.oracle.com/iaas/Content/generative-ai/responses-api-compaction-tutorial.htm). I did not fetch the guide directly, so verify. The OCI page is third-party.
- Assistants API: officially sunset on August 26, 2026 and no longer available. The migration guide moves assistants to Responses plus prompts. Reusable prompt objects are also being deprecated. — [Assistants migration guide](https://developers.openai.com/api/docs/assistants/migration); [community thread](https://community.openai.com/t/assistants-api-beta-deprecation-august-26-2026-sunset/1354666). Azure OpenAI Assistants retire on the same date, pointing to Foundry Agents. — [Microsoft Q&A](https://learn.microsoft.com/en-us/answers/a/12618532)
- Prompt caching, GPT-5.6 and later:
  - On by default.
  - Minimum is 1,024 visible input tokens.
  - Reads cost 0.1× input, or 0.05× on GPT-6.x Astra/Sol/Terra.
  - Writes cost 1.25× for the 30-minute TTL (default) and 2.5× for the 12-hour TTL (Responses only).
  - Implicit or explicit-only breakpoint modes.
  — [Prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching)
- Prompt caching, earlier models: no write charge. `in_memory` lasts about 5–10 minutes (up to 1 hour). `24h` extended retention is the default for non-ZDR orgs. — [Prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching)
- "All prompt caching features are compatible with Zero Data Retention." The cache stores encrypted KV tensors, not prompt text, for at most 24 hours, and is not shared across organizations. `prompt_cache_key` can give separate cache accounting per customer and "helps prevent cache-hit probing across users". — [Prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching)
- File search (built-in RAG over vector stores) costs $2.50 per 1k tool calls (Responses only). Vector storage costs $0.10/GB/day, with 1 GB free. — [Pricing](https://developers.openai.com/api/docs/pricing)
- Prices (standard tier, per 1M tokens: input / cached input / output):

  | Model | Input | Cached input | Output |
  |---|---|---|---|
  | gpt-6.3-astra | $8 | $0.40 | $40 |
  | gpt-6.2-sol | $2 | $0.10 | $10 |
  | gpt-6.1-terra | $1 | $0.05 | $5 |
  | gpt-6-luna | $0.10 | $0.01 | $0.50 |
  | gpt-5.5 (<272K) | $5 | $0.50 | $30 |
  | gpt-5.4-mini | $0.75 | $0.075 | $4.50 |

  Long-context rates apply above 272K input tokens. — [Pricing](https://developers.openai.com/api/docs/pricing)

### Inferences
- OpenAI's defaults are the most "stateful by default" of the three: `store` defaults to true (30 days), and Conversations have no TTL. For tenant privacy, set `store: false` explicitly and use manual history from our DB.
- `previous_response_id` saves bandwidth only, not money. It ties history to OpenAI IDs, so it is a portability trap unless we mirror every item.
- The Assistants shutdown is a concrete example of provider-held state (threads, assistants) being forcibly migrated. That is a strong argument for a canonical DB.

### Gaps
- ChatGPT-style "memory" through the API: I found no official page offering ChatGPT consumer memory to API developers. Unverified, so treat it as not available.
- I did not verify the exact default abuse-monitoring log retention for `store: false` traffic. It is commonly cited as 30 days, but I did not find it on an official page this session.
- I did not fetch the compaction guide page directly. Its pricing and exact schema are unverified.
- Truncation options (`truncation: "auto"`) were not verified this session.

## Google Gemini: state and context features

### Takeaway
`generateContent` is now "legacy but fully supported". The new Interactions API (GA June 2026) stores interactions server-side by default: 55 days on the paid tier (configurable to 7/14/28/55) and 1 day on the free tier. Implicit caching is automatic and free of storage fees, with best-effort retention up to 24 hours; Gemini 4 adds up to 12 hours of durable SSD cache. Explicit caches are not supported on Gemini 4. On the free tier, data is used to improve products; on paid it is not.

### Cited Findings
- Interactions API:
  - `previous_interaction_id` continues a conversation without resending history.
  - Only the history carries over: tools, system_instruction and generation_config must be re-sent each turn.
  - `store=true` by default. `store=false` disables `previous_interaction_id` and background execution.
  - Retention is 55 days on paid (shorter options: 7, 14, 28 or 55 days) and 1 day on free.
  - It is the recommended interface. `generateContent` is legacy but still supported. GA as of June 2026.
  — [Interactions API](https://aistudio.google.com/docs/interactions)
- Implicit caching:
  - Enabled by default on Gemini 2.5+, with no storage fee.
  - Minimum is 4,096 tokens on Gemini 3/4 and 2,048 on 2.5.
  - Discount is 95% on Gemini 4, and 90% on 3.8 Flash, 3.6 Flash and 3.1 Pro Preview (standard tier).
  - Best-effort retention is up to 24 hours in RAM. Gemini 4 can also keep up to 12 hours in encrypted SSD, isolated to the project and "never used to train models on Paid Services".
  - ZDR-exception projects stay RAM-only.
  — [Caching](https://aistudio.google.com/docs/caching)
- Explicit caching (custom TTL cache objects) is available on Gemini 3 and 2.5 through `generateContent`. Gemini 4 and the Interactions API do not support it. — [Caching](https://aistudio.google.com/docs/caching)
- Announced change effective 2027-01-12: Gemini 4 cache writes will cost 1.25× input, reads stay at 0.05×, there is a default minimum 5-minute TTL, and you can opt out with `cache_control: {"mode": "off"}`. — [Caching](https://aistudio.google.com/docs/caching)
- On the Interactions API, `store=False` still allows implicit caching, including durable SSD on Gemini 4. — [Caching](https://aistudio.google.com/docs/caching)
- Prices (paid standard tier, per 1M tokens):
  - Gemini 3.1 Pro Preview: $2 input / $12 output (≤200K), context caching $0.20, storage $4.50 per 1M tokens per hour.
  - Gemini 3.8 Flash: $0.75 / $3.75 through 2026, rising to $1.50 / $7.50 from 2027-01-01. Caching $0.075, storage $0.50/hour (doubling in 2027).
  - Gemini 3.5 Flash-Lite: $0.30 / $2.50, caching $0.03, storage $1.00/hour.
  - Gemini 4 Carbon, "most capable reasoning model": $4 / $20.
  - Free tier data "used to improve products": Yes. Paid: No.
  — [Pricing](https://aistudio.google.com/docs/pricing)
- File Search tool (managed RAG): free on the free tier. On paid, it is charged at embedding rates (Gemini Embedding $0.15/1M tokens), and retrieved tokens are billed as normal input. — [Pricing](https://aistudio.google.com/docs/pricing)
- Grounding with Google Search on Gemini 3+: 5,000 free requests/month, then $14 per 1,000. — [Pricing](https://aistudio.google.com/docs/pricing)
- Live API:
  - Audio-only sessions last 15 minutes without compression; audio+video lasts 2 minutes.
  - The WebSocket connection lasts about 10 minutes.
  - Session-resumption tokens are valid for 2 hours after the session ends.
  - The `contextWindowCompression` sliding window can extend sessions indefinitely.
  - Client inactivity timeout is 120 seconds.
  — [Live API session management](https://aistudio.google.com/docs/live-session)
- SDK "chat sessions" (`client.chats.create`) are a client-side wrapper that resends history. This is from my prior knowledge and was not re-verified this session.

### Inferences
- Gemini's Interactions API defaults to 55-day server storage. That is the longest default retention of the three, so for a privacy-sensitive product set `store=false` and keep history in our DB.
- Gemini's free tier uses data for product improvement, so production tenant data must use the paid tier.
- The Live API (voice) state is ephemeral (2-hour resumption). That is acceptable if we persist transcripts ourselves.

### Gaps
- I could not find prices for all Gemini 4 variants (neon, hydrogen, argon) on the pricing page. Only Carbon at $4/$20 was reported.
- Explicit cache default TTL and minimum tokens: I did not fetch the explicit caching subpage (the commonly known default TTL of 1 hour is unverified this session).
- Paid-tier abuse-monitoring retention for stateless `generateContent` was not verified this session.

## Portability, gateways, and latency

### Takeaway
Every provider's server-side state is provider-specific and lock-in prone: Anthropic threads, compaction blocks and Managed Agents sessions; OpenAI response/conversation IDs and encrypted compaction items; Gemini interaction IDs. Anthropic's own docs tell you to keep the canonical copy yourself. Caching is the one optimization that is effectively portable, because it is driven by a stable prompt prefix. Gateways pass caching through, but handle it differently per provider.

### Cited Findings
- Anthropic message threads: "Your application stays the source of truth: keep every message yourself and build the replay path from the start, because no response says whether the API stored that turn." — [Message threads](https://platform.claude.com/docs/en/build-with-claude/message-threads)
- Anthropic thinking blocks on 5.5-generation models are tied to the model and conversation. Other models drop them silently, so history replayed across models loses reasoning but stays valid. — Anthropic skill model-migration notes ([Models overview](https://platform.claude.com/docs/en/about-claude/models/overview))
- OpenAI: when chaining is not used, reasoning models need every `output` item preserved and resent. Compaction items are encrypted, so they are opaque to other providers. — [Conversation state](https://developers.openai.com/api/docs/guides/conversation-state); [Compaction](https://developers.openai.com/api/docs/guides/compaction)
- The Assistants API shutdown (2026-08-26) forced migration of provider-held threads. Community posts report broken stored IDs; that is third-party and unverified. — [Assistants migration](https://developers.openai.com/api/docs/assistants/migration); [DEV post](https://dev.to/fernforge/migrating-off-the-openai-assistants-api-before-it-shuts-off-aug-26-2026-mfn)
- OpenRouter caching:
  - Uses sticky routing so the same provider serves later requests.
  - Stickiness expires after 60 minutes idle.
  - The `session_id` (or else `prompt_cache_key`) is the sticky key.
  - It is disabled when you set `provider.order`.
  - OpenRouter's own pages conflict on whether top-level `cache_control` works through Bedrock/Vertex.
  — [OpenRouter prompt caching](https://openrouter.ai/docs/guides/features/prompt-caching); [OpenRouter sticky routing blog](https://openrouter.ai/blog/tutorials/prompt-caching-sticky-routing/)
- OpenRouter also passes through OpenAI-style Responses `context_management` compaction, "behavior isn't guaranteed" on other providers. — [OpenRouter Responses compaction](https://openrouter.ai/docs/api_reference/responses/compaction)
- A third-party article (TrueFoundry) says each provider prices caching differently through OpenRouter, and that the Responses API shape doesn't expose per-block Anthropic `cache_control`. — [TrueFoundry](https://www.truefoundry.com/blog/openrouter-prompt-caching-when-it-saves-money-and-when-it-quietly-costs-more) (secondary)
- Latency:
  - Anthropic threads lower TTFT by avoiding re-uploading and re-tokenizing long histories. — [Message threads](https://platform.claude.com/docs/en/build-with-claude/message-threads)
  - Anthropic fast mode gives up to 2.5× output tokens per second at 2× price on Opus 5.5. — [Fast mode](https://platform.claude.com/docs/en/build-with-claude/fast-mode)
  - With Anthropic caching, the cache is readable only once the first response starts streaming. — skill `shared/prompt-caching.md`
- OpenAI `prompt_cache_key` per customer gives per-tenant cache isolation and accounting. — [Prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching)

### Inferences
- Recommended split for this product:
  - **Keep in Postgres (canonical):** the full message history per tenant/brand/thread, raw tool results, our own summaries and "memory" facts, uploaded documents and their chunks/embeddings, and per-turn usage and cost.
  - **Delegate to the provider (optimization only):** prompt caching (stable system prompt + tools + brand profile prefix, then conversation tail), and optionally stateless compaction or context editing as a cost optimization, always regenerable from our DB.
  - **Avoid:** Managed Agents sessions, Anthropic Files API, OpenAI Conversations/`store:true`, OpenAI vector stores and file_search, Gemini Interactions `store=true`, and Gemini File Search, for tenant data. They are not ZDR, hold data long-term, and lock in IDs.
- Do our own summarization (a "rolling summary" row in DB) rather than relying on provider compaction blocks. Those blocks are opaque (OpenAI encrypted) and provider-specific, so they don't survive a provider switch.
- Use the per-tenant cache key where supported (OpenAI `prompt_cache_key`). On Anthropic, the cache is org-scoped and prefix-based. Keep tenant-specific content after the shared prefix to maximize hits without leaking anything across tenants. Caches are never shared across orgs at any provider.
- TTFT: caching a long stable prefix is the main portable latency lever. Server-side threads only help on very long histories, which a restaurant-owner chat rarely reaches if we summarize.

### Gaps
- LiteLLM and Vercel AI Gateway: I did not fetch their docs this session (I hit the tool-call budget). LiteLLM is commonly known to pass `cache_control` through for Anthropic and to offer its own response caching, and Vercel AI Gateway to forward provider options. Both are unverified here.
- I found no reputable 2026 benchmark comparing TTFT across the three providers with and without caching.
- "How other teams keep canonical history" relies mainly on provider guidance (Anthropic threads doc). I did not find an independent 2026 engineering write-up.
