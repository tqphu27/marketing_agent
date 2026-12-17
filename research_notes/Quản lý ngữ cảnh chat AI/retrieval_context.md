# Retrieval (vector/RAG) vs structured context engineering for a Vietnamese F&B chat assistant (2025–2026)

Context of the product: multi-tenant SaaS, each tenant a small Vietnamese restaurant (tens of menu items, a few branches, short "true stories", lessons, plans, content jobs) plus a shared versioned knowledge base of ~50–500 items (rules, script templates, principles, rubrics) at system/industry/sub-industry/brand level. Postgres (pgvector possible) + NestJS.

## Q1. RAG building blocks: pgvector, embedding models for Vietnamese, benchmarks, costs

### Takeaway
pgvector is good enough for this scale and, since 0.8.0, handles tenant-filtered ANN queries via iterative index scans; at per-tenant sizes of hundreds to a few thousand rows an exact (non-indexed) scan filtered by a B-tree on `brand_id` is simpler and fully accurate. For Vietnamese, the only systematic benchmark (VN-MTEB, EACL 2026 Findings) covers open models only: multilingual-e5-large-instruct, gte-Qwen2, bge-m3 lead; Vietnamese-specific models (Vietnamese-Embedding, halong) are close but not better. Embedding cost is negligible at this corpus size (cents per tenant).

### Cited Findings
- pgvector 0.8.0 added iterative index scans; before it, filters were applied after the HNSW scan, so with default `hnsw.ef_search = 40` and a filter matching 10% of rows you got roughly 4 usable results — [AWS Database Blog](https://aws.amazon.com/blogs/database/supercharging-vector-search-performance-and-relevance-with-pgvector-0-8-0-on-amazon-aurora-postgresql); [PostgreSQL news: pgvector 0.8.0](https://www.postgresql.org/about/news/pgvector-0.8.0-released-2952/)
- `hnsw.iterative_scan` (`strict_order` / `relaxed_order`) keeps scanning until enough rows pass the filter, bounded by `hnsw.max_scan_tuples` (default 20,000) and `hnsw.scan_mem_multiplier` — [pgEdge pgvector docs, iterative index scans](https://docs.pgedge.com/pgvector/v0-8-5/iterative-index-scans/)
- Guidance: add a normal index on filter columns (e.g., tenant id); for very selective filters (low match percentage) exact search beats approximate indexes — [pgEdge pgvector docs](https://docs.pgedge.com/pgvector/v0-8-0/iterative-index-scans/); [Nile blog on pgvector 0.8.0](https://www.thenile.dev/blog/2024-11-05-pgvector-080)
- VN-MTEB: 41 datasets, 6 tasks (retrieval, reranking, classification, clustering, pair classification, STS), built by LLM-assisted translation of MTEB with filtering; arXiv July 2025, published Findings of EACL 2026 — [arXiv 2507.21500](https://arxiv.org/abs/2507.21500); [ACL Anthology](https://aclanthology.org/2026.findings-eacl.86)
- VN-MTEB Table 3 (average / retrieval): m-e5-large-instruct 67.99 / 40.88; e5-Mistral-7B-instruct 67.67 / 41.73; gte-Qwen2-7B-instruct 65.84 / 46.05 (best retrieval); gte-multilingual-base 65.22 / 38.38; bge-m3 64.90 / 39.84; m-e5-large 63.87 / 37.65; gte-Qwen2-1.5B-instruct 63.47 / 42.01; Vietnamese-Embedding 63.34 / 34.18; m-e5-base 62.42 / 34.50; halong-embedding 61.60 / 34.45; m-e5-small 60.66 / 34.12; vietnamese-bi-encoder 54.89 / 25.37; sup-SimCSE-VN-phobert-base 50.59 / 12.03 — [VN-MTEB HTML](https://arxiv.org/html/2507.21500v1)
- VN-MTEB finding: larger models with Rotary Positional Embedding outperform Absolute Positional Embedding models — [VN-MTEB HTML](https://arxiv.org/html/2507.21500v1)
- VN-MTEB does not evaluate commercial APIs (OpenAI, Cohere, Voyage, Gemini) — [VN-MTEB HTML](https://arxiv.org/html/2507.21500v1)
- Gemini Embedding ranked #1 on MTEB(Multilingual) as of 10 Mar 2025, mean 68.32 — [Gemini Embedding paper, arXiv 2503.07891](https://arxiv.org/pdf/2503.07891)
- Qwen3-Embedding-8B reported 70.58 on MTEB Multilingual (June 2025); by Dec 2025 Qwen3-Embedding-4B and Seed-1.6-embedding were listed above Gemini Embedding on some slices — [Qwen3 Embedding paper](https://arxiv.org/html/2506.05176v3); [Qwen3-VL-Embedding paper](https://arxiv.org/pdf/2601.04720)
- Prices (third-party trackers, 2026, not verified against vendor pages): OpenAI text-embedding-3-small $0.02/1M tokens, -3-large $0.13/1M, batch half price; Voyage voyage-3.5 $0.06/1M, voyage-3.5-lite $0.02/1M; gemini-embedding-001 ~$0.15/1M (one tracker says no longer listed); Cohere Embed v4 $0.10–0.12/1M (sources conflict) — [OpenAI model page](https://developers.openai.com/api/docs/models/text-embedding-3-small); [activepieces, OpenAI embeddings pricing 2026](https://www.activepieces.com/blog/openai-embeddings-api-pricing-in-2026-dated-and-checked.md); [Voyage pricing docs](https://docs.voyageai.com/docs/pricing); [awesomeagents, embedding pricing June 2026](https://awesomeagents.ai/pricing/embedding-models-pricing/)

### Inferences
- Corpus sizing: 500 KB items × ~300 tokens ≈ 150k tokens; a tenant's data (menu, branches, stories, lessons) is likely 5–30k tokens. Embedding all of it once with text-embedding-3-small costs well under $0.01 per tenant; cost is not the deciding factor, operational complexity (re-embedding on edits, versioning, model migration) is.
- At ≤ a few thousand rows per tenant, skip HNSW: `WHERE brand_id = $1 ORDER BY embedding <=> $2 LIMIT k` with a B-tree on `brand_id` is an exact scan over tiny sets. HNSW only matters for the shared KB if it grows to tens of thousands of chunks or for cross-tenant chat-history search.
- If embeddings are adopted, the open route bge-m3 or multilingual-e5-large-instruct (self-hosted) is the only option with Vietnamese evidence; commercial APIs are probably fine (strong on MMTEB) but would need a small in-house Vietnamese eval set (F&B terms, slang, no-diacritic queries).

### Gaps
- No published Vietnamese-specific scores for OpenAI text-embedding-3, Cohere embed v4, Voyage multilingual, or Gemini embedding found.
- Official vendor price pages were not fetched directly; prices above come from trackers dated 2026 and partly conflict.
- No benchmark found for pgvector latency at tiny per-tenant scale (it is generally understood to be trivial, but not cited).

## Q2. Hybrid search for Vietnamese in Postgres, RRF, rerankers

### Takeaway
Postgres has no Vietnamese parser/dictionary; the community pattern is a `simple`-based text search config with `unaccent` (plus optional Vietnamese stopword list), which tokenizes by syllable and handles no-diacritic queries. pg_trgm adds typo tolerance. BM25 extensions (ParadeDB pg_search, pg_textsearch, VectorChord-BM25) exist but none confirmed Vietnamese tokenization, and pg_search is being removed from Neon. Rerankers with Vietnamese evidence are open-source (bge-reranker-v2-m3 and its Vietnamese fine-tunes); Cohere Rerank 3.5 is being retired in favor of Rerank 4.

### Cited Findings
- Vietnamese FTS pattern: `CREATE TEXT SEARCH CONFIGURATION vietnamese (COPY = simple)` with `asciiword`/`word` mapped to `unaccent, simple`, querying with `unaccent()` so "Hòa" matches unaccented text — [Vietnamese Full-Text Search on PostgreSQL (blog)](https://hashnode-hub.vercel.app/posts/673ff1a9402eafe56a53f2bb)
- Variant with a `simple` dictionary using a Vietnamese stopword file placed in `tsearch_data` — [gist: anhtran](https://gist.github.com/anhtran/de0691f848e115d841822baa6ee9f693)
- `unaccent` is a filtering dictionary whose output passes to the next dictionary — [PostgreSQL docs: unaccent](https://www.postgresql.org/docs/16/unaccent.html)
- Built-in Postgres FTS cannot segment languages without space delimiters (Chinese needs zhparser); Vietnamese is space-delimited per syllable, so default parsing yields syllable tokens (inference: compound words like "cà phê" become two tokens; phrase queries `<->` can compensate) — [Alibaba zhparser docs](https://help.aliyun.com/en/rds/apsaradb-rds-for-postgresql/use-the-zhparser-extension-to-segment-chinese-text)
- pg_trgm recommended for typo-tolerant matching; collations don't control FTS normalization — [AWS: migrate multilingual FTS to PostgreSQL](https://aws.amazon.com/blogs/database/migrate-multilingual-full-text-search-from-sql-server-to-postgresql/)
- ParadeDB pg_search: BM25 over heap tables built on Tantivy; ICU tokenizer listed for some languages, not Vietnamese — [pg_search README (PGXN)](https://pgxn.org/dist/pg_search/0.21.8/pg_search/README.html)
- pg_search deprecated on Neon: new installs blocked, existing removed Sept 2026 — [Neon docs](https://neon.com/docs/extensions/migrate-pg-search-to-lakebase-text)
- Alternatives: pg_textsearch v1.0 (BM25, uses Postgres text search configs via `text_config`); VectorChord-BM25 with standalone multilingual `pg_tokenizer` — [TigerData pg_textsearch](https://www.tigerdata.com/blog/pg-textsearch-bm25-full-text-search-postgres); [PostgreSQL news pg_textsearch v1.0](https://www.postgresql.org/about/news/pg_textsearch-v10-3264); [VectorChord pg_tokenizer](https://hashnode.com/posts/vectorchord-bm25-introducing-pgtokenizera-standalone-multilingual-tokenizer-for-advanced-search/67ecae32e5ac5ef4c05a9c63)
- Rerankers: AITeamVN Vietnamese_Reranker fine-tuned from bge-reranker-v2-m3 (max seq 2304, 1.1M triplets); ViRanker (BGE-M3-based) claims best on MMARCO-VI — [HF: AITeamVN/Vietnamese_Reranker](https://huggingface.co/AITeamVN/Vietnamese_Reranker); [ViRanker arXiv 2509.09131](https://web3.arxiv.org/pdf/2509.09131)
- Cohere rerank-v3.5 ~ $1 per 1,000 queries (≤100 docs) per a June 2026 comparison site (unverified); Pinecone says rerank-3.5 deprecated July 2026 and routed to cohere-rerank-4-fast — [aipromptshub comparison](https://aipromptshub.co/vs/cohere-rerank-vs-voyage-vs-bge); [Pinecone docs: cohere-rerank-3.5](https://docs.pinecone.io/models/cohere-rerank-3.5)
- bge-reranker-v2-m3 hosted at ~$0.01/1M tokens (APIYI) — [APIYI docs](https://docs.apiyi.com/en/api-capabilities/rerank/bge-reranker-v2-m3.md)
- Anthropic's experiments: adding BM25 to embeddings and then reranking each cut retrieval failures further (see Q3) — evidence that hybrid + rerank beats pure vectors — [Anthropic: Contextual Retrieval](https://www.anthropic.com/news/contextual-retrieval)

### Inferences
- For the shared KB (structured, tagged by level/industry/type), metadata filters + `tsvector` (simple+unaccent) + pg_trgm are likely sufficient for lookup tools ("find template for khai trương"), with RRF fusion over FTS and vector rank only if vectors are added later. RRF in SQL is a ~15-line CTE (rank each list, sum 1/(60+rank)).
- A reranker is only worth it if a candidate set > ~20 items must be narrowed before the prompt; with ≤500 KB items and good metadata, an LLM can pick from a compact index list itself.

### Gaps
- No benchmark of Postgres FTS (syllable tokens) vs Vietnamese word-segmented tokens (e.g., VnCoreNLP/pyvi) for retrieval quality found.
- Cohere Rerank 4 pricing and Vietnamese quality not verified; no Voyage rerank Vietnamese evidence found.

## Q3. Contextual Retrieval, GraphRAG, LightRAG — when worth it

### Takeaway
Anthropic's Contextual Retrieval cuts top-20 retrieval failures by 35–67% but its own guidance is to skip RAG entirely when the knowledge base is under ~200k tokens and put it all in the prompt (with prompt caching). GraphRAG/LightRAG target global "sensemaking" over large unstructured corpora; recent benchmarks find GraphRAG often underperforms plain RAG on real tasks and indexing is costly. Neither fits a small, already-structured relational dataset.

### Cited Findings
- Contextual Retrieval (19 Sep 2024): contextual embeddings cut top-20 failure rate 35% (5.7%→3.7%); + contextual BM25 49% (→2.9%); + reranking 67% (→1.9%) — [Anthropic: Contextual Retrieval](https://www.anthropic.com/news/contextual-retrieval)
- One-time contextualization cost $1.02 per million document tokens (with prompt caching; 800-token chunks, 8k docs) — [Anthropic: Contextual Retrieval](https://www.anthropic.com/news/contextual-retrieval)
- Same post: if the knowledge base is smaller than 200,000 tokens (~500 pages), include it all in the prompt and skip RAG — [Anthropic: Contextual Retrieval](https://www.anthropic.com/news/contextual-retrieval)
- GraphRAG "frequently underperforms vanilla RAG on many real-world tasks" (motivating GraphRAG-Bench) — [When to use Graphs in RAG, arXiv 2506.05690](https://arxiv.org/abs/2506.05690)
- Indexing cost: MS-GraphRAG consumed ~655,000 tokens to index in one benchmark; LightRAG took >710 s — [E^2GraphRAG / related benchmark, arXiv 2505.24226](https://arxiv.org/pdf/2505.24226); at 100k documents MS-GraphRAG construction ~$10,000 vs ~$100 for a lightweight alternative — [RAGU, arXiv 2607.11683](https://arxiv.org/pdf/2607.11683)
- GraphRAG spends reasoning at index time (community summaries for corpus-level questions); LightRAG keeps indexing cheap and moves work to query time — [AWS Open Source Blog](https://aws.amazon.com/blogs/opensource/unified-knowledge-graph-rag-on-aws-graphrag-and-lightrag-on-one-stack/)
- Under tight cost constraints, lightweight retrievers (BM25+vector, naive RAG) are more practical — [When Is Graph Structure Worth Its Cost?, arXiv 2609.18099](https://arxiv.org/pdf/2609.18099)

### Inferences
- The shared KB (~50–500 items, est. 25k–150k tokens) is under Anthropic's 200k threshold in total, and any single request only needs the slice for its industry/sub-industry/brand — which is a deterministic SQL filter, not a retrieval problem.
- The "graph" in this domain (brand → branches → menu → stories → plans → jobs; KB inheritance system→industry→sub-industry→brand) already exists as foreign keys. Encoding it in Postgres and resolving it in a context builder gives GraphRAG's benefit with zero LLM indexing cost.
- Contextual Retrieval becomes relevant only if long unstructured documents (e.g., the Content OS documents being ingested) are chunked; then prepend a 50–100 token context line per chunk.

### Gaps
- No head-to-head of GraphRAG vs LightRAG on small corpora found; no Vietnamese GraphRAG evaluation found.

## Q4. Context engineering guidance: JIT tools vs stuffing, long context, context rot

### Takeaway
2025 guidance converges: treat context as a finite attention budget, put a small, stable, high-signal core up front (cache-friendly), and fetch the rest just-in-time through narrow tools. Long-context models degrade well before their limits (NoLiMa: most models at half performance by 32k; Chroma: focused ~300-token prompts beat ~113k full prompts across 18 models; semantically similar distractors hurt most), so "1M context, stuff everything" is not a substitute for selection.

### Cited Findings
- Anthropic (29 Sep 2025): context is "a finite resource with diminishing marginal returns"; aim for the smallest set of high-signal tokens; contrasts embedding-based pre-inference retrieval with just-in-time loading via tools from lightweight references; recommends a hybrid (some data up front for speed, rest explored on demand — Claude Code loads CLAUDE.md up front, uses glob/grep JIT); warns against bloated tool sets, recommends a minimal viable tool set; compaction and structured note-taking for long sessions — [Anthropic: Effective context engineering for AI agents](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
- Manus (18 Jul 2025): KV-cache hit rate is the key production metric (cached input ~10× cheaper on Claude Sonnet); keep the prompt prefix stable, serialize deterministically, avoid timestamps in system prompt; don't add/remove tools mid-task (mask instead); use files as external memory with restorable compression; recite goals at the end; keep errors in context — [Manus: Context Engineering for AI Agents](https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus)
- Chroma Context Rot (14 Jul 2025): 18 models (GPT-4.1, Claude 4, Gemini 2.5, Qwen3); performance varies significantly with input length even on simple tasks; LongMemEval focused (~300 tokens) significantly better than full (~113k) for all models; even one distractor reduces performance, topically close distractors worse; lower needle–question similarity degrades faster; shuffled haystacks beat coherent ones — [Chroma Research: Context Rot](https://www.trychroma.com/research/context-rot)
- NoLiMa (ICML 2025): when questions and needles lack literal overlap, 11 of 13 models fall to half their short-context performance at 32k; GPT-4o 99.3%→69.7% — [NoLiMa arXiv 2502.05167](https://arxiv.org/html/2502.05167v3)
- "Lost in the middle": accuracy is highest when relevant info is at the start or end of context and drops in the middle — [Liu et al., arXiv 2307.03172](https://arxiv.org/abs/2307.03172)
- LangChain frames context engineering as write / select / compress / isolate context — [LangChain blog: Context engineering for agents](https://blog.langchain.com/context-engineering-for-agents/) (not fetched in this session; framing as commonly cited)

### Inferences
- For this product the stable prefix should be: system rules + the resolved KB slice for the brand's industry chain (versioned, so cacheable per KB version) + a compact brand profile. Volatile items (today's plans, job states, recent chat) go after, near the user turn.
- Vietnamese F&B data includes many near-duplicate items (similar dishes, similar templates); per Chroma, these are exactly the "similar distractors" that hurt most — an argument for precise structured selection (by id, type, status) over dumping all items or fuzzy top-k.
- Tools should be few and typed: e.g., `get_menu(filter)`, `get_story(id)` / `list_stories(tag)`, `get_plan(period)`, `get_job(id)`, `search_kb(type, level, query)`. Index lists (id + title + one-line summary) up front let the model request details JIT.

### Gaps
- No Vietnamese-language long-context degradation study found; assume equal or worse than English given tokenization overhead (Vietnamese diacritics inflate token counts in many tokenizers — not verified here).

## Q5. Decision rule: structured context vs vectors; when chat-history search justifies vectors

### Takeaway
For small per-tenant structured data and a ~500-item tagged KB: no vector search. Use a deterministic context builder (SQL by brand + KB inheritance resolution) plus a handful of typed lookup tools, Postgres FTS (simple+unaccent, pg_trgm) for keyword lookup. Add pgvector only when (a) free-text recall over unbounded, growing unstructured text is needed — chiefly old conversations and long ingested documents — and (b) keyword search measurably misses paraphrased queries. Memory-layer research shows extracted, retrievable memories beat replaying full history on cost/latency once histories get long.

### Cited Findings
- Below ~200k tokens, prefer full inclusion over RAG — [Anthropic: Contextual Retrieval](https://www.anthropic.com/news/contextual-retrieval)
- Hybrid up-front + JIT tools is the recommended agent pattern — [Anthropic: Effective context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
- Mem0 (Apr 2025, vendor-authored): on LOCOMO, memory extraction + retrieval gave 91% lower p95 latency and >90% token savings vs full-context, and +26% relative LLM-judge score vs OpenAI memory; graph variant ~+2% — [Mem0 arXiv 2504.19413](https://arxiv.org/abs/2504.19413)
- Independent (Mar 2026): fact-memory system becomes cheaper than a long-context LLM after ~10 turns at 100k context; break-even falls as context grows — [arXiv 2603.04814](https://arxiv.org/html/2603.04814)
- Focused context outperforms full history on LongMemEval for all tested models — [Chroma: Context Rot](https://www.trychroma.com/research/context-rot)

### Inferences (proposed decision rule)
1. **Data has a key or a structured filter (brand, branch, menu item, plan period, job id, KB level/type/industry)** → SQL in a context builder or a typed tool. Never vectors.
2. **Total relevant set for a request < ~10–20k tokens** (typical tenant profile + resolved KB slice) → put it directly in the prompt, ordered stable-first for prompt caching; place the most task-relevant block at start or end.
3. **Set larger but enumerable** (all stories, all lessons, full KB) → put an index (id, title, tags, one line) in context; let the model fetch full items via tools (JIT).
4. **User asks free-text "find the thing about…" over short texts** → Postgres FTS (simple+unaccent) + pg_trgm first; log misses.
5. **Add pgvector when** any of: chat history per tenant exceeds what fits in a rolling summary and users reference old conversations by meaning ("hôm trước mình bàn ý tưởng gì về món mới?"); long unstructured docs are ingested and chunked; logged FTS misses show paraphrase/synonym failures. Then: hybrid (FTS + vector, RRF), exact scan filtered by `brand_id`, optional rerank (bge-reranker-v2-m3) only if candidate lists are large.
6. **Chat history specifically**: first do compaction (rolling summary per conversation) + extracted durable facts written to structured tables (lessons, preferences, decisions) — that turns most "memory" into case 1. Use vector search over raw message chunks only for the long tail of semantic recall.
7. **Never** GraphRAG/LightRAG here: relationships are already relational.

### Gaps
- No public study specific to small-business multi-tenant assistants comparing structured context vs RAG was found; rule above is synthesized from general guidance and benchmarks.
- Token-size estimates for tenant data and KB are assumptions, not measured from this repo.
