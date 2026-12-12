# Output Quality Control, Evaluation and Learning Loops for LLM-Generated Marketing Content

Context for the report writer: these notes target a small SaaS team that generates Vietnamese-language F&B marketing plans, video scripts and captions, runs generation as jobs on a Postgres queue, and bills credits per job (failed attempts must not be charged). Researched December 2026. Most sources are 2023–2026. Where a figure comes only from a secondary summary or an abstract, that is noted.

## 1. Guardrail layering: schema validation, deterministic rules, fact-consistency, safety/legal checks

### Takeaway
Use layers, cheapest and most certain first. (1) Provider-native structured outputs, which now guarantee the output parses and matches the JSON schema on both OpenAI and Anthropic. (2) Deterministic code checks: banned words, length limits per channel, a mandatory ad label, required fields. (3) Fact-consistency checks against the store's own source of truth: menu, prices, addresses, promotions. (4) LLM-based safety and legal checks. Structured outputs guarantee the format, not whether the content is correct, so layers 2–4 are still needed. Vietnam's amended Advertising Law (in force since 1 Jan 2026) makes "clearly distinguishable ad content" a hard rule worth checking in code.

### Cited Findings
- **OpenAI Structured Outputs (Aug 2024).** With strict structured outputs, gpt-4o-2024-08-06 scored 100% on OpenAI's complex JSON-schema eval, against under 40% for gpt-4-0613. The trained model alone, before constrained decoding, reached 93%. Caveats from the same page: the model can still refuse, and a refusal field replaces the schema output. Hitting max_tokens can truncate the JSON, so check finish_reason. Only a subset of JSON Schema is supported. The first request with a new schema is slower (usually under 10 s, up to about a minute). Parallel tool calls may not follow the schema. And values can still be wrong even when the structure is right. — [OpenAI](https://openai.com/index/introducing-structured-outputs-in-the-api/)
- **Anthropic structured outputs.** These use constrained decoding through `output_config.format` (type `json_schema`) or `strict: true` on tools. Anthropic says this guarantees valid JSON, correct field types and required fields, with "no retries needed for schema violations." Not supported: recursive schemas, `oneOf`, `not`, numeric/length constraints such as `minimum` and `minLength`. SDK helpers move those constraints into field descriptions and enforce them locally after the response arrives. The compiled grammar is cached for 24 h. The first use of a schema adds latency, and changing the format invalidates the prompt cache. Available on current Claude 5-series models and on Opus 4.5+, Sonnet 4.6 and Haiku 4.5. — [Anthropic docs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs)
- **Guardrails AI vs NeMo Guardrails.** Guardrails AI is described as a validation library: you call it on structured inputs and outputs, it has 50+ composable validators, and it can re-ask or fix a response that fails. NeMo Guardrails is a deployable dialog-control layer that uses the Colang language for input, output, dialog, retrieval and execution "rails." Comparison sources recommend Guardrails AI for output validation and NeMo for conversation flow. Llama Guard–type classifiers handle safety classification. Latency claims (NeMo under 50 ms on GPU vs Guardrails AI 50–200 ms per validator) are unverified: one source states that no controlled benchmark was run. All of this comes from secondary comparison blogs, not vendor documentation. — [codercops 2026 comparison](https://blog.codercops.com/blog/llm-guardrails-frameworks-comparison-2026); [respan.ai](https://respan.ai/market-map/compare/guardrails-ai-vs-nemo-guardrails); [markaicode](https://markaicode.com/alternatives/guardrails-ai-alternatives/)
- **Fact-consistency checking by an LLM is lopsided.** LLM checkers caught more than 95% of summaries that were consistent with the source, but only 30–60% of the inconsistent ones (Luo et al. 2023). On HaluEval, the best model (gpt-3.5-turbo) reached 58.5% accuracy at telling factual summaries from hallucinated ones. SelfCheckGPT scored PR-AUC 0.93 on obvious hallucinations but only 0.53 on partial ones. — [Eugene Yan summary of papers](https://eugeneyan.com/writing/llm-evaluators/)
- **Vietnam Advertising Law.** Law No. 75/2025/QH15 amended the 2012 Advertising Law. It was adopted 16 Jun 2025 and took effect 1 Jan 2026. Every advertisement must be clearly distinguishable from non-advertising content by labels, symbols, sounds or design. Social-media users must use signs that mark advertising or sponsored content. "Online advertising" now covers social media, apps and digital platforms. Influencers face heightened personal liability, including possible criminal liability in severe cases. Decree 134/2026/ND-CP (effective 9 Apr 2026) gives the implementing details; I did not retrieve its contents. — [Andersen Vietnam, laws in force 1 Jan 2026](https://vn.andersen.com/wp-content/uploads/2026/01/Laws-That-Entered-into-Force-as-of-1-January-2026.pdf); [Tilleke & Gibbins](https://www.tilleke.com/insights/vietnam-amends-key-aspects-of-advertising-law); [VietNamNet](https://vietnamnet.vn/en/online-influencers-face-tighter-rules-in-vietnam-s-ad-overhaul-2427991.html)
- **Use code where you can.** Hamel Husain advises code-based assertions wherever possible, with specialised LLM judges added only after error analysis shows a need. — [Hamel Husain, LLM judge guide](https://hamel.dev/blog/posts/llm-judge/)

### Inferences
- Suggested pipeline per job: constrained-decoding schema → deterministic validators in code → source-of-truth diff → optional LLM safety/brand judge.
- Deterministic validators to run: banned and sensitive words in Vietnamese (normalise diacritics and Unicode NFC first), per-channel character and hashtag limits, presence of an ad/sponsored marker where the content is a paid promotion, and required CTA fields.
- Source-of-truth diff: extract every price, dish name, address, hours and promotion date from the output and compare it exactly against the store's database rows. Do not ask an LLM whether the copy is "consistent." The figures above show LLMs miss 40–70% of inconsistencies, while price and menu fields are structured enough to match exactly.
- Because SDK helpers drop length constraints from the schema, enforce channel length limits in your own code after decoding.
- Billing: a refusal, truncation (max_tokens) or validator failure should mark the attempt as failed and leave credits uncharged. Charge only when the final validated artifact is committed. With constrained decoding, retries for schema violations should be rare; retries for content-rule violations still happen and should be internal and uncharged, with a capped retry count.

### Gaps
- No vendor-neutral benchmark of Guardrails AI vs NeMo latency or accuracy was found.
- Decree 134/2026's exact labelling format (wording, placement) was not retrieved. A Vietnamese legal source is needed before hard-coding the label rule.
- I found no off-the-shelf Vietnamese-language banned-word, food-claim or health-claim validator.

## 2. LLM-as-judge reliability for creative/marketing text

### Takeaway
LLM judges agree reasonably well with crowd preferences on general chat (about 80–85%). They are much weaker on creative writing (73% best off-the-shelf on LitBench; Kendall τ ≤ 0.31 on creativity dimensions in a 2026 study) and weaker again in lower-resource languages. Known biases: position, verbosity (over 90% preference for padded answers in older models) and self-preference. Practitioners converge on these methods: binary pass/fail criteria with written critiques, calibrated against one domain expert and measured by TPR/TNR. Use pairwise comparison for subjective qualities such as tone and hooks, and direct binary scoring for objective checks.

### Cited Findings
- **MT-Bench (Zheng et al., 2023).** Strong judges such as GPT-4 reach over 80% agreement with human preferences, about the same as human-to-human agreement. The paper identifies position, verbosity and self-enhancement biases and limited reasoning. — [arXiv 2306.05685](https://arxiv.org/abs/2306.05685)
- **Bias and agreement figures from MT-Bench:**
  - GPT-4 agreed with humans 85% of the time excluding ties, vs 81% human-human.
  - Position bias: gpt-3.5 about 50% of the time, claude-v1 about 70%.
  - Verbosity: claude-v1 and gpt-3.5 preferred padded answers over 90% of the time.
  - Self-enhancement: GPT-4 gave its own outputs about 10% higher win rate; claude-v1 about 25%.
  - Score inflation (Shepherd): GPT-4 rated alpaca-7b 4.7/5 where humans gave 2.9. — [Eugene Yan](https://eugeneyan.com/writing/llm-evaluators/)
- **Pairwise vs direct scoring.** Pairwise is generally more stable and closer to human judgment for subjective criteria such as tone and persuasiveness. Direct scoring, ideally binary, is better for objective criteria such as faithfulness, toxicity and instruction-following. On SummEval consistency, pairwise vs direct was close (0.47 vs 0.46 for gpt-4-turbo, 0.45 vs 0.49 for gpt-3.5). A panel of smaller models (PoLL) beat GPT-4 alone at one-seventh the cost. Percentage agreement can mislead: llama-3-8b had 80% agreement but κ=0.62. — [Eugene Yan](https://eugeneyan.com/writing/llm-evaluators/)
- **G-Eval (Liu et al., 2023).** Chain-of-thought plus form-filling evaluation with GPT-4 reached Spearman 0.514 with humans on summarization. The authors flag a possible bias of LLM evaluators toward LLM-generated text. — [arXiv 2303.16634](https://arxiv.org/abs/2303.16634)
- **Self-preference.** GPT-3.5, GPT-4 and Llama 2 preferred their own summaries over those of other LLMs and humans. Self-preference rose roughly linearly with the model's ability to recognise its own text (NeurIPS 2024). Later work argues that part of the measured effect comes from evaluator uncertainty and a measurement confound ([arXiv 2601.22548](https://arxiv.org/pdf/2601.22548)), but harmful self-preference persists when the generator is wrong ([arXiv 2504.03846](https://arxiv.org/html/2504.03846v3)). — [Panickssery et al.](https://arxiv.org/abs/2404.13076v1)
- **Creative writing (LitBench, Jul 2025).** On 2,480 debiased human-labelled Reddit story pairs, the best zero-shot judge (Claude 3.7 Sonnet) matched human preference 73% of the time. Bradley-Terry and generative reward models trained on 43,827 preference pairs reached 78%. — [arXiv 2507.00769](https://arxiv.org/abs/2507.00769)
- **Creativity scoring.** A 2026 study found weak alignment: the highest Kendall τ_b with human judgments was 0.31, on the Elaboration dimension. Human creativity raters themselves agreed only moderately (ICC 0.59 among three annotators in a 2025 study). These figures come from search snippets and were not fully verified. — [arXiv 2608.23705](https://arxiv.org/pdf/2608.23705); [arXiv 2505.19236](https://arxiv.org/pdf/2505.19236v2)
- **Multilingual judges.** Judge consistency drops sharply for low-resource languages. Neither multilingual training nor larger model size fixed this. The authors conclude LLMs are "not yet reliable" for multilingual evaluation and propose ensembling (Fu & Liu, Findings of EMNLP 2025). MENLO found native-like judge quality varies widely across 47 languages. — [arXiv 2505.12201](https://arxiv.org/abs/2505.12201); [INLG 2026](https://aclanthology.org/2026.inlg-long.59.pdf)
- **Hamel Husain's practitioner guidance:**
  - Use binary pass/fail rather than 1–5 scales.
  - Pair each judgment with a critique detailed enough for a new employee.
  - Use one principal domain expert, not a committee.
  - Iterate the judge prompt until it agrees with the expert. Honeycomb exceeded 90% agreement in 3 iterations.
  - Report TPR and TNR, not raw agreement.
  - Split labelled data roughly 10–20% for few-shot examples and 40–45% each for dev and test, with 30–50 passes and 30–50 fails in each. Run the test set once.
  - Aim for about 100 examples per failure mode. Below 60, confidence intervals are too wide to be useful.
  - Use the strongest judge you can afford.
  - "The real value is in reviewing data." — [hamel.dev](https://hamel.dev/blog/posts/llm-judge/)
- **Criteria drift.** People refine their grading criteria while looking at outputs; some criteria only appear once outputs are seen. Evaluators therefore need human validation and iteration. EvalGen picks the candidate judge implementations that best match a user's grades. Shankar et al. report defect recall 0.73 vs 0.49 for the SPADE baseline. — [arXiv 2404.12272](https://arxiv.org/abs/2404.12272); [Eugene Yan](https://eugeneyan.com/writing/llm-evaluators/)

### Inferences
- For Vietnamese F&B copy, do not trust an off-the-shelf judge's holistic "quality" score. Instead:
  - Use narrow binary checks, for example "hook in the first 3 seconds names the dish," "CTA present," "tone matches brand profile."
  - Validate each check against a Vietnamese-speaking marketer's labels and report TPR/TNR.
  - For creative quality, compare pairwise with position swapping (run A/B and B/A, keep only consistent verdicts) and control for length.
- To reduce self-preference, use a judge from a different model family than the generator, or a small panel of judges.
- Treat judge scores as triage and regression signals, not as ground truth for creative quality. Real engagement data (section 5) and human approval (section 6) are better ground truth.

### Gaps
- I found no published study of LLM-judge agreement specifically on Vietnamese marketing copy, or on short-form video scripts or captions.
- The full text of the 2026 creativity-evaluation paper and of MENLO's per-language numbers (whether Vietnamese is included, and its score) was not verified.

## 3. Eval sets ("golden" briefs) and regression testing before shipping prompt/template changes

### Takeaway
Build a versioned dataset of representative briefs. Start with about 30 and grow until new failure modes stop appearing, structured by feature × scenario × persona and drawn from production logs. Run it automatically on every prompt, template or model change, with deterministic assertions plus calibrated judges, and gate the merge on score thresholds. promptfoo and Langfuse both provide GitHub Actions that run a before/after comparison on PRs.

### Cited Findings
- **Dataset construction (Hamel Husain).** Build a diverse dataset structured by features, scenarios and personas. Mix real interactions with synthetic inputs and log everything. Start with about 30 examples and add until no new failure modes appear. Fix pervasive errors before building judges. Re-run the process after material changes such as a model update. Sample production randomly alongside targeted searches for errors. — [hamel.dev](https://hamel.dev/blog/posts/llm-judge/)
- **promptfoo CI.** The GitHub Action triggers on PRs that touch `prompts/`, runs a full before/after comparison against the config, and posts the results as a PR comment with a link to a web viewer. LLM responses are cached to save cost. A separate `promptfoo redteam run` flow posts red-team results. — [promptfoo docs](https://www.promptfoo.dev/docs/integrations/github-action/)
- **Langfuse.** Its features include:
  - Datasets built from production traces.
  - Experiments that compare prompt, model or code changes through the UI, SDK or OpenTelemetry.
  - The `langfuse/experiment-action` GitHub Action, which fails a PR when a score crosses a threshold. It works with Cloud and self-hosted Langfuse.
  - LLM-as-judge and code evaluators for online scoring of live traces.
  - Score Analytics for calibrating judges against human labels.
  - Annotation queues for reviewers.
  - User-feedback scores.

  The docs distinguish online evaluation (live traces) from offline evaluation (a dataset run before shipping). — [Langfuse docs](https://langfuse.com/docs/evaluation/overview)
- **Sample sizes for dev and test.** Aim for 30–50 passing and 30–50 failing examples in each of dev and test. Never put dev or test examples into the prompt. — [hamel.dev](https://hamel.dev/blog/posts/llm-judge/)

### Inferences
- A golden set for this product: about 50–150 briefs spanning F&B sub-verticals, channels and campaign goals, including edge cases such as allergens, alcohol, kids' menus, price-heavy promotions and missing menu data.
- Each brief should store a store-data snapshot so fact checks are reproducible.
- Store the golden set in Postgres (or Langfuse datasets) alongside a `prompt_version` column on jobs, so production outputs can be sliced by prompt version. That gives a lightweight online regression signal.
- Since Langfuse can be self-hosted and has a CI action, it fits a small team that already runs Postgres. promptfoo is a lighter, config-file-in-repo alternative.

### Gaps
- Braintrust and LangSmith docs were not fetched in this pass. Their feature parity and pricing were not verified.
- No public F&B or marketing golden-set examples were found.

## 4. Automatic prompt optimization (DSPy MIPROv2, GEPA, TextGrad, OPRO)

### Takeaway
Optimizers show real gains on benchmarks with crisp metrics: GEPA +13–14% aggregate vs MIPROv2's +5.6–7%, per the GEPA authors. Independent practical gains are smaller; one case study went from 85.7% to 90.5% on only 21 conversations. Overfitting to small dev sets is well documented: OPRO training accuracy was 5–20% above test, and TextGrad scored 96% on validation vs 69% on test in one study. These optimizers need a trustworthy automatic metric, which for creative marketing text is the hard part. They are low priority until a validated judge exists.

### Cited Findings
- **GEPA (Genetic-Pareto reflective prompt evolution, Jul 2025).** It outperformed MIPROv2 on every benchmark and model tested. Aggregate gains were +14% vs +7% in paper v1, revised to +13% vs +5.6% in v2. It used up to 35× fewer rollouts than the RL baseline GRPO. A guide claims GEPA prompts can be up to 9.2× shorter than MIPROv2's. These are author-reported results, not independent replications. — [arXiv 2507.19457](https://arxiv.org/html/2507.19457v1); [morphllm guide](https://www.morphllm.com/gepa-prompt-optimization)
- **MIPROv2 in DSPy.** It uses Bayesian optimisation over both instructions and few-shot demonstrations. An independent multi-use-case study found modest gains; a routing agent went from 85.71% to 90.47% accuracy on 21 conversations, using a modified optimizer. — [arXiv 2507.03620](https://arxiv.org/pdf/2507.03620)
- **OPRO (Large Language Models as Optimizers).** The default setup has no held-out validation set. Training accuracy is often 5–20% above test accuracy, and the authors suggest larger training sets and early stopping. — [arXiv 2309.03409](https://arxiv.org/pdf/2309.03409)
- **TextGrad overfitting.** A TextGrad baseline reached 96.0% on 100 validation samples but 69.0% on GSM8K test in a single study (non-standard setup). The common mitigation is validation-based reversion: reject an update if validation gets worse. — [arXiv 2605.21318 (TextReg)](https://arxiv.org/pdf/2605.21318); [arXiv 2609.23716 (STEVE)](https://arxiv.org/pdf/2609.23716)

### Inferences
- With the 60–100+ labelled examples per criterion needed to validate a judge (section 2), a small team can only realistically run DSPy/GEPA on narrow sub-tasks with checkable metrics. Examples: extracting store facts into the brief schema, classifying a brief's campaign type, or meeting a hook-format constraint. Do not optimise open-ended "creativity" against an LLM judge; that bakes in the judge's biases.
- Manual prompt iteration driven by error analysis plus a regression suite (section 3) is likely to give more value first.

### Gaps
- I found no published results applying DSPy, GEPA or TextGrad to marketing copy, creative text, or Vietnamese-language tasks.
- No independent head-to-head comparison of TextGrad and OPRO at small data sizes was found.

## 5. Learning from engagement metrics and user signals

### Takeaway
Real signals are views and engagement, user approve/reject decisions, and edit distance between the draft and the published version. They can feed a written list of "lessons" or preferences that is injected into the prompt, as in the CIPHER approach, which lowered user edit cost without fine-tuning. Testing hooks or formats is better done with Thompson-sampling bandits than fixed A/B tests. The serious pitfalls are small per-store samples, peeking (up to 26% false positives at a nominal 5%), and confounding by posting time, platform algorithm and the store's own audience.

### Cited Findings
- **PRELUDE / CIPHER (Gao et al., NeurIPS 2024).** The framework learns a user's latent preferences from their edits to agent outputs. An LLM infers a written preference per context; for a new context, the preferences from the most similar past contexts are retrieved and combined into the prompt, with no fine-tuning. On summarization and email writing with a simulated GPT-4 user, CIPHER achieved the lowest edit-distance cost, and the preferences it learned matched the ground truth closely. It also used shorter prompts than replaying raw edits. Limitation: the user was simulated; a human study is future work. Code is at github.com/gao-g/prelude. — [arXiv 2404.15269](https://arxiv.org/pdf/2404.15269); [Microsoft Research](https://www.microsoft.com/en-us/research/publication/aligning-llm-agents-by-learning-latent-preference-from-user-edits/)
- **Bandit headline testing (Yahoo, Mao et al. 2019).** Batched Thompson sampling beat test-then-rollout by 3.69% in clicks. In the fixed-test approach, the test period consumed up to 24.36% of impressions. Updates were batched because updating per event was too expensive computationally. Caveat: a single publisher, partly simulated. — [arXiv 1908.06256](https://arxiv.org/abs/1908.06256v1)
- **Commercial headline testers.** Chartbeat uses Thompson sampling with a reward that combines CTR and engagement (actual reading after the click) rather than CTR alone. Parse.ly uses Thompson sampling and reports either a winner or "no clear winner." — [Chartbeat](https://help.chartbeat.com/hc/en-us/articles/360050302434-Thompson-Sampling-Methodology); [Parse.ly](https://docs.parse.ly/user-handbook/dashboard/optimization-menu/headline-testing-tab/headline-testing-process/)
- **Peeking (Evan Miller).** Checking significance after every observation and stopping at p<0.05 produced a 26.1% false-positive rate. Holding a true 5% requires stricter thresholds: 2.9% with 1 interim look, 1.4% with 5, 1.0% with 10. Rule of thumb for sample size: n ≈ 16σ²/δ², with σ²=p(1−p) for rates. Fixes: fix the sample size in advance, use sequential designs, or use Bayesian designs. — [evanmiller.org](https://www.evanmiller.org/how-not-to-run-an-ab-test.html)
- **Avoid optimising for clicks alone.** Chartbeat's choice of CTR plus engagement as the reward illustrates this; CTR-only rewards favour clickbait. — [Chartbeat](https://help.chartbeat.com/hc/en-us/articles/360050302434-Thompson-Sampling-Methodology)

### Inferences
- Per-store engagement samples are tiny: a café may post 3–10 videos a month. Two conclusions follow:
  - Pool learning across stores by content attributes (hook type, format, length, dish category, posting slot) using hierarchical or Bayesian shrinkage. Do not draw per-store conclusions from a handful of posts.
  - Compare against the store's own baseline, such as median views over its last N posts, to control for follower count. Record platform, posting time and boosted/paid status as covariates.
- "Lessons" loop design:
  - Periodically aggregate attribute → normalised engagement, plus approval and edit signals.
  - Have an LLM summarise only differences that clear a sample threshold into short natural-language guidance with a provenance count.
  - Store the guidance versioned in Postgres and inject it into prompts.
  - Run it through the golden-set regression gate before activating it.
- User signals per job:
  - accepted unchanged / accepted after edit / regenerated / rejected
  - normalised edit distance (character-level Levenshtein, or token-level on syllables, since Vietnamese words are multi-syllable and space-separated)
  - time to approve

  Regenerations should be logged as preference pairs: the rejected draft against the accepted one.
- Billing interaction: if a "regenerate" is billed as a new job, the signal is confounded by users' reluctance to pay. Log regeneration intent separately from billing events.

### Gaps
- I found no published case study of an LLM marketing product closing the loop from social engagement metrics back into prompts with measured lift.
- No data was found on TikTok, Facebook or Zalo algorithm variance that would quantify the noise floor for small accounts.

## 6. Human-in-the-loop approval patterns, revision workflows, and edit-rate measurement

### Takeaway
Human review is both a quality gate and the main source of labels. Practitioners recommend one principal domain expert who sets the standard. They recommend annotation queues where reviewers give pass/fail plus a critique, and routing judge-flagged or low-confidence outputs to humans. Edit distance between the generated draft and the approved version is a quantitative proxy for quality; CIPHER uses it as its cost metric.

### Cited Findings
- **Reviewer setup.** One principal domain expert, not developers or a committee, should review outputs and write critiques. Their time commitment can be small, and their criteria sharpen during review. — [hamel.dev](https://hamel.dev/blog/posts/llm-judge/)
- **Tooling.** Langfuse annotation queues let reviewers rate traces and experiment outputs, with text scores for notes. End-user feedback can be collected as scores, and Score Analytics compares judge scores with human labels. — [Langfuse docs](https://langfuse.com/docs/evaluation/overview)
- **Criteria drift.** Reviewers' criteria evolve as they see outputs, so rubrics should be revised iteratively rather than fixed up front. — [arXiv 2404.12272](https://arxiv.org/abs/2404.12272)
- **Edit distance as a metric.** CIPHER measures agent quality by the user's edit cost and lowers it by learning preferences from edits. — [arXiv 2404.15269](https://arxiv.org/pdf/2404.15269)
- **Error analysis.** Compute failure rates across dimensions, classify root causes by hand, and fix the most frequent ones. A basic pass takes about 15 minutes. — [hamel.dev](https://hamel.dev/blog/posts/llm-judge/)

### Inferences
- Suggested job lifecycle in Postgres: `queued → generating → validating → (auto_failed: retry internally, no charge | needs_review | ready) → approved | edited_approved | rejected | regenerated`.
- Commit the credit charge at `ready` or at delivery, not when the job is enqueued. Make the charge idempotent per job ID, so internal retries never double-charge.
- Track these metrics weekly by prompt version and channel:
  - approval rate
  - edit rate (share of jobs edited before approval)
  - median normalised edit distance
  - regeneration rate
  - rejection reasons, as tagged categories
- Sample about 5–10% of auto-approved outputs for expert review to catch silent drift.

### Gaps
- I found no published benchmarks for "good" edit rates or approval rates in AI marketing-copy tools.
- Anthropic's and OpenAI's own eval-guide pages were not fetched in this pass.
