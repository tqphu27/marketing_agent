# Dựng dây chuyền viết nội dung, đừng dựng bầy agent

Bằng chứng hiện có chỉ ra cùng một hướng. Một hệ thống viết kế hoạch nội dung, kịch bản video ngắn và caption hiệu quả cho thương hiệu F&B Việt Nam nên là **một workflow cố định do code điều phối**: lập kế hoạch trước rồi mới viết, mỗi bước xuất JSON theo schema, có cổng kiểm tra tất định giữa các bước, và chỉ dùng tối đa một vòng tự sửa có giới hạn. Không nên dùng một "đội agent" tự trò chuyện với nhau. Anthropic, OpenAI và LangChain đều khuyên dùng workflow khi các bước đã biết trước. Các nghiên cứu lập dàn ý trước (Re3, DOC) ghi nhận mức tăng tuyệt đối từ 14% đến 28% về độ mạch lạc do người chấm. Phân tích lỗi hệ đa agent cho thấy lợi ích của chúng so với một agent đơn "thường rất nhỏ". Về tri thức, dữ kiện cứng (giá, món, địa chỉ, giờ mở cửa, khuyến mãi) phải nằm trong bảng Postgres có kiểu dữ liệu và được đối chiếu chính xác bằng code sau khi sinh. Lý do: bộ kiểm tra dựa trên LLM bỏ sót 40–70% điểm không nhất quán, và fine-tuning học dữ kiện mới rất kém. Giọng thương hiệu nên lưu dưới dạng mô tả có cấu trúc kèm vài mẫu viết, giống cách Jasper, HubSpot và Typeface làm. Về đánh giá, LLM-as-judge chỉ đạt khoảng 73% đồng thuận với người trên văn sáng tạo và yếu hơn nữa với ngôn ngữ ít tài nguyên. Vì vậy chuỗi kiểm tra của dự án (schema → luật cứng → đối chiếu dữ kiện → tone tùy chọn) là đúng hướng, nhưng bước tone phải là các tiêu chí nhị phân hẹp, được hiệu chỉnh theo nhãn của một marketer người Việt. Với dự án này, kiến trúc khuyến nghị gồm năm phần: (1) DAG job `plan_draft → [duyệt] → script_write ×N → caption_write ∥ edit_spec_write`, mỗi job là một hàng pg-boss idempotent; (2) bảng `knowledge_items` có cột `scope_level`, giải quyết kế thừa System → Industry → Sub-industry → Brand trước khi sinh; (3) bảng lưu provenance cho từng lần sinh; (4) prompt và playbook có phiên bản bất biến cùng nhãn `production`/`staging`; (5) bộ golden brief chặn mọi thay đổi trước khi lên production. Tiền chỉ trừ khi artifact đã qua toàn bộ chuỗi kiểm tra.

> **Quy ước đọc báo cáo.** Mỗi đoạn tách hai loại nội dung. **Bằng chứng** là những gì nguồn trích dẫn nói, có link inline. **Suy luận** là đề xuất của báo cáo này cho dự án, được ghi rõ bằng nhãn *"Suy luận:"* hoặc nằm trong phần kiến trúc khuyến nghị (mục 6). Toàn bộ mục 6 là suy luận: nó được xây trên bằng chứng ở các mục 1–5 nhưng chưa được kiểm chứng trực tiếp trên sản phẩm F&B Việt Nam nào.

## 1. Workflow lập kế hoạch trước rồi mới viết đánh bại agent tự trị và đa agent

### Các nhà cung cấp mô hình cùng khuyên một điều: các bước đã biết thì dùng workflow

Anthropic phân biệt **workflow**, tức LLM và công cụ được điều phối qua đường code định sẵn, với **agent**, nơi LLM tự quyết quy trình. Lời khuyên cốt lõi của họ là dùng giải pháp đơn giản nhất còn chạy được, và nên gọi API trực tiếp vì framework "có thể che khuất prompt và response" ([Anthropic](https://www.anthropic.com/engineering/building-effective-agents)). Đáng chú ý là ví dụ chuẩn của Anthropic cho prompt chaining chính là nội dung marketing: "viết copy marketing rồi dịch", hoặc "viết dàn ý, kiểm tra theo tiêu chí, rồi viết bài". Họ cũng mô tả **routing** (câu dễ cho Haiku, câu khó cho Sonnet), **parallelization** dạng chia phần, và **evaluator-optimizer**. Mẫu cuối chỉ nên dùng khi có tiêu chí đánh giá rõ ràng và việc lặp mang lại giá trị đo được. Tài liệu OpenAI Agents SDK viết rằng điều phối bằng code giúp tác vụ "tất định và dễ đoán hơn về tốc độ, chi phí và hiệu năng", còn điều phối bằng LLM hợp với tác vụ mở ([OpenAI Agents SDK](https://openai.github.io/openai-agents-python/multi_agent/)). LangGraph dùng cùng cách phân loại này ([LangGraph](https://docs.langchain.com/oss/python/langgraph/workflows-agents)).

*Suy luận:* chuỗi plan → script → caption → edit spec của dự án có các bước biết trước hoàn toàn. Không có bước nào cần agent tự trị, trừ khi sau này thêm bước nghiên cứu trend có công cụ tìm kiếm. Những gì LangGraph cung cấp (persistence, interrupt, human-in-the-loop) thì pg-boss cộng Postgres đã có sẵn. Lời khuyên "dùng API trực tiếp" của Anthropic ủng hộ việc không đưa framework agent vào stack NestJS.

### Dàn ý càng chi tiết, nội dung càng mạch lạc và càng dễ điều khiển

Bằng chứng mạnh nhất về chất lượng sáng tác đến từ sinh nội dung phân cấp. **Re3** đi qua các bước plan → draft (đưa lại plan vào mỗi prompt) → rerank → edit. So với sinh trực tiếp cùng độ dài, người chấm đánh giá Re3 **+14% tuyệt đối về độ mạch lạc cốt truyện và +20% về bám sát tiền đề** ([arXiv 2210.06774](https://arxiv.org/abs/2210.06774)). **DOC** dồn thêm phần sáng tạo vào giai đoạn lập dàn ý và vượt Re3 thêm **+22,5% mạch lạc, +28,2% bám dàn ý, +20,7% thú vị**. Người dùng cũng thấy DOC "dễ điều khiển hơn nhiều" ([arXiv 2212.10077](https://arxiv.org/abs/2212.10077)). Dramatron của DeepMind sinh kịch bản theo tầng: tiêu đề → nhân vật → beat → bối cảnh → thoại. Nó được 15 nhà biên kịch chuyên nghiệp thử nghiệm, nhưng kết quả chỉ là định tính ([arXiv 2209.14958](https://arxiv.org/abs/2209.14958)).

Cần nói rõ giới hạn: các con số trên đo trên truyện dài hàng nghìn từ, sinh bằng mô hình thời GPT-3. *Suy luận:* kịch bản 15–90 giây quá ngắn nên lợi ích mạch lạc *bên trong* một kịch bản sẽ nhỏ hơn. Lợi ích lớn nằm ở **tầng kế hoạch**: các bài trong tuần không lặp nhau, phủ đủ trụ cột nội dung, và giữ nhất quán giữa các bài. Vì vậy `plan_draft` nên xuất brief chi tiết cho từng bài (trụ cột, góc hook, định dạng, CTA, dữ kiện cần dùng, nền tảng), để `script_write` trở thành việc điền slot theo brief. Đó chính là ý tưởng của DOC ở quy mô nhỏ. Kế hoạch cũng là điểm duyệt rẻ nhất: khách duyệt plan trước rồi mới tốn token cho kịch bản.

### Đa agent tốn 15 lần token và làm vỡ giọng thương hiệu

Hệ nghiên cứu đa agent của Anthropic vượt agent đơn **90,2%**, nhưng tốn khoảng **15 lần token** so với chat. Chính Anthropic nói kiểu hệ này không hợp với tác vụ cần ngữ cảnh chung và có nhiều phụ thuộc chéo ([Anthropic](https://www.anthropic.com/engineering/multi-agent-research-system)). Cognition nêu nguyên tắc "hành động mang quyết định ngầm, quyết định xung đột dẫn đến kết quả tệ". Ví dụ của họ là các subagent song song tạo ra những mảnh ghép lệch phong cách nhau ([Cognition](https://cognition.com/blog/dont-build-multi-agents)). Nghiên cứu MAST phân tích hơn 1.600 trace của 7 framework đa agent, tìm ra 14 kiểu lỗi và kết luận lợi ích so với agent đơn "thường rất nhỏ" ([arXiv 2503.13657](https://arxiv.org/abs/2503.13657)). Pipeline thực tế cho video mạng xã hội cũng đi theo dạng dây chuyền có cổng duyệt. Ví dụ, HubSpot Media dùng Claude chọn khoảnh khắc để cắt clip và producer duyệt từng clip ([Descript](https://www.descript.com/blog/article/ai-video-workflow-hubspot-media)).

*Suy luận:* giọng thương hiệu và sự nhất quán giữa các bài chính là loại "quyết định ngầm" mà Cognition cảnh báo. Fan-out `script_write` theo từng bài vẫn an toàn với điều kiện plan đã chốt các quyết định chung và mỗi worker nhận **cùng một ngữ cảnh đầy đủ** (hồ sơ brand, plan đã duyệt, brief của các bài cùng tuần). Mô hình nhập vai "agent chiến lược nói chuyện với agent copywriter" không có bằng chứng ủng hộ. Các vai đó nên được hiện thực thành các prompt tuần tự trong chuỗi.

### Tự phê bình giúp về văn phong nhưng không đáng tin khi kiểm tra tính đúng

Self-Refine (một mô hình tự sinh, tự góp ý, tự sửa) ghi nhận **khoảng +20% tuyệt đối trung bình trên 7 tác vụ** ([arXiv 2303.17651](https://arxiv.org/abs/2303.17651)). Ngược lại, Huang và cộng sự (ICLR 2024) chỉ ra rằng tự sửa *nội tại*, khi không có tín hiệu bên ngoài, thường làm suy luận kém đi, vì mô hình đánh giá sai đúng/sai ([arXiv 2310.01798](https://arxiv.org/abs/2310.01798)). LLM còn ưu ái văn bản do chính nó viết ([arXiv 2404.13076](https://arxiv.org/abs/2404.13076v1)). *Suy luận:* nếu dùng vòng critic, nên dùng rubric cụ thể, chuyển tối đa tiêu chí sang kiểm tra bằng code (đó chính là "phản hồi bên ngoài"), giới hạn 1–2 vòng, giữ bản gốc, và chọn bản tốt nhất theo điểm chứ không mặc định lấy bản mới nhất.

## 2. Dữ kiện nằm trong bảng, giọng nằm trong mô tả, kế thừa được giải quyết trước khi sinh

### Các sản phẩm thương mại đều tách tri thức thương hiệu thành năm loại đối tượng

Jasper chia Brand IQ thành Brand Voice, Visual Guidelines, Style Guide, Knowledge và Product IQ ([Jasper](https://www.jasper.ai/brand-iq)). Tại mỗi thời điểm chỉ một style guide được kích hoạt, và chỉ Admin hoặc Manager được sửa luật ([Jasper Help](https://help.jasper.ai/hc/en-us/articles/25925092890011-Style-Guide)). HubSpot lưu brand voice thành các trường có cấu trúc: tối đa 4 đặc điểm tone, sứ mệnh, từ cần tránh, mẫu viết gắn nhãn loại nội dung và đối tượng. HubSpot cho phép **ghi đè tone theo kênh**, nhưng không hỗ trợ tiếng Việt ([HubSpot KB](https://knowledge.hubspot.com/branding/set-up-brand-voice-using-ai)). Typeface là tiền lệ gần nhất với thiết kế phân tầng của dự án. Tính năng "Brand Linting" của họ kiểm tra luật trích xuất ra xem có trùng lặp, mâu thuẫn hay tham chiếu gãy không. "Hierarchy Resolution" dựng cây tổ tiên, giải quyết kế thừa luật và đưa xung đột lên cho người duyệt. Khi thực thi, hệ thống **nêu tên luật đã kích hoạt và lý do** ([Typeface](https://www.typeface.ai/product/brand-agent)). Copy.ai cuối cùng lưu brand voice thành văn bản thường trong Infobase để workflow tham chiếu ([Copy.ai support](https://support.copy.ai/en/articles/8872169-how-do-i-add-brand-voice-to-my-workflows)).

Không sản phẩm nào kể trên công bố một **tầng ngành** dùng chung giữa các tenant. Tất cả đều xoay quanh brand. *Suy luận:* tầng Industry/Sub-industry của dự án là lợi thế khác biệt thật sự, nhưng cũng là phần không có tiền lệ công khai để chép. Cách xưng hô tiếng Việt (bạn/mình/quý khách/các bác) cần là một trường có cấu trúc riêng, không nên để chìm trong đoạn mô tả giọng.

### Fine-tuning học dữ kiện kém và RAG vẫn bịa, nên phải đối chiếu bằng code

Ovadia và cộng sự (EMNLP 2024) cho thấy **RAG luôn vượt fine-tuning không giám sát** trong việc nạp tri thức, kể cả tri thức hoàn toàn mới ([arXiv 2312.05934](https://arxiv.org/abs/2312.05934)). Nhưng RAG không phải thuốc tiên. Các công cụ pháp lý thương mại dùng RAG vẫn sai **hơn 17%** (Lexis+ AI) đến **hơn 34%** (Westlaw) số lần ([Stanford HAI](https://hai.stanford.edu/news/ai-trial-legal-models-hallucinate-1-out-6-or-more-benchmarking-queries)). Anthropic khuyên rằng nếu kho tri thức **dưới khoảng 200.000 token**, hãy bỏ qua RAG và đưa toàn bộ vào prompt cùng prompt caching. Cách này giảm độ trễ hơn 2 lần và giảm chi phí tới 90% ([Anthropic Contextual Retrieval](https://www.anthropic.com/news/contextual-retrieval)). Kiểm tra nhất quán bằng LLM bị lệch rõ rệt: nó bắt được hơn 95% trường hợp nhất quán nhưng **chỉ 30–60% trường hợp không nhất quán** ([Eugene Yan](https://eugeneyan.com/writing/llm-evaluators/)).

*Suy luận:* tri thức của một quán F&B Việt (menu, câu chuyện, chi nhánh, chính sách) gần như chắc chắn nhỏ hơn nhiều so với 200k token. Giai đoạn đầu **không cần pgvector**: chỉ cần inject có chọn lọc cộng caching. Dữ kiện cứng phải nằm trong bảng có kiểu (`menu_items`, `locations`, `promotions`). Chỉ những thực thể mà brief tham chiếu mới được đưa vào prompt dưới dạng JSON gọn. Sau khi sinh, bước "brand fact match" trích mọi giá, số điện thoại, địa chỉ, ngày tháng, tên món bằng regex hoặc từ điển rồi so khớp chính xác với DB. Không hỏi LLM "nội dung này có đúng không".

### Phân tầng là metadata cộng logic giải quyết, không phải tính năng có sẵn

Trong Postgres, mẫu chuẩn cho multi-tenant là thêm cột `brand_id` vào mọi hàng, bật RLS **và vẫn ghi predicate tenant tường minh trong truy vấn**, vì service role và chủ bảng có thể bỏ qua RLS ([Supabase](https://supabase.com/docs/guides/database/row-level-security); [Render](https://render.com/articles/multi-tenant-rag-postgresql-pgvector)). Nếu sau này dùng vector, pgvector 0.8 có iterative scan để tránh mất recall khi lọc. Trước 0.8, với HNSW mặc định và bộ lọc khớp 10% số hàng, trung bình chỉ còn khoảng 4 kết quả ([PostgreSQL.org](https://www.postgresql.org/about/news/pgvector-0.8.0-released-2952/)). GraphRAG đầy đủ rất tốn kém. LazyGraphRAG giảm chi phí index về mức của vector RAG ([Microsoft Research](https://www.microsoft.com/en-us/research/blog/lazygraphrag/)).

*Suy luận:* thiết kế phân tầng nên có hai cơ chế khác nhau. **Luật và thiết lập** có `key` và lấy bản cụ thể nhất (brand > sub-industry > industry > system) bằng `DISTINCT ON (key) … ORDER BY specificity DESC`. Riêng luật cấm (banned terms, claims policy) nên **cộng dồn** chứ không ghi đè, để brand không thể tắt luật pháp lý của tầng system. **Tài liệu tự do** thì lấy hợp của các tầng. Các hàng dùng chung của tầng ngành cần policy cho mọi tenant đọc nhưng chỉ admin được ghi. Quan hệ brand → món → chi nhánh → khuyến mãi qua khóa ngoại đã cho đủ lợi ích "graph", nên GraphRAG là thừa.

### Ngữ cảnh là ngân sách chú ý, nên phần ổn định đặt trước để cache

Anthropic mô tả ngữ cảnh là "nguồn lực hữu hạn với lợi ích biên giảm dần" và có hiện tượng "context rot". Họ khuyên dùng tập token nhỏ nhất nhưng giàu tín hiệu nhất, ưu tiên vài ví dụ chuẩn đa dạng hơn danh sách luật dài, và viết system prompt ở "độ cao vừa phải" ([Anthropic](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)). Khối `search_result` của Claude mang `source` ID và trả về citation trỏ về nguồn. Lưu ý là nếu prompt yêu cầu chỉ xuất JSON thì có thể ít hoặc không có citation ([Claude Docs](https://platform.claude.com/docs/en/build-with-claude/search-results)). Langfuse và LangSmith đều gắn phiên bản prompt vào trace để phân tích theo phiên bản ([Langfuse](https://langfuse.com/docs/prompt-management/get-started)).

## 3. Kiểm tra theo lớp, rẻ và chắc trước, LLM judge chỉ dùng để phân loại

### Structured output đảm bảo đúng định dạng, không đảm bảo đúng nội dung

Ở chế độ strict, OpenAI đạt **100%** tuân thủ schema phức tạp, so với **dưới 40%** của gpt-4-0613 ([OpenAI](https://openai.com/index/introducing-structured-outputs-in-the-api/)). Anthropic cũng dùng constrained decoding qua `output_config.format` hoặc `strict: true` và nói "không cần retry vì vi phạm schema". Tuy vậy Anthropic **không hỗ trợ** `minLength`, `minimum`, `oneOf` hay schema đệ quy. SDK chuyển các ràng buộc này vào mô tả và kiểm tra cục bộ sau khi nhận kết quả. Đổi format còn làm mất hiệu lực prompt cache ([Anthropic docs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs)). Vẫn có các ca lỗi: model từ chối trả lời, JSON bị cắt khi chạm `max_tokens`, và giá trị sai dù cấu trúc đúng ([OpenAI](https://openai.com/index/introducing-structured-outputs-in-the-api/)). Định dạng bó buộc cũng có thể làm giảm khả năng suy luận ([arXiv 2408.02442](https://arxiv.org/abs/2408.02442)). Hamel Husain khuyên dùng assertion bằng code ở mọi chỗ có thể, và chỉ thêm LLM judge sau khi phân tích lỗi cho thấy cần thiết ([hamel.dev](https://hamel.dev/blog/posts/llm-judge/)).

*Suy luận:* chuỗi kiểm tra hiện tại của dự án khớp với bằng chứng, chỉ cần bổ sung bốn điểm. Thứ nhất, giới hạn độ dài và số hashtag theo kênh phải kiểm trong code, vì schema không mang được ràng buộc độ dài. Thứ hai, trước khi so từ cấm phải chuẩn hóa Unicode NFC và xử lý dấu tiếng Việt. Thứ ba, đặt một trường `rationale` ở đầu schema để giảm thiệt hại do định dạng bó buộc. Thứ tư, phân biệt rõ ba kiểu lỗi kỹ thuật (refusal, truncation, schema) với lỗi nội dung (luật cứng, sai dữ kiện), vì chúng có chiến lược retry khác nhau.

### LLM judge yếu với văn sáng tạo và yếu hơn nữa với tiếng Việt

Trên chat tổng quát, GPT-4 đồng thuận với người **85%** (người với người là 81%). Nhưng judge có thiên lệch vị trí, thích câu trả lời dài dòng (các mô hình cũ chọn bản độn chữ hơn 90% số lần) và tự ưu ái bản thân ([arXiv 2306.05685](https://arxiv.org/abs/2306.05685); [Eugene Yan](https://eugeneyan.com/writing/llm-evaluators/)). Với văn sáng tạo, judge zero-shot tốt nhất chỉ khớp người chấm **73%** trên LitBench ([arXiv 2507.00769](https://arxiv.org/abs/2507.00769)). Với ngôn ngữ ít tài nguyên, độ nhất quán của judge giảm mạnh và mô hình lớn hơn cũng không khắc phục được ([arXiv 2505.12201](https://arxiv.org/abs/2505.12201)). Phương pháp mà giới thực hành hội tụ về gồm: tiêu chí **nhị phân pass/fail** kèm lời phê; **một chuyên gia chính** làm chuẩn thay vì một hội đồng; lặp prompt judge cho tới khi khớp chuyên gia (Honeycomb vượt 90% sau 3 vòng); báo cáo TPR/TNR thay cho tỉ lệ đồng thuận thô; cần khoảng 100 ví dụ cho mỗi kiểu lỗi, dưới 60 thì khoảng tin cậy quá rộng ([hamel.dev](https://hamel.dev/blog/posts/llm-judge/)). Tiêu chí của người chấm cũng tự thay đổi khi họ xem output, nên rubric cần được lặp lại ([arXiv 2404.12272](https://arxiv.org/abs/2404.12272)).

*Suy luận:* bước "tone" tùy chọn không nên chấm "chất lượng" tổng thể. Nó nên là một tập check nhị phân hẹp, chẳng hạn "hook 3 giây đầu có nêu món/đề xuất", "xưng hô đúng hồ sơ brand", "không giọng quảng cáo phóng đại". Mỗi check được hiệu chỉnh theo nhãn của một marketer F&B người Việt. Judge nên thuộc họ mô hình khác với generator. Khi so sánh sáng tạo (ví dụ chọn 1 trong 3 hook), nên dùng so sánh cặp và đảo vị trí. Điểm judge chỉ dùng để phân loại và phát hiện hồi quy, không phải sự thật về chất lượng.

### Golden set chặn mọi thay đổi prompt trước khi lên production

Hamel khuyên bắt đầu với khoảng **30 ví dụ**, cấu trúc theo tính năng × kịch bản × persona, rồi bổ sung cho tới khi không còn kiểu lỗi mới. Dev và test mỗi bên cần 30–50 ví dụ pass và 30–50 ví dụ fail ([hamel.dev](https://hamel.dev/blog/posts/llm-judge/)). promptfoo có GitHub Action chạy so sánh trước/sau trên PR chạm vào `prompts/` ([promptfoo](https://www.promptfoo.dev/docs/integrations/github-action/)). Langfuse có datasets lấy từ trace, experiments, annotation queues và action làm fail PR khi điểm vượt ngưỡng, và có thể self-host ([Langfuse](https://langfuse.com/docs/evaluation/overview)). Ở chiều ngược lại, các bộ tối ưu prompt tự động (GEPA, MIPROv2, OPRO, TextGrad) có kết quả benchmark tốt nhưng dễ overfit. Có trường hợp TextGrad đạt 96% trên validation nhưng chỉ 69% trên test ([arXiv 2605.21318](https://arxiv.org/pdf/2605.21318)), và OPRO thường cao hơn 5–20% trên tập train so với test ([arXiv 2309.03409](https://arxiv.org/pdf/2309.03409)). Chúng cần một metric tự động đáng tin, mà đó lại là thứ khó nhất với văn marketing sáng tạo.

## 4. Học từ chỉ số qua "bài học" có phiên bản, không qua fine-tuning

CIPHER (NeurIPS 2024) học sở thích ngầm từ các lần người dùng sửa output. Một LLM suy ra sở thích dạng văn bản cho từng ngữ cảnh, truy hồi sở thích của các ngữ cảnh tương tự rồi đưa vào prompt, không cần fine-tuning. Phương pháp này đạt chi phí sửa (edit distance) thấp nhất, nhưng người dùng trong thí nghiệm là giả lập ([arXiv 2404.15269](https://arxiv.org/pdf/2404.15269)). Reflexion lưu phản tư vào bộ nhớ cho lần thử sau ([arXiv 2303.11366](https://arxiv.org/abs/2303.11366)). Khi thử nghiệm biến thể, Thompson sampling theo lô của Yahoo vượt mô hình test-rồi-triển-khai **3,69% click**, còn giai đoạn test cố định tiêu tới 24,36% lượt hiển thị ([arXiv 1908.06256](https://arxiv.org/abs/1908.06256v1)). Chartbeat dùng phần thưởng kết hợp CTR với mức độ tương tác thật để tránh clickbait ([Chartbeat](https://help.chartbeat.com/hc/en-us/articles/360050302434-Thompson-Sampling-Methodology)). Nhìn trộm kết quả A/B sau mỗi quan sát đẩy tỉ lệ dương tính giả lên **26,1%** ở ngưỡng danh nghĩa 5% ([Evan Miller](https://www.evanmiller.org/how-not-to-run-an-ab-test.html)).

Tín hiệu nền tảng cũng quan trọng. Instagram nêu ba tín hiệu hàng đầu là **thời gian xem, lượt thích trên reach và lượt gửi trên reach** ([Instagram Creators](https://creators.instagram.com/blog/the-latest-with-instagram?)). Hướng dẫn F&B của TikTok khuyên tối ưu cho bình luận, chia sẻ và xem hết video, đồng thời theo dõi kết quả kinh doanh như mã khuyến mãi ([TikTok for Business](https://ads.tiktok.com/business/en-SG/guides/food-advertising-guide)).

*Suy luận:* một quán cà phê chỉ đăng 3–10 video mỗi tháng, mẫu quá nhỏ để kết luận riêng cho từng brand. Vòng học nên gộp dữ liệu **giữa các brand cùng sub-industry** theo thuộc tính nội dung (loại hook, trụ cột, độ dài, khung giờ đăng), chuẩn hóa theo trung vị của chính brand đó để khử ảnh hưởng của số follower, và ghi lại trạng thái boost/trả phí như biến hiệp. Nhờ vậy tầng Sub-industry của knowledge base có thêm vai trò thứ hai: nơi lưu "bài học ngành" học được từ dữ liệu gộp. Tín hiệu người dùng (chấp nhận nguyên bản / sửa rồi chấp nhận / tạo lại / từ chối, edit distance, thời gian duyệt) có sẵn ngay và dày hơn nhiều so với chỉ số mạng xã hội, nên là nguồn học đầu tiên. Có một bẫy riêng của mô hình credit: nếu "tạo lại" bị tính tiền thì tín hiệu này bị nhiễu bởi việc khách ngại trả tiền, nên phải ghi ý định tạo lại tách khỏi sự kiện billing.

## 5. Định tuyến mô hình và cache cắt phần lớn chi phí của job hàng tuần

FrugalGPT dùng cascade nhiều mô hình để đạt chất lượng ngang GPT-4 với **chi phí thấp hơn tới 98%** ([arXiv 2305.05176](https://arxiv.org/abs/2305.05176)). RouteLLM giảm chi phí "hơn 2 lần trong một số trường hợp" mà không giảm chất lượng ([arXiv 2406.18665](https://arxiv.org/abs/2406.18665)). Theo tài liệu hiện hành, prompt caching của Anthropic tính cache read **0,1× giá input** theo mặc định và **0,05× với Opus 5.5 / Sonnet 5.5**. Ghi cache 5 phút tốn 1,25×. Độ dài tối thiểu để cache là 512 token trên các mô hình hiện tại, và **các hệ số này cộng dồn được với chiết khấu Batch API** ([Claude docs](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)). Mức chiết khấu batch cụ thể chưa được kiểm chứng trong ghi chú nghiên cứu. Anthropic cũng ghi nhận lượng token giải thích 80% phương sai hiệu năng trên BrowseComp ([Anthropic](https://www.anthropic.com/engineering/multi-agent-research-system)), nghĩa là chi tiêu luôn có xu hướng phình ra nếu không có trần.

*Suy luận:* phân tầng mô hình theo job như sau. `plan_draft` và judge dùng mô hình mạnh, vì quyết định ở tầng plan lan xuống mọi bài. `script_write` dùng mô hình tầm trung. `caption_write`, biến thể theo nền tảng và hashtag dùng mô hình nhỏ. Cascade (thử mô hình rẻ, leo thang khi validator fail) tận dụng chính các cổng kiểm tra tất định sẵn có. Tiền tố ổn định (system prompt → tầng ngành → hồ sơ brand → plan đã duyệt) đặt đầu prompt để mọi job `script_write` của cùng một plan đều trúng cache. Một ràng buộc vận hành đáng chú ý: TTL cache mặc định chỉ 5 phút và đổi format output làm mất cache, nên fan-out N kịch bản của một plan nên được đẩy vào queue sát nhau. Job sinh plan hàng tuần không cần độ trễ thấp, nên đi qua Batch API. Thao tác "tạo lại bài này" thì gọi đồng bộ.

## 6. Bài học từ sản phẩm thật, nghề video ngắn và luật quảng cáo Việt Nam

### Sản phẩm thương mại làm ý tưởng rồi mới mở rộng, và hầu như không có "trí tuệ lịch"

Hootsuite OwlyWriter đi theo luồng chủ đề → danh sách ý tưởng → chọn → viết bài, có ý tưởng theo ngày lễ ([Hootsuite](https://www.hootsuite.com/platform/owly-writer-ai)). Buffer nói thẳng rằng đăng bài, lên lịch và lập kế hoạch của họ "không dùng AI" ([Buffer](https://buffer.com/resources/ai-social-media-content-creation/)). TikTok Symphony có bộ điều khiển kịch bản phong phú nhất: **tone, phong cách kịch bản, góc nhìn (POV), ngôn ngữ, ngành, template có sẵn**, sinh dựa trên insight từ nội dung TikTok đang trend ([TikTok Ads Help](https://ads.tiktok.com/help/article/how-to-generate-scripts-with-symphony-creative-studio)). Video của Symphony tự động gắn nhãn "AI-generated" ([TikTok Business](https://ads.tiktok.com/business/en-US/blog/symphony-creative-studio)). Opus Clip chấm Virality Score 0–99, **bắt đầu từ hook** ([Opus Clip Help](https://help.opus.pro/docs/article/virality-score)). Predis và Ocoya chỉ cần một câu mô tả doanh nghiệp để dựng brand kit. Một reviewer nhận xét giọng thương hiệu cảm xúc hoặc rất riêng "thường cần người chỉnh thêm" ([Lilach Bullock](https://www.lilachbullock.com/predis-ai-alternatives/)). Không sản phẩm nào công bố kết quả độc lập về hiệu quả nội dung do AI sinh.

*Suy luận:* cân bằng trụ cột, đỉnh doanh số và mùa lễ hầu như không có đối thủ nào làm bằng AI. Phần này hoàn toàn có thể mã hóa thành playbook dữ liệu, và đó là chỗ dự án tạo khác biệt. Bộ trường brief nên lấy Symphony làm chuẩn tối thiểu.

### Nghề video ngắn: nêu đề xuất trong 3 giây và 80/20 giá trị so với khuyến mãi

TikTok khuyên giới thiệu đề xuất nội dung trong 3 giây đầu. Theo TikTok, **hơn 63% video có CTR cao nhất làm nổi bật thông điệp hoặc sản phẩm trong 3 giây đầu**, nhưng con số này được dẫn qua nguồn thứ cấp ([Marketing Brew](https://www.marketingbrew.com/stories/2023/12/18/pay-attention-to-me-report-shares-brand-tips-for-catching-users-interest-on-tiktok)). Hướng dẫn F&B của TikTok liệt kê các yếu tố sau ([TikTok for Business](https://ads.tiktok.com/business/en-SG/guides/food-advertising-guide); [bản tiếng Việt](https://ads.tiktok.com/business/vi/guides/food-advertising-guide)):

| Nhóm | Khuyến nghị |
|---|---|
| Mở đầu | Hook trong 3 giây đầu |
| Kêu gọi | **CTA rõ trong mọi video** |
| Tỉ lệ nội dung | **80% giá trị/giải trí/giáo dục, 20% khuyến mãi** |
| Lịch đăng | Đăng trước đỉnh doanh số (tiệm bánh đăng thứ Năm/Sáu cho cuối tuần) |
| Chuỗi | Series định kỳ |
| Định dạng | Recipe reveal (nguyên liệu trước, món hoàn thành sau), hậu trường, kể chuyện nguồn gốc món, giáo dục, bắt trend, theo mùa, UGC |
| Quảng cáo | Cấu trúc vấn đề → sản phẩm là giải pháp |

Mẹo thực hành phổ biến là viết khoảng 3 hook cho mỗi video và dùng chữ trên màn hình vì nhiều người xem tắt tiếng ([Opus](https://www.opus.pro/blog/tiktok-hook-formulas)). Các con số kiểu "80–90% giữ chân qua 3 giây" **không truy được về nguồn gốc**, nên không đưa vào luật. Instagram phạt nội dung đăng lại có watermark ([Instagram Creators](https://creators.instagram.com/blog/the-latest-with-instagram?)). YouTube Shorts đã cho phép tới 3 phút nhưng không có hướng dẫn chính thức về hook ([Descript](https://www.descript.com/blog/article/how-long-can-youtube-shorts-be)).

Tại Việt Nam, TikTok cho biết có khoảng **70 triệu người dùng hàng tháng** (số liệu của công ty) ([Tuoi Tre News](https://news.tuoitre.vn/tiktok-tops-460-million-monthly-active-users-in-southeast-asia-with-70-million-in-vietnam-103251029162827365.htm)). Năm 2025 có hơn **9,3 triệu bài về ẩm thực**, và nội dung review món, review quán là xu hướng dẫn đầu ([Đại biểu Nhân dân](https://daibieunhandan.vn/am-thuc-viet-nam-tren-tiktok-ket-noi-tu-khong-gian-so-ra-doi-thuc-10431774.html)). Đỉnh mua sắm Tết rơi vào **2–4 tuần trước Tết** ([Silverpush](https://cdn.silverpush.co/vietnam-tet-brand-growth-playbook.pdf)).

### Luật Quảng cáo 75/2025/QH15 biến nhãn quảng cáo thành luật cứng

Luật có hiệu lực từ **01/01/2026**. Quảng cáo phải phân biệt rõ với nội dung thường bằng nhãn, ký hiệu, âm thanh hoặc thiết kế. Người dùng mạng xã hội phải gắn dấu hiệu cho nội dung quảng cáo hoặc tài trợ ([Tilleke & Gibbins](https://www.tilleke.com/insights/vietnam-amends-key-aspects-of-advertising-law)). Luật lập vai trò "người chuyển tải sản phẩm quảng cáo" (KOL/KOC), yêu cầu thông tin chính xác và không phóng đại, chỉ quảng cáo sản phẩm đã xác minh hoặc đã dùng, và gỡ trong 24 giờ khi có yêu cầu ([LuatVietnam](https://luatvietnam.vn/linh-vuc-khac/kols-quang-cao-san-pham-can-luu-y-04-quy-dinh-moi-tu-01-01-2026-883-106335-article.html)). Nghị định 134/2026/NĐ-CP (hiệu lực 9/4/2026) quy định chi tiết, nhưng nội dung chưa được truy xuất ([Andersen Vietnam](https://vn.andersen.com/wp-content/uploads/2026/01/Laws-That-Entered-into-Force-as-of-1-January-2026.pdf)). Hiện **chưa rõ** quán tự đăng khuyến mãi trên kênh của mình có phải gắn nhãn như bài của KOL hay không. Điểm này cần ý kiến pháp lý trước khi hard-code luật.

## 7. Kiến trúc khuyến nghị cho dự án (toàn bộ là suy luận)

> **Lưu ý:** mục 8 sửa và mở rộng mục này sau khi đối chiếu với tài liệu Content OS V3: thêm job khai thác, chiến lược và kho idea; thêm trạng thái `needs_input`; thêm loại tri thức, nhân vật, nguồn lực và chiều loại kênh. Chỗ nào mâu thuẫn thì theo mục 8.

### Pipeline job: một DAG bốn loại job với điểm duyệt ở tầng plan

```
brief (người dùng/brand) ──► plan_draft ──► [người duyệt plan, sửa slot] ──► fan-out
                                                                       │
                                     ┌─────────────────────────────────┤ (mỗi post 1 job)
                                     ▼                                 ▼
                              script_write (post i)            script_write (post j) ...
                                     │
                    ┌────────────────┴────────────────┐
                    ▼                                 ▼
             caption_write (post i)          edit_spec_write (post i)
```

Mỗi job pg-boss mang `job_run_id` idempotent. Job đi qua các trạng thái `queued → assembling_context → generating → checking → (retry_internal | needs_review | ready) → committed`, sau đó người dùng chuyển sang `approved | edited_approved | rejected | regenerated`. Bên trong mỗi job:

1. **Assemble context.** Gọi resolver tầng tri thức, sinh ra `context_snapshot` bất biến có hash.
2. **Generate.** Gọi model theo route của job, dùng structured output, với `rationale` là trường đầu tiên trong schema.
3. **Check chain.** (a) schema và lỗi kỹ thuật: refusal, truncation; (b) luật cứng: độ dài và hashtag theo kênh, từ cấm sau chuẩn hóa NFC, CTA bắt buộc, nhãn quảng cáo khi `is_sponsored`/KOL, tổng thời lượng các beat; (c) brand fact match: trích giá, món, địa chỉ, giờ, ngày khuyến mãi và hotline rồi so khớp chính xác với snapshot dữ kiện; (d) tone tùy chọn: check nhị phân bằng judge khác họ mô hình.
4. **Retry nội bộ.** Lỗi (a) hoặc (b) thì sinh lại kèm danh sách vi phạm cụ thể làm phản hồi bên ngoài, tối đa 2 lần, có thể leo thang lên mô hình mạnh hơn. Lỗi (c) thì sinh lại kèm dữ kiện đúng. Hết lượt retry thì chuyển `needs_review` hoặc `failed`.
5. **Commit.** Ghi artifact, ghi `credit_ledger` với khóa idempotent `job_run_id`. Chỉ tại bước này mới trừ credit. Refusal, truncation, validator fail và hết retry đều **không** tạo dòng trừ tiền.

`script_write` sinh 3 hook ứng viên, chọn bằng so sánh cặp có đảo vị trí hoặc để người dùng chọn. Kịch bản theo khung `[0–3s HOOK: hình + chữ trên màn hình + câu nói nêu món/đề xuất] → [beats 2–4s, mỗi beat một shot] → [bằng chứng/phản ứng] → [CTA cụ thể + địa điểm/ưu đãi] → [kết vòng lặp]`. `edit_spec_write` biến các beat thành shot list có thời lượng, chữ trên màn hình, gợi ý âm thanh, cờ nhãn quảng cáo, và ghi chú "xuất không watermark". `caption_write` và `edit_spec_write` chạy song song vì cả hai chỉ phụ thuộc kịch bản đã commit. Khi giá trong DB thay đổi, bảng provenance cho phép tìm các bản nháp chưa đăng có dùng dữ kiện cũ để đánh dấu cần sinh lại.

### Lắp ráp ngữ cảnh: tám khối theo thứ tự ổn định giảm dần, mỗi khối có trần token

| Thứ tự | Khối | Nguồn | Cache | Trần gợi ý (minh họa, không có nguồn) |
|---|---|---|---|---|
| 1 | System prompt của job | `prompt_versions` (label production) | Có | — |
| 2 | Tầng System + Industry + Sub-industry: luật pháp lý, claims policy, lịch mùa vụ, bài học ngành | `knowledge_items` đã resolve | Có | ~1,5k |
| 3 | Hồ sơ brand: tone ≤4 đặc điểm, xưng hô, từ cấm/thay thế, 2–4 mẫu viết đúng kênh | brand layer | Có (theo brand) | ~2k |
| 4 | Playbook: khung (PAS, recipe reveal...), công thức hook, pillar ratio | `playbook_versions` | Có | ~1k |
| 5 | Plan đã duyệt + brief các bài cùng tuần (cho script/caption) | artifact `plan_draft` | Có (theo plan) | ~1,5k |
| 6 | Dữ kiện có cấu trúc của thực thể được brief tham chiếu (JSON) | `menu_items`, `locations`, `promotions` | Không | ~1k |
| 7 | Bài học brand (CIPHER-style) | `lessons` active | Không | ~0,5k |
| 8 | Brief của bài hiện tại + slot cần điền | job payload | Không | — |

Resolver chạy trước khi gọi model. Luật có `key` lấy bản cụ thể nhất. Luật cấm và luật pháp lý cộng dồn và không cho tầng dưới tắt. Xung đột (ví dụ brand cho phép emoji nhưng sub-industry cấm) được ghi vào `context_snapshot.conflicts` và hiển thị cho admin, theo cách Typeface làm. Giai đoạn đầu chưa cần pgvector. Chỉ bật khi một brand có tài liệu tự do vượt khoảng 50–100k token hoặc khi cần truy hồi kho bài cũ.

### Bảng dữ liệu cốt lõi

| Nhóm | Bảng | Cột chính |
|---|---|---|
| Phân loại | `industries`, `sub_industries` | id, parent, code, tên |
| Tri thức | `knowledge_items` | id, scope_level (system/industry/sub_industry/brand/location/campaign), scope_id, kind (rule/fact/voice/example/doc/calendar/lesson), key, payload jsonb, merge_policy (override/additive/locked), priority, version, status, valid_from/to, created_by |
| Dữ kiện cứng | `menu_items`, `locations`, `promotions`, `brand_profiles` | giá, tên chuẩn + alias, giờ, hotline, ngày hiệu lực; brand_profile có pronoun_style, tone_traits[], banned_terms[] |
| Playbook | `playbooks`, `playbook_versions` | scope (system/industry/sub/brand), job_type, framework slots jsonb, hook_formulas, pillar_ratios, calendar_rules (promo ≤20%, đăng trước đỉnh, arc Tết bắt đầu trước 2–4 tuần), schema_version |
| Prompt | `prompts`, `prompt_versions`, `prompt_labels` | phiên bản bất biến; label production/staging/canary trỏ tới version; ai promote, khi nào |
| Routing | `model_routes` | job_type, tier, model chính, model leo thang, max_retries, budget_tokens |
| Job & artifact | `job_runs`, `artifacts` | job_type, parent_run_id, prompt_version_id, playbook_version_id, model, context_snapshot_hash, status, tokens in/out/cached, cost; artifact content jsonb, schema_version |
| Kiểm tra | `check_results` | job_run_id, attempt, layer (schema/hard_rule/fact/tone), rule_id, pass, detail |
| Provenance | `generation_context_items` | job_run_id, knowledge_item_id, item_version, scope_level, role (injected/cited), rank |
| Billing | `credit_ledger` | brand_id, job_run_id (unique), amount, reason; chỉ ghi khi commit |
| Phản hồi | `feedback_events` | artifact_id, action (approve/edit/regenerate/reject), edit_distance, reason_tags[], time_to_approve; regenerate ghi tách khỏi billing |
| Hiệu quả | `post_metrics` | artifact_id, platform, posted_at, boosted, views, watch_time, shares/sends, comments, saves, mã KM; baseline_ratio so với trung vị brand |
| Học | `lessons` | scope (brand/sub_industry), text, evidence_count, effect_size, source_query, version, status (draft/eval_passed/active/retired) |
| Đánh giá | `eval_sets`, `eval_cases`, `eval_runs`, `eval_labels` | brief + snapshot dữ kiện cố định; split (fewshot/dev/test); nhãn chuyên gia pass/fail + lời phê; điểm theo check, TPR/TNR |

### Màn hình admin

Hệ thống cần chín màn hình admin. **Knowledge Studio** sửa `knowledge_items` theo tầng và có nút "xem ngữ cảnh đã resolve cho brand X / job Y", hiển thị luật nào đến từ tầng nào và xung đột nào đang tồn tại. **Brand Linting** báo luật trùng, mâu thuẫn hoặc tham chiếu món không tồn tại. **Playbook Editor** sửa slot, công thức hook, tỉ lệ trụ cột và luật lịch theo phiên bản, có diff giữa các phiên bản. **Prompt Registry** quản lý version bất biến, label và nút promote. Nút promote chỉ bật khi eval run gần nhất đạt ngưỡng. **Model Routing** chỉnh `model_routes` và xem chi phí theo job type. **Job Inspector** cho mỗi `job_run` hiển thị snapshot ngữ cảnh, prompt version, các attempt, kết quả từng lớp kiểm tra, token, cache hit và billing. **Review Queue** cho chuyên gia chấm pass/fail kèm lời phê, nhận cả mẫu 5–10% output tự duyệt. **Eval Dashboard** so sánh hai version trên golden set theo từng check và hiển thị TPR/TNR của judge. **Lessons Console** duyệt bài học do hệ thống đề xuất, kèm số bằng chứng, trước khi kích hoạt.

### Quy trình đánh giá

Quy trình chạy theo vòng khép kín. Đầu tiên, dựng golden set khoảng 30 brief rồi mở rộng lên 50–150, phủ các sub-industry (cà phê, trà sữa, nhà hàng, tiệm bánh, quán nhậu), các kênh, các mục tiêu (khai trương, món mới, khuyến mãi, giờ thấp điểm, Tết) và các ca biên (rượu bia, dị ứng, menu thiếu giá, khuyến mãi dày đặc giá). Mỗi case giữ snapshot dữ kiện riêng để kết quả lặp lại được. Tiếp theo, một marketer F&B người Việt làm chuyên gia chính, chấm pass/fail kèm lời phê, và tiêu chí được lặp lại khi họ phát hiện kiểu lỗi mới. Error analysis xếp nguyên nhân lỗi theo tần suất. Lỗi nào sửa được bằng code thì chuyển thành luật cứng trước khi nghĩ tới judge. Judge chỉ được đưa vào chuỗi kiểm tra khi TPR/TNR trên tập test đạt ngưỡng đã chốt. Mọi thay đổi prompt, playbook, model route hay lesson đều phải qua eval run trên golden set trước khi đổi label sang production. Có thể chạy trong CI bằng promptfoo, hoặc self-host Langfuse nếu muốn có annotation queue sẵn. Sau khi lên production, theo dõi hàng tuần theo prompt version và kênh các chỉ số: tỉ lệ duyệt, tỉ lệ sửa, edit distance trung vị (tính theo âm tiết cho tiếng Việt), tỉ lệ tạo lại, lý do từ chối, và tỉ lệ fail ở từng lớp kiểm tra.

### Lộ trình triển khai theo giai đoạn

| Giai đoạn | Phạm vi | Điều kiện để sang giai đoạn sau |
|---|---|---|
| **P0 – Nền móng** | DAG 4 job; structured output; luật cứng + fact match tất định; `credit_ledger` chỉ ghi khi commit; `job_runs` lưu prompt_version và token; tri thức inject toàn bộ cộng caching; 1 playbook F&B hệ thống | Fact match bắt 100% lỗi giá/địa chỉ cài sẵn trong golden set; không có job fail nào bị trừ tiền |
| **P1 – Phân tầng & phiên bản** | `knowledge_items` 4 tầng + resolver + linting; prompt/playbook registry có label; Knowledge Studio, Job Inspector; provenance | Admin xem được ngữ cảnh resolve; rollback prompt trong một thao tác |
| **P2 – Đánh giá** | Golden set, Review Queue, eval gate trong CI; judge tone nhị phân dùng mô hình khác họ, hiệu chỉnh TPR/TNR; chọn 3 hook bằng so sánh cặp | Judge đạt ngưỡng trên tập test; mọi promote đều qua gate |
| **P3 – Tối ưu chi phí** | Model routing theo job, cascade leo thang khi validator fail; Batch API cho plan tuần; đo cache hit | Chi phí/job giảm, tỉ lệ duyệt trên golden set không giảm |
| **P4 – Vòng học** | `feedback_events` → lessons theo brand (CIPHER-style); `post_metrics` gộp theo sub-industry → lessons ngành; lesson phải qua eval gate; thử hook/format bằng Thompson sampling theo lô | Edit distance trung vị giảm theo thời gian; lesson có evidence_count đủ ngưỡng |
| **P5 – Đa ngành** | Thêm industry/sub-industry mới chủ yếu bằng dữ liệu (playbook, luật, lịch), không đổi code; tối ưu prompt tự động (GEPA/DSPy) chỉ cho tác vụ con có metric rõ như trích brief hay phân loại mục tiêu | Ngành mới có golden set riêng trước khi mở bán |

## 8. Bổ sung: đối chiếu với tài liệu Content OS V3

> **Dành cho agent thực hiện.** Mục này sửa và mở rộng mục 7 ở năm điểm. Chỗ nào mâu thuẫn với mục 7 thì theo mục 8. Đây vẫn là thiết kế, chưa có dòng code nào. Đọc hết mục 8 trước khi bắt đầu, và đọc tài liệu nguồn khi cần chi tiết nội dung.

### 8.1 Nguồn và tình trạng

- **File nguồn:** `reports/sources/Linh_Ly_AI_Content_Operating_System_V3.pdf` (15 trang, bản V3 ngày 11/12/2026). Tài liệu gồm 8 module: Master Workflow, Brand & Concept Discovery, Content Strategy, Script Framework, Content Mindset, Quality Control, Brand Voice & Reference, Feedback & Optimization. Hai mục cuối là IX (hệ thống tài liệu vận hành) và X (các module còn thiếu).
- **Tình trạng:** tài liệu tự ghi là bản tổng hợp đề xuất, "chưa được Linh duyệt toàn bộ". Vì vậy mọi mục nạp từ tài liệu này phải vào ở trạng thái `draft`, gắn nhãn `staging`, và chỉ chuyển sang `production` sau khi tác giả duyệt từng module (tài liệu có sẵn checklist duyệt ở mục XI).
- **Đối tượng gốc:** tài liệu viết cho cả thương hiệu cá nhân (THCN) và thương hiệu doanh nghiệp, nhưng ví dụ và công thức kịch bản thiên về THCN. Dự án phục vụ quán F&B, nên phải lọc theo loại kênh (xem 8.7).
- **Vì sao khớp:** mục IX của tài liệu chia tri thức làm ba tầng: hệ thống dùng chung, dữ liệu riêng từng project, vận hành hằng ngày. Ba tầng này ứng đúng với tầng System/Industry, tầng Brand và nhóm bảng job/artifact của mục 7. Luồng feedback ở module 08 (sửa → đúc kết quy chuẩn → người có thẩm quyền xác nhận → áp dụng) cũng chính là luồng `lessons` có duyệt.

### 8.2 Năm thay đổi so với mục 7

| # | Thay đổi | Lý do (từ tài liệu) | Ảnh hưởng |
|---|---|---|---|
| 1 | Thêm 3 job ở đầu chuỗi: `discovery`, `strategy_draft`, `idea_bank` | Master Workflow có 18 bước, trong đó khai thác và chiến lược đi trước plan. Mục 7 bắt đầu thẳng từ `plan_draft` | DAG, UI chat, bảng mới |
| 2 | Job được dừng ở trạng thái `needs_input` để hỏi người dùng | "AI không tự bịa chất liệu khi chưa đủ dữ liệu"; công thức Storytelling và Case Study cần trải nghiệm thật | Máy trạng thái job, billing, chat |
| 3 | Thêm loại tri thức: `question_set`, `script_template`, `rubric`, `exemplar`, `principle`, `concept_pattern` | Module 02, 04, 05, 06, 07 không phải dữ kiện hay luật đơn giản | Enum `kind`, schema payload, resolver |
| 4 | Thêm thực thể `personas`, `brand_resources`, `brand_materials` | Giọng văn gắn với người xuất hiện; concept phải dựa trên bối cảnh, đạo cụ, nguồn lực thật | Bảng mới, khối ngữ cảnh mới |
| 5 | Thêm chiều `channel_type` (personal / business) | Bộ công thức của THCN và doanh nghiệp khác nhau; chiều này độc lập với ngành | Cột lọc trên `knowledge_items`, resolver |

### 8.3 Thay đổi 1: DAG mở rộng

```
discovery ──► strategy_draft ──► [duyệt chiến lược] ──► idea_bank ──► [chọn idea]
                                                                         │
                                                                         ▼
                                     plan_draft ──► [duyệt plan] ──► fan-out mỗi bài
                                                                         │
                                                                         ▼
                                                          script_write (bài i)
                                                       (có thể dừng needs_input)
                                                                         │
                                                       ┌─────────────────┴─────────────┐
                                                       ▼                               ▼
                                              caption_write (bài i)        edit_spec_write (bài i)

(P4) performance_review ──► đề xuất sửa strategy / idea bank, qua duyệt
```

Mỗi bước dưới đây ghi rõ đầu vào, đầu ra, kiểm tra, cổng duyệt và tri thức dùng. Tên trường là đề xuất; agent được đổi tên cho khớp convention của codebase nhưng phải giữ nghĩa.

**`discovery`: khai thác thương hiệu.** Đây không phải một lần sinh nội dung, mà là một phiên hỏi đáp trong chat.
- Đầu vào: các `question_set` đang hiệu lực (module 02 phần A–D), hồ sơ hiện có của brand.
- Cách chạy: code tính danh sách trường bắt buộc còn trống, theo thứ tự `ask_order`. Hỏi **từng câu một** và không hỏi lại trường đã có (luật trong module 01 và Feedback Log module 08). Sau mỗi câu trả lời, một lần gọi model nhỏ (`profile_extract`) tách câu trả lời thành trường có cấu trúc. Người dùng xem lại và sửa được.
- Đầu ra: cập nhật `brand_profiles`, `personas`, `brand_resources`, `brand_materials`; kèm điểm đầy đủ `discovery_completeness` (0–1) theo nhóm A (mong muốn, chất liệu), B (USP), C (nguồn lực quay), D (người xem, thị trường).
- Cổng: `strategy_draft` chỉ chạy khi mọi trường bắt buộc của nhóm B và C đã có. Nguyên tắc của tài liệu: nguồn lực quay là "bước bắt buộc trước khi đề xuất Concept".
- Credit: đề xuất miễn phí (câu hỏi mở 8.11).

**`strategy_draft`: chiến lược kênh.**
- Đầu vào: hồ sơ đã khai thác, `concept_pattern`, các `principle` của module 05, nghiên cứu đối thủ do người dùng cung cấp (nếu có).
- Đầu ra (artifact, lưu thành một phiên bản trong `strategy_versions`):
  - `goal`: mục tiêu kênh.
  - `keywins[]`: mỗi Keywin gồm `{text, brand_strength_ref, audience_interest, market_gap}`. Đây là công thức "thế mạnh thương hiệu + mối quan tâm khán giả + khoảng trống thị trường".
  - `memory_point`: điểm nhớ.
  - `grid_domain[]` và `grid_interest[]`: hai lưới, mỗi lưới 8–15 nhánh quanh ô trung tâm.
  - `pillars[]`: tuyến nội dung, mỗi tuyến `{name, ratio}`.
  - `concept`: gồm `{persona_id, setting_resource_id, action, prop_resource_ids[], interaction, sustainability_note}`.
  - `formats[]`, `audience` (mục tiêu / ngoài mục tiêu / khách hàng thực tế).
- Kiểm tra bằng code:
  - Mọi `*_ref` và `*_id` phải trỏ tới bản ghi có thật. Concept chỉ được dùng bối cảnh và đạo cụ đã khai báo, đúng nguyên tắc "không nghĩ Concept trước rồi bắt nhân vật thích nghi".
  - Tổng `ratio` của pillars bằng 100.
  - Tuyến khuyến mãi không vượt trần cho phép trong playbook.
- Kiểm tra bằng judge (nhị phân): Keywin có khác USP không, có đúng mối quan tâm khán giả không.
- Cổng: người dùng duyệt chiến lược. Bản được duyệt thành `active`; mọi job sau đều tham chiếu `strategy_version_id`.

**`idea_bank`: kho ý tưởng.**
- Đầu vào: chiến lược đang hiệu lực, hai lưới.
- Cách chạy: code sinh các cặp (nhánh lĩnh vực × nhánh quan tâm) thành Topic. Model sinh khoảng 5–6 góc cho mỗi Topic được chọn.
- Đầu ra, mỗi idea là một dòng `idea_bank_items`:
  - `topic`, `angle`, `pillar`.
  - `template_code`: một trong 7 công thức.
  - `key_message`: **đúng một** Key chính.
  - `required_materials[]`: chất liệu thật cần có.
  - `feasibility`: khả thi với nguồn lực hiện có hay không.
- Kiểm tra: bộ "Kiểm tra Idea" của module 03 (6 câu) thành rubric `idea_qc`. Code kiểm phần cấu trúc: có đúng một `key_message`, pillar tồn tại, `template_code` hợp lệ và được phép với `channel_type` của brand. Judge kiểm phần còn lại.
- Cổng: người dùng gắn sao, loại hoặc giữ idea. Không bắt duyệt cả kho.

**`plan_draft`: thay đổi so với mục 7.** Plan chọn bài **từ idea đã gắn sao hoặc còn mới trong kho**, không tự nghĩ chủ đề. Phân bổ theo `pillars[].ratio`. Mỗi bài trong plan mang `idea_id`. Nếu kho không đủ idea, job trả `needs_input` với gợi ý chạy thêm `idea_bank`, không tự bịa.

**`script_write`: thay đổi so với mục 7.**
- Mỗi bài bắt buộc có `template_code` và `persona_id`.
- Trước khi sinh, code đối chiếu các beat `required` của template với chất liệu đã có. Thiếu thì chuyển `needs_input` (8.4).
- Artifact kịch bản thêm hai trường:
  - `key_message`: phải trùng với idea.
  - `material_refs[]`: id của các `brand_materials` được dùng.
- Khung beat lấy từ template, không cố định như mục 7. Công thức chung của module 04 là Hook → giới thiệu → Body → giải quyết điều Hook đặt ra → Ending.

**`caption_write` và `edit_spec_write`:** giữ như mục 7. Riêng `edit_spec_write` đọc thêm `brand_resources` (thiết bị, người quay, người dựng) để shot list khả thi, theo tiêu chí "có khả thi khi đi quay không".

**`performance_review` (đưa vào P4):** gom `post_metrics` theo pillar, template và Keywin. Kết quả là đề xuất sửa chiến lược hoặc kho idea, đi qua duyệt như một bài học. Nguyên tắc của tài liệu: không kết luận nguyên nhân viral hay flop chỉ dựa vào lượt xem.

### 8.4 Thay đổi 2: trạng thái `needs_input`

Máy trạng thái job mới (thay cho mục 7):

```
queued → assembling_context → [preflight] ─┬─► generating → checking → (retry_internal | needs_review | ready) → committed
                                           │
                                           └─► needs_input ⇄ waiting_user ─► (resume) assembling_context
                                                     │
                                                     └─► (hết hạn / người dùng huỷ) cancelled_no_charge
```

Quy tắc:
1. **Preflight bằng code, trước khi gọi model sinh.** So các ô bắt buộc của template và các trường bắt buộc của job với ngữ cảnh đã resolve. Thiếu thì sang `needs_input`, kèm danh sách `missing[]`. Mỗi phần tử trỏ tới một câu hỏi cụ thể trong `question_set` hoặc `script_template.elicitation`.
2. **Model cũng được báo thiếu.** Schema đầu ra có trường `insufficient_material: {missing[], reason}`. Nếu model điền trường này, job sang `needs_input` chứ không tính là fail, và không retry.
3. **Hỏi từng câu.** Không gửi một danh sách 9 câu cùng lúc. Lấy câu đầu tiên theo `ask_order`, chờ trả lời rồi hỏi câu kế. Câu trả lời đã có ở bất kỳ đâu trong hồ sơ thì không hỏi lại.
4. **Lưu câu trả lời ở tầng brand, không lưu trong job.** Câu chuyện, thành tích, quan điểm vào `brand_materials` (có `persona_id`) để dùng lại cho bài khác. Job chỉ giữ tham chiếu.
5. **Resume giữ nguyên `job_run_id`.** Ngữ cảnh được lắp lại (snapshot mới, hash mới); các attempt cũ vẫn còn trong `check_results`.
6. **Billing:** không trừ credit trong `needs_input` và `waiting_user`. Hết hạn chờ (đề xuất 7 ngày, cấu hình trong `model_routes` hoặc playbook) thì sang `cancelled_no_charge`.
7. **Giao diện:** câu hỏi xuất hiện trong chat như tin nhắn của "Đội marketing" và tạo một việc trong "Cần bạn làm". Theo quy tắc chung của sản phẩm: xưng "bạn", tiếng Việt, không nhắc đến AI hay hệ thống nội bộ.
8. **Luật chống bịa (kiểm tra bằng code, lớp hard rule):** với template có `needs_real_material = true` (Personal Storytelling, Case Study, Opinion, Real-time Sharing), `material_refs[]` phải khác rỗng và mọi id phải tồn tại, thuộc đúng brand. Con số thành tích trong kịch bản (lượt xem, doanh số, số năm) phải khớp với `brand_materials` hoặc dữ kiện cứng, dùng cùng cơ chế fact match của mục 7.

### 8.5 Thay đổi 3: các loại tri thức mới

Mở rộng enum `knowledge_items.kind` thành: `rule | fact | voice | example | doc | calendar | lesson | question_set | script_template | rubric | exemplar | principle | concept_pattern`. Mỗi `kind` có JSON schema riêng cho `payload`, kiểm bằng Zod ở `packages/shared`. Payload sai schema thì không được lưu.

**`question_set`** (từ module 02 và bộ câu hỏi của từng công thức ở module 04):
```json
{
  "code": "discovery.usp",
  "stage": "discovery",
  "group": "B",
  "questions": [
    {"id": "usp.product_main", "text": "Món chủ lực của quán là gì?", "fills": "brand_profiles.hero_items", "required": true, "ask_order": 1},
    {"id": "usp.diff", "text": "Món của quán khác chỗ khác ở đâu: công thức, nguyên liệu hay cách làm?", "fills": "brand_profiles.usp", "required": true, "ask_order": 2}
  ]
}
```
Câu hỏi gốc của tài liệu xưng hô theo kiểu THCN. Khi nạp cho kênh business phải viết lại lời hỏi theo giọng sản phẩm (xưng "bạn", nói về quán), giữ nguyên ý.

**`script_template`** (7 công thức của module 04):
```json
{
  "code": "personal_storytelling",
  "name": "Câu chuyện cá nhân",
  "channel_types": ["personal", "business"],
  "needs_real_material": true,
  "beats": [
    {"id": "conflict", "purpose": "Mở bằng mâu thuẫn", "required": true},
    {"id": "intro", "purpose": "Giới thiệu nhân vật ngay sau hook", "required": true},
    {"id": "context", "required": true}, {"id": "motive", "required": true},
    {"id": "development", "required": true}, {"id": "climax", "required": true},
    {"id": "result", "required": true}, {"id": "reflection", "required": false}
  ],
  "elicitation": ["story.when", "story.start", "story.feeling", "story.decision", "story.conflict", "story.handling", "story.moment", "story.result", "story.reflect"],
  "principles": ["Đào sâu cảm xúc và trải nghiệm thật", "Không cố tạo thất bại", "Không ép câu chuyện phải có bài học"],
  "duration_sec": [60, 90]
}
```
Sáu công thức còn lại (Case Study, Checklist, Tier List, Real-time Sharing, Opinion, Comparison) nạp cùng cấu trúc, lấy chuỗi beat và bộ câu hỏi nguyên văn ý từ trang 7–10 của tài liệu. Riêng Checklist có thêm `point_structure: ["what","why","how","example","when"]` cho mỗi luận điểm. Riêng Tier List có `ranking_owner: "persona"`: model chỉ đề xuất danh sách yếu tố, nhân vật tự xếp hạng. Nghĩa là các hạng S–D phải đến từ người dùng qua `needs_input`, model không tự gán.

**`rubric`** (module 06 và bộ "Kiểm tra Idea" của module 03): mỗi tiêu chí là một mục có `check_type`. Bảng dưới phân 14 tiêu chí của module 06 vào các lớp kiểm tra của mục 7. Đây là đề xuất; chuyên gia gán nhãn có quyền đổi.

| Tiêu chí (module 06) | `check_type` | Cách kiểm |
|---|---|---|
| Idea có được khán giả quan tâm | judge | Nhị phân, ở `idea_qc` (kiểm một lần ở tầng idea, không lặp ở kịch bản) |
| Hook tạo lý do xem tiếp | judge | Nhị phân, dùng trong so sánh cặp 3 hook |
| Đúng một Key chính | code + judge | Code: `key_message` có và trùng idea. Judge: body không mở thêm thông điệp thứ hai |
| Body bám sát Hook | judge | Nhị phân: Flow có giải quyết điều Hook đặt ra |
| Các đoạn liên kết logic | judge | Nhị phân |
| Phân bổ ý chính, ý phụ hợp lý | judge | Nhị phân |
| Nhận định có lý do | judge | Theo chuỗi WHAT–WHY–HOW–EXAMPLE–RESULT: không thiếu mắt xích cần thiết |
| Giải pháp có cách làm và ví dụ | judge | Như trên |
| Không lặp, không lê thê | code + judge | Code: trùng n-gram giữa các beat, thời lượng ước tính. Judge: phần còn lại |
| Đúng giọng nhân vật | code + judge | Code: xưng hô và lời chào theo `personas`, từ cấm. Judge: cảm xúc, "không lên lớp" |
| Thông tin, trải nghiệm xác thực | code | Fact match + `material_refs` (8.4, quy tắc 8) |
| Xem xong nhớ được gì | judge | Nhị phân: nêu được một điều duy nhất khán giả nhớ |
| Khả thi khi đi quay | code + judge | Code: mọi bối cảnh và đạo cụ trong shot có trong `brand_resources`. Judge: độ khó diễn xuất so với kỹ năng đã khai |
| Đúng thời lượng | code | Tổng thời lượng beat nằm trong `duration_sec` của template hoặc yêu cầu bài |

**`exemplar`** (thư viện case ở module 07):
```json
{
  "template_code": "case_study",
  "learning": "Tìm Keywin",
  "before": "kịch bản gốc",
  "after": "kịch bản sau feedback",
  "reason": "lý do chỉnh sửa",
  "source": {"doc": "content_os_v3", "case": "Bami Bread – Khách Tây"},
  "consent": "pending",
  "split": "fewshot"
}
```
Tài liệu khuyên lưu cả bản gốc, bản sau feedback và lý do sửa. Đây là dạng dữ liệu tốt nhất cho cả few-shot lẫn golden set. Trường `split` (`fewshot | dev | test`) bắt buộc, và một exemplar không được vừa làm few-shot vừa nằm trong tập test. Exemplar có `consent` khác `granted` thì không được đưa vào ngữ cảnh của brand khác.

**`principle`** (module 05, tư duy ưu tiên, nguyên tắc từng công thức):
```json
{"text": "Một video chỉ cần khán giả nhớ một điều chính.", "author_opinion": false, "weight": "high", "becomes_check": "rubric.script_qc.one_key"}
```
Nguyên tắc nào đã có tiêu chí kiểm tương ứng thì ghi `becomes_check` để tránh nhắc hai lần trong prompt. Quan điểm cá nhân, như bảng ưu tiên "S: Flow nội dung | D: Hook, Edit", ghi `author_opinion: true`, `merge_policy: override`, trọng số thấp để brand ghi đè được. Không đặt các quan điểm này là `locked`.

**`concept_pattern`** (công thức Concept ở module 02 phần C): `{slots: ["persona","setting","action","prop","interaction","resources"], rule: "slot phải trỏ tới bản ghi thật"}`. Ví dụ trong tài liệu (ôm gấu bông nói chuyện) là exemplar của tầng brand Linh Lý, không phải mẫu hệ thống.

### 8.6 Thay đổi 4: nhân vật, nguồn lực, chất liệu

Bảng mới (bổ sung vào bảng "Bảng dữ liệu cốt lõi" ở mục 7):

| Bảng | Cột chính | Ghi chú |
|---|---|---|
| `personas` | brand_id, name, role (owner/staff/customer/mascot/voiceover), on_camera, consent_on_camera, self_pronoun, audience_address, greetings[], voice_traits[], strengths[], weaknesses[], skills {speaking, acting, self_shoot, edit} | Giọng Linh Lý ("tui", "các bác", "Hello các bác") là một persona của brand Linh Lý |
| `brand_resources` | brand_id, kind (spot/equipment/prop/helper/time_slot/budget/archive), name, payload jsonb, active | Từ module 02 phần C |
| `brand_materials` | brand_id, persona_id?, kind (story/case/opinion/achievement/review/complaint), content jsonb, numbers jsonb, source (chat/upload/admin), confirmed_by_user, used_in_artifacts[] | Chất liệu thật; điểm yếu và lời chê cũng là chất liệu (module 05 nguyên tắc 07) |
| `strategies`, `strategy_versions` | brand_id, version, content jsonb (8.3), status (draft/active/archived), approved_by, approved_at | Mỗi job từ idea_bank trở đi lưu `strategy_version_id` |
| `idea_bank_items` | strategy_version_id, topic, angle, pillar, template_code, key_message, required_materials[], feasibility, status (new/starred/used/rejected), used_in_post_id | |

Thứ tự resolve giọng văn: System → Industry → Sub-industry → Brand → **Persona**. Persona ghi đè brand ở xưng hô, lời chào và đặc điểm giọng. Luật `locked` (pháp lý, từ cấm) vẫn không ghi đè được. Bảng tám khối ngữ cảnh ở mục 7 thêm một khối:

| Thứ tự | Khối | Nguồn | Cache |
|---|---|---|---|
| 3b | Persona + nguồn lực + chiến lược đang hiệu lực (Keywin, điểm nhớ, pillar, concept) | `personas`, `brand_resources`, `strategy_versions` | Có (theo brand + strategy version) |
| 6b | Chất liệu thật được bài tham chiếu | `brand_materials` theo `required_materials` của idea | Không |

### 8.7 Thay đổi 5: chiều loại kênh

- Thêm `brands.channel_type` (enum `personal | business`). Nếu sau này một brand có nhiều tài khoản khác loại, chuyển cột này sang bảng tài khoản mạng xã hội.
- Thêm `knowledge_items.applies_to_channel_types text[]`. Giá trị `null` nghĩa là áp dụng cho mọi loại.
- Resolver lọc theo `channel_type` **trước** khi gộp tầng. Đây là một bộ lọc, không phải tầng mới: thứ tự System → Industry → Sub-industry → Brand giữ nguyên.
- Gợi ý ánh xạ 7 công thức. Cần chuyên gia xác nhận trước khi đặt cứng:

| Công thức | personal | business (quán F&B) |
|---|---|---|
| Personal Storytelling | có | có, nếu có persona chủ hoặc nhân viên và đã có chất liệu |
| Case Study | có | có (case của quán: món mới, khách đặc biệt, sự cố đã xử lý) |
| Checklist | có | có |
| Tier List | có | tắt mặc định, admin bật theo brand |
| Real-time Sharing | có | tắt mặc định |
| Opinion | có | có, nếu persona chủ quán đồng ý nêu quan điểm |
| Comparison | có | có |

### 8.8 Ánh xạ tài liệu sang dữ liệu và cách nạp

| Phần tài liệu | `kind` | Tầng | `channel_type` | Ghi chú khi nạp |
|---|---|---|---|---|
| 01 Master Workflow, bảng phối hợp Linh–AI | — (không phải knowledge) | — | — | Chuyển thành DAG 8.3 và các cổng duyệt; không nạp vào prompt |
| 01 Ghi chú "không bỏ duyệt, không hỏi lại, không bịa" | `rule` | System | null | `locked`; cài thành logic 8.4 |
| 02 Phần A–D | `question_set` | System | A: personal; B, C, D: null | Viết lại lời hỏi cho business |
| 02 Công thức Concept | `concept_pattern` | System | null | Ví dụ gấu bông vào exemplar của brand Linh Lý |
| 03 Keywin, Plan sơ bộ, hai Lưới 9 ô, chuỗi Topic → Idea | `script_template` loại chiến lược, hoặc playbook của `strategy_draft` / `idea_bank` | System | null | Nhánh lưới là ví dụ minh họa, để làm giá trị mặc định có thể sửa |
| 03 Kiểm tra Idea | `rubric` (`idea_qc`) | System | null | |
| 04 Bảy công thức | `script_template` + `question_set` đi kèm | System | theo bảng 8.7 | |
| 05 Mười tám nguyên tắc | `principle` | System | các nguyên tắc 12, 14, 15: personal; còn lại null | |
| 05 Bảng ưu tiên S–D của Linh | `principle` | Brand Linh Lý (hoặc System với `author_opinion`) | personal | Không `locked` |
| 06 Logic Body và Checklist | `rubric` (`script_qc`) | System | null | Theo bảng 8.5 |
| 07 Brand Voice Linh Lý | `personas` | Brand Linh Lý | — | Không đưa lên System |
| 07 Thư viện case | `exemplar` | Brand Linh Lý; chỉ lên System khi đủ consent | — | Tài liệu chỉ có tên case, chưa có kịch bản: cần xin bản gốc và bản sau feedback |
| 08 Feedback Log | `lesson` | System (lỗi hệ thống) | null | Tài liệu đã tách "lỗi riêng" và "lỗi hệ thống", khớp với scope của `lessons` |
| IX Ba tầng tài liệu | — | — | — | Xác nhận thiết kế phân tầng, không nạp |
| X Module còn thiếu | — | — | — | Đưa vào backlog: Idea Evaluation → `idea_qc`; Concept Library → `concept_pattern` theo ngành; Production → `edit_spec_write`; Performance → `performance_review` |

> **Cập nhật 15/12/2026:** repo là công khai nên nội dung tài liệu không đưa vào repo dưới dạng YAML như đề xuất dưới đây. File nạp nằm trong `reports/sources/` (git bỏ qua) và nạp bằng lệnh import. Chi tiết và danh sách 52 mục ở `docs/ke-hoach-bo-nao.md` mục 4.

**Cách nạp:**
- Không nạp PDF nguyên khối, không cắt đoạn cho RAG.
- Viết tay hoặc bán tự động thành các file YAML trong repo, ví dụ `knowledge/system/content-os-v3/*.yaml`, mỗi mục có `source: {doc: "content_os_v3", page: N}` để truy ngược.
- Một lệnh seed (ví dụ `npm run knowledge:seed -w apps/api`) đọc YAML, kiểm schema Zod rồi ghi `knowledge_items` ở trạng thái `draft`.
- Thay đổi về sau đi qua Knowledge Studio và tạo phiên bản mới; file YAML chỉ dùng cho lần nạp đầu và cho bộ test.

### 8.9 Cập nhật lộ trình

| Giai đoạn | Bổ sung từ mục 8 |
|---|---|
| P0 | Trạng thái `needs_input` / `waiting_user` / `cancelled_no_charge` và luật billing tương ứng. Trường `insufficient_material` trong schema đầu ra. Luật chống bịa `material_refs`. Làm ở P0 vì nó đụng tới billing. |
| P1 | Enum `kind` mới và schema payload. Bảng `personas`, `brand_resources`, `brand_materials`. Cột `channel_type` và bộ lọc trong resolver. Nạp Content OS V3 ở trạng thái `draft`. |
| P1.5 (mới) | Job `discovery`, `strategy_draft`, `idea_bank`. Bảng `strategy_versions`, `idea_bank_items`. Giao diện hỏi từng câu trong chat, màn chiến lược và kho idea. `plan_draft` chuyển sang chọn từ kho idea. |
| P2 | Rubric `script_qc` và `idea_qc` thành tiêu chí judge, hiệu chỉnh bằng nhãn của tác giả tài liệu. Exemplar có consent vào golden set theo `split`. |
| P4 | `performance_review` và luồng Feedback Log → lesson có người xác nhận. |

### 8.10 Tiêu chí hoàn thành (kiểm được)

1. Một kịch bản Personal Storytelling không thể tới `ready` nếu `material_refs` rỗng. Test: brand không có `brand_materials` → job dừng ở `needs_input`, không có dòng `credit_ledger`.
2. Job ở `needs_input` quá hạn chuyển `cancelled_no_charge`, không trừ credit.
3. Phiên `discovery` không bao giờ hỏi một câu mà trường `fills` của nó đã có giá trị. Test bằng hồ sơ đã điền một nửa.
4. `strategy_draft` trượt kiểm tra khi concept tham chiếu đạo cụ hoặc bối cảnh không có trong `brand_resources`.
5. Với brand `business`, resolver không trả về template đã tắt cho loại kênh đó (Tier List, Real-time Sharing), trừ khi admin bật ở tầng brand.
6. Giọng của persona ghi đè giọng brand ở xưng hô. Luật `locked` vẫn thắng persona.
7. Mọi `knowledge_items` nạp từ Content OS V3 có `source.page` và ở trạng thái `draft` cho tới khi được duyệt.
8. Không exemplar nào vừa có `split = fewshot` vừa được dùng trong eval run trên tập `test`.
9. `plan_draft` không tạo bài nào thiếu `idea_id`.

### 8.11 Câu hỏi còn mở (cần chủ dự án trả lời trước khi làm phần tương ứng)

- `discovery`, `strategy_draft` và `idea_bank` có tính credit không, và tính bao nhiêu? Đề xuất: `discovery` miễn phí; hai job còn lại tính như `plan_draft`.
- Tác giả tài liệu có làm chuyên gia gán nhãn cho golden set và rubric không?
- Consent của các case có tên người thật (Bami Bread, Kim Ngân, Trọng Lân…), và có xin được kịch bản gốc cùng bản sau feedback không?
- Ánh xạ công thức cho kênh business ở bảng 8.7 cần chuyên gia xác nhận.
- Mỗi lần đổi chiến lược có bắt người dùng duyệt lại không, hay chỉ khi đổi Keywin hoặc concept?
- Hạn chờ `needs_input` là bao lâu (đề xuất 7 ngày)?

### 8.12 Không làm

- Không nạp PDF hoặc cả module thành một khối văn bản trong prompt.
- Không để model tự điền chất liệu thật: câu chuyện, thành tích, con số, quan điểm, thứ hạng Tier List.
- Không xếp giọng văn hay case của Linh Lý vào tầng System.
- Không dựng nhiều agent trò chuyện với nhau cho bước khai thác. `discovery` là code chọn câu hỏi, cộng một lần gọi model nhỏ để tách câu trả lời.
- Không lặp một tiêu chí ở cả prompt lẫn kiểm tra nếu đã có `becomes_check`. Nguyên tắc nằm ở prompt, còn tiêu chí đo được nằm ở chuỗi kiểm tra.


## Kết luận

Lợi thế cạnh tranh của dự án không nằm ở việc chọn mô hình hay framework agent nào, vì phần đó đối thủ nào cũng mua được. Nó nằm ở hai thứ mà các bằng chứng cho thấy sản phẩm thương mại hiện còn bỏ trống. Thứ nhất là **tầng ngành dùng chung được giải quyết tường minh**: không vendor nào công bố tầng này, trong khi Buffer thừa nhận phần lập kế hoạch của họ không dùng AI. Thứ hai là **cổng kiểm tra tất định gắn với dữ kiện thật của quán**, thứ mà một LLM judge không thể thay thế vì nó bỏ sót phần lớn lỗi không nhất quán. Mô hình credit "fail không tính tiền" vì thế không chỉ là chính sách giá. Nó tạo động lực kinh tế buộc chính dự án đầu tư vào kiểm tra rẻ và chắc ở đầu chuỗi, vì mỗi retry là chi phí dự án tự gánh.

Điều chưa biết lớn nhất là chất lượng sáng tạo tiếng Việt. Không có nghiên cứu nào đo LLM judge trên copy marketing tiếng Việt, đo lợi ích của dàn ý cho kịch bản ngắn, hay đo vòng học từ chỉ số mạng xã hội với lift thực tế. Vì vậy dự án nên coi tín hiệu duyệt/sửa của khách và nhãn của một chuyên gia người Việt là "sự thật nền" sớm nhất. Chỉ số TikTok/Reels nên được dùng như tín hiệu gộp theo ngành, có độ trễ và nhiều nhiễu. Hai điểm cần xác minh trước khi hard-code: định dạng nhãn quảng cáo theo Nghị định 134/2026, và việc quán tự đăng khuyến mãi trên kênh của mình có phải gắn nhãn hay không.
