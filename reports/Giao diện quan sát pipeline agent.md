# Gộp bản thiết kế và dòng chảy vào một màn hình

Câu trả lời ngắn: bạn không cần thêm trang mới. Hãy biến trang Bộ não thành **một sơ đồ quy trình cố định, vừa là bản thiết kế vừa là bảng điều khiển trực tiếp**. Mỗi nút là một bước trong DAG (plan_draft, cổng chủ quán duyệt kế hoạch, script_write, caption/edit_spec, gom bộ và trừ credit, cổng duyệt bộ nội dung). Công tắc **Thiết kế** cho biết bước đó đọc gì, làm gì, kiểm tra gì và rẽ nhánh thế nào. Công tắc **Đang chạy** phủ lên chính các nút ấy số bài đang nằm ở đó, tuổi của bài lâu nhất và đèn báo bất thường. Bấm vào một nút sẽ ra danh sách bài, bấm vào một bài sẽ ra dòng thời gian của bài đó. Các sản phẩm có tiếng đều đi theo hướng này: Airflow tách phần định nghĩa (Graph/Code/Versions) khỏi phần thực thi (Grid/Runs) và đóng dấu phiên bản lên từng lần chạy, Temporal và Dagster chỉ dùng màu cho trạng thái, Disco/Celonis vẽ "bản đồ quy trình" phủ tần suất và thời gian chờ, còn Prometheus/Grafana khuyên chỉ báo động khi triệu chứng chạm tới người dùng. Tuy vậy **không nhà cung cấp nào có sẵn một "DAG trực tiếp của mọi bài đang bay, kèm số đếm từng nút"**, nên phần này bạn phải tự dựng. Điểm nghẽn thật của dự án nằm ở dữ liệu chứ không ở giao diện. `job_runs` chỉ có `created_at`/`updated_at`, và ràng buộc unique `(idea_id, kind)` khiến mỗi lần chạy lại ghi đè lên dòng cũ. Pg-boss 10.3.3 chuyển job đã xong sang archive sau 12 giờ rồi xoá sau 7 ngày. Vì vậy, nếu chưa có bảng sự kiện chuyển trạng thái, bạn không trả lời được câu "tắc ở đâu, bao lâu". Thứ tự nên làm là: ghi sự kiện trước, dựng chế độ Đang chạy kèm một bộ luật cảnh báo có phân mức, rồi mới đến bản thiết kế sinh từ code và phần so sánh theo đợt phát hành kiến thức.

Về quy ước trong báo cáo: câu có trích nguồn là dữ kiện. Câu ghi "(từ mã nguồn)" là điều tôi đọc trực tiếp trong repo. Phần mở đầu bằng "Đề xuất" hoặc "Suy luận" là ý kiến của tôi, chưa được kiểm chứng. Bối cảnh kiến trúc pipeline đã có trong báo cáo trước (`reports/Hệ thống agent viết kịch bản.md`), báo cáo này không nhắc lại.

## Bốn họ công cụ, mỗi họ giải một câu hỏi khác nhau

Công cụ điều phối workflow trả lời câu "bài này đang ở bước nào, có ai đang xử lý không". **Temporal** gom các sự kiện thô thành "Event Group" theo một nguyên tắc rõ ràng: phải nắm được trạng thái của workflow mà không cần mở toàn bộ lịch sử. Họ có ba chế độ xem: Compact (chỉ thứ tự), Timeline (thời gian thật, cập nhật trực tiếp) và Full History. Việc đang chờ được vẽ bằng nét đứt chạy dần về phía trước, nét đứt đỏ nghĩa là đang thử lại, và **"màu chỉ dành cho trạng thái"** ([Temporal blog](https://temporal.io/blog/the-dark-magic-of-workflow-exploration)). Temporal cũng có sẵn một saved view tên "Task Failures", gắn cờ workflow sau 5 lần task lỗi liên tiếp, và tab Workers báo lỗi khi không còn worker nào nhận việc ([Temporal Web UI](https://docs.temporal.io/web-ui)). **Airflow 3** lấy Home làm trang mặc định, hiển thị sức khoẻ của scheduler, triggerer và cơ sở dữ liệu. Grid view xếp task thành hàng, các lần chạy thành cột, bấm vào ô để xem log hoặc đánh dấu/clear. Tab Versions (bản 3.4) so sánh hai phiên bản DAG và tách thay đổi ảnh hưởng thực thi khỏi thay đổi chỉ về metadata ([Airflow UI](https://airflow.apache.org/docs/apache-airflow/stable/ui.html)). **Dagster+** gộp kết quả chạy, độ tươi và các check thành một trạng thái sức khoẻ bốn mức, mức nặng nhất thắng. Đáng chú ý nhất là mức **Warning = "đã lỗi nhưng còn lượt tự thử lại"**, nằm giữa xanh và đỏ ([Dagster asset health](https://dagster.io/docs/guides/observe/asset-health-status)). **Prefect** có bộ trạng thái chi tiết nhất. Nó phân biệt Late (quá giờ mà chưa chạy, thường do không có worker), AwaitingConcurrencySlot, Paused (chờ người duyệt), và Crashed (hạ tầng) khác với Failed (code) ([Prefect States](https://www.prefect.io/docs/v3/concepts/states)). **Inngest** vẽ mỗi lần chạy thành biểu đồ thác nước. Thời gian xếp hàng tách riêng khỏi thời gian thực thi, vì "queue delay cao là dấu hiệu của lịch hoặc năng lực". Mỗi lần thử là một span có nhãn "Attempt N", còn bước chờ là thanh xám ghi rõ đang chờ cái gì và hạn chót ([Inngest Traces](https://www.inngest.com/docs/platform/monitor/traces)). **Trigger.dev** cho thao tác hàng loạt (huỷ/chạy lại theo bộ lọc) với bước xem trước và trang tiến độ có nút dừng ([Trigger.dev bulk actions](https://trigger.dev/blog/bulk-actions)).

Công cụ quan sát LLM trả lời câu "đầu ra có tốt không, và tệ đi từ khi nào". **LangSmith** có dashboard dựng sẵn với một biểu đồ "Run Types" thống kê các bước con trực tiếp của lần chạy gốc. Với DAG cố định, biểu đồ này chính là bảng theo từng bước. Cảnh báo của LangSmith tính theo cửa sổ 1–60 phút và mang nút **"View Runs"** dẫn thẳng tới những lần chạy đã kích hoạt nó ([LangSmith Dashboards](https://docs.langchain.com/langsmith/dashboards), [LangSmith Alerts](https://docs.langchain.com/langsmith/alerts)). **Langfuse** gắn nhãn di động lên phiên bản prompt: rollback chỉ là chuyển nhãn `production` về bản cũ. Mỗi phiên bản có tab Metrics so sánh độ trễ, token, chi phí và điểm, đúng thứ bạn cần để so tỉ lệ trượt kiểm tra trước và sau một đợt phát hành ([Langfuse version control](https://langfuse.com/docs/prompt-management/features/prompt-version-control), [Langfuse link to traces](https://langfuse.com/docs/prompt-management/features/link-to-traces)). **LangGraph Studio** là công cụ duy nhất có "đồ thị kèm trạng thái sống" cho từng thread. Trong đó, cổng duyệt chính là interrupt, và "từ chối có sửa" nghĩa là sửa đầu ra của một nút rồi fork từ checkpoint đó ([LangGraph time travel](https://docs.langchain.com/oss/python/langgraph/use-time-travel)). Về hàng đợi người duyệt, Braintrust (nguồn của nhà cung cấp) gợi ý trộn ba cách lấy mẫu: duyệt toàn bộ việc rủi ro cao, định tuyến theo điểm thấp, và lấy ngẫu nhiên 1–5% để bắt trôi chất lượng ([Braintrust manual review](https://www.braintrust.dev/articles/manual-review-workflows-ai-agent-traces)). Một nhận định quan trọng từ ghi chú: **không tài liệu nhà cung cấp nào mô tả hạn SLA hay chỉ số tuổi hàng đợi cho cổng duyệt của người**. Phần đó bạn phải tự thiết kế.

Process mining trả lời câu "thực tế bài đi đường nào và mất thời gian ở đâu". **Disco** vẽ đồ thị directly-follows. Chỉ số chính quyết định độ dày và màu cạnh, có thể chuyển giữa tần suất (tuyệt đối, theo case, số lần lặp tối đa) và thời gian (tổng, trung vị, trung bình, min, max) ([Fluxicon, Analyzing Process Maps](https://www.fluxicon.com/book/read/mapview/)). Fluxicon khuyên **xếp hạng điểm nghẽn theo tổng thời gian chứ không theo trung bình**, vì đường chậm mà ít bài đi qua thì ảnh hưởng nhỏ ([Fluxicon bottleneck 2025](https://fluxicon.com/blog/2025/10/analysis-tips-bottleneck-analysis/)). Celonis so dữ liệu thật với mô hình đích và có danh sách cho phép (allowlist) cho các lệch chuẩn đã chấp nhận ([Celonis community](https://community.celonis.com/product-updates/process-adherence-manager-deviation-allowlisting-added-2025-02-13-5108)). Van der Aalst cảnh báo đồ thị DFG "hay bị dùng và hay bị hiểu sai": các bước chạy song song sinh ra vòng lặp giả ([van der Aalst 2019](https://www.vdaalst.com/publications/p1101.pdf)). Cảnh báo này áp thẳng vào cặp caption_write + edit_spec_write của bạn. Bên lý thuyết dòng chảy, **biểu đồ Aging WIP của ActionableAgile** đặt cột là các bước và trục dọc là tuổi của từng việc đang làm, phủ thêm các vạch phân vị lấy từ việc đã xong để đọc mức rủi ro ([ActionableAgile Aging WIP](https://55degrees.atlassian.net/wiki/spaces/ActionableAgile/pages/386039901)).

SRE và dashboard vận hành trả lời câu "lúc nào phải gọi người". Bốn tín hiệu vàng là độ trễ, lưu lượng, lỗi và bão hoà. Trong đó **"lỗi ngầm"** (trả về thành công nhưng nội dung sai) cũng được tính là lỗi ([Google SRE book](https://sre.google/sre-book/monitoring-distributed-systems/)), tương ứng đúng với đầu ra LLM trượt hard_rule hay fact_match. Với hệ xử lý offline, Prometheus coi thời gian dữ liệu đi hết hệ thống là chỉ số chính, và chỉ báo động khi lỗi không thấy được mà nghiêm trọng, ví dụ "thiệt hại tài chính đáng kể" ([Prometheus alerting](https://prometheus.io/docs/practices/alerting/)). Datadog chia ba mức: ghi nhận, thông báo, gọi người ([Datadog Alerting 101](https://www.datadoghq.com/blog/monitoring-101-alerting/)). Grafana yêu cầu mỗi cảnh báo có lý do, runbook và đường dẫn xuống chi tiết, kèm pending period để tránh nhấp nháy ([Grafana alerting](https://grafana.com/docs/grafana/v12.4/alerting/guides/best-practices/)). Stephen Few định nghĩa dashboard là thông tin gói trong **một màn hình để theo dõi trong một cái liếc**, và lỗi đầu tiên trong danh sách của ông là tràn ra ngoài một màn hình ([UXmatters review](https://www.uxmatters.com/mt/archives/2007/04/book-review-information-dashboard-design.php)). Đèn andon trong sản xuất tinh gọn bật đỏ ngay tại trạm có sự cố và so kế hoạch với thực tế ([Lean Enterprise Institute](https://www.lean.org/lexicon-terms/andon/)). Đây là ẩn dụ sát nhất cho những gì bạn muốn thấy trên trang Bộ não.

| Mẫu đáng học | Nguồn | Áp vào dự án (đề xuất) |
|---|---|---|
| Tách định nghĩa khỏi thực thi, đóng dấu phiên bản lên từng lần chạy | Airflow 3.4 Versions | Chế độ Thiết kế và Đang chạy; mỗi job_run hiện prompt_version và các release kiến thức đã dùng |
| Màu chỉ dành cho trạng thái, nét đứt cho việc đang chờ | Temporal | Nút xám khi bình thường; vàng/đỏ chỉ khi có bất thường |
| Mức Warning "lỗi nhưng còn lượt thử lại" | Dagster+ | Job pg-boss ở `retry` hiện vàng, không đỏ |
| Phân biệt chờ người, chờ năng lực, chờ giờ | Prefect, Trigger.dev, Inngest | Phân biệt waiting_user, waiting_credit, needs_review và "queued nhưng worker không nhận" |
| Thác nước có thời gian xếp hàng tách riêng, mỗi lần thử một span | Inngest | Dòng thời gian của một bài |
| Bản đồ quy trình phủ tần suất và thời gian, xếp nghẽn theo tổng thời gian | Disco | Lớp "Lịch sử 30 ngày" trên cùng sơ đồ |
| Aging WIP có vạch phân vị | ActionableAgile | Biểu đồ "chỗ tắc ngay lúc này" |
| Alert mang "View Runs" | LangSmith | Mỗi dòng cảnh báo mở danh sách bài đã lọc sẵn |
| Chỉ số theo phiên bản prompt | Langfuse | Tỉ lệ trượt kiểm tra theo release kiến thức |

## Một sơ đồ, ba lớp phủ, bốn tầng đi sâu

Đề xuất mô hình thông tin. Cả hệ thống xoay quanh **một đối tượng trung tâm là "bài"** (một `content_idea` đi qua DAG), không xoay quanh job. Lý do: chủ quán và admin nghĩ theo bài, còn job là chi tiết kỹ thuật. Bạn chỉ cần bốn tầng màn hình. Tầng 1 là trang Bộ não (toàn cảnh, nằm gọn một màn hình theo nguyên tắc của Few). Tầng 2 là danh sách bài đã lọc sẵn (theo bước, trạng thái, quán, luật cảnh báo). Tầng 3 là một bài với dòng thời gian kiểu Inngest. Tầng 4 là một lần chạy của một bước, gồm ngữ cảnh đã dùng, các check và đầu ra. Trang "Quy trình nội dung" hiện tại (hàng đợi job, dải 6 bước, bảng chi tiết bước) nên được chia lại: hàng đợi trở thành tầng 2, dải 6 bước kèm bảng chi tiết trở thành tầng 3. Chúng không nên là một trang ngang hàng với Bộ não nữa. Trang Kho kiến thức giữ nguyên vai trò quản lý nội dung, chỉ thêm đường nối hai chiều: từ một release đi sang các bài đã dùng nó, và ngược lại.

Sơ đồ ở trung tâm trang Bộ não có bố cục cố định, không tự dàn trang. Nó gồm 6 bước từ trái sang phải cộng ba nút kết thúc (committed, cancelled_no_charge, "duyệt xong"). caption_write và edit_spec_write vẽ thành **một nút ghép có hai làn**, để tránh vòng lặp giả mà van der Aalst đã nêu. Ba công tắc đổi lớp phủ trên cùng một hình:

**Thiết kế.** Mỗi nút hiển thị thẻ đặc tả gồm bốn dòng cố định: *Đọc* (các tầng kiến thức System → Industry → Sub-industry → Brand, hồ sơ quán, chất liệu đã xác nhận), *Làm* (đầu ra theo schema nào), *Kiểm tra* (schema → hard_rule → fact_match → banned phrases, đánh dấu "tone judge: chưa có"), *Rẽ nhánh* (ví dụ script_write: thiếu câu chuyện thì sang waiting_user, hạn 7 ngày, quá hạn thì cancelled_no_charge; trượt check thì needs_review). Các cạnh rẽ nhánh vẽ bằng màu trung tính kèm nhãn điều kiện. Nguồn sự thật nên là **một registry các bước trong code** (TypeScript), vừa được pipeline dùng để chạy vừa được API trả về để vẽ. Như vậy bản vẽ không thể lệch khỏi hành vi thật. Đây là bài học từ vụ Airflow bỏ sót trạng thái khỏi bảng màu, khiến chúng hiện thành ô trắng ([apache/airflow #26822](https://github-redirect.dependabot.com/apache/airflow/issues/26822)). Registry còn cấp bảng `allowed_transition` để kiểm tra tính tuân thủ.

**Đang chạy.** Mỗi nút hiển thị số bài đang ở đó theo từng trạng thái, tuổi của bài lâu nhất, và một chấm andon (xám/vàng/đỏ). Cổng chủ quán là nút riêng, hiển thị số bài chờ chia theo nhóm tuổi. Cạnh nào đang có bài chờ thì vẽ nét đứt. Nút nào có cảnh báo đang mở thì hiện số cảnh báo, bấm vào sẽ mở tầng 2 đã lọc.

**Lịch sử (7/30 ngày).** Sơ đồ kiểu Disco: độ dày cạnh là số bài, nhãn là trung vị/p90 thời gian chờ, các cung quay ngược (chủ quán từ chối kế hoạch, bài rơi về needs_review) tô màu riêng. Lớp này cũng hiện cạnh lệch chuẩn nếu có.

**Lọc theo quán** là một biến toàn cục trên thanh đầu trang, theo kiểu template variable của Grafana ([Grafana dashboard best practices](https://grafana.com/docs/grafana/latest/visualizations/dashboards/build-dashboards/best-practices/)). Chọn một quán thì mọi vùng trên trang đổi theo. Sơ đồ khi đó còn hiện ở mỗi nút release kiến thức Brand/Sub-industry mà quán đang dùng, nhờ vậy trả lời được câu "nó hoạt động thế nào với từng quán". Ở chế độ toàn hệ thống, bảng "Quán cần chú ý" xếp top-N quán theo số cảnh báo và tuổi bài lâu nhất, thay vì một biểu đồ cho mỗi quán. Lý do: SQS fair queue cũng dùng phân tích top-N để tránh chỉ số độ phân giải quá cao, và để so nhóm yên lặng với toàn hàng đợi ([AWS SQS metrics](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-available-cloudwatch-metrics.html)).

Trạng thái hiển thị nên có hai cấp, theo cách Prefect tách type khỏi name. Cấp logic là sáu giá trị enum trong `job_runs`. Cấp hiển thị chia mịn hơn: "chờ chủ quán (kế hoạch)", "chờ câu chuyện", "chờ nạp credit", "cần nhân viên xem", "đang xếp hàng", "đang thử lại", "worker không nhận". Chỗ cần chú ý là enum hiện tại **không có trạng thái "đang chạy" hay "lỗi"**: `queued` gộp cả "chưa ai nhận" lẫn "pg-boss đang chạy/đang thử lại" (từ mã nguồn, `migration 20261212113000_video_workflow`). Vì vậy trạng thái hiển thị phải được suy ra bằng cách ghép `job_runs.state` với `pgboss.job.state` qua id của job.

## Mười bốn luật cảnh báo, chỉ năm luật đáng gọi người ngay

Bộ chỉ số dưới đây ghép RED/golden signals cho pipeline với bốn chỉ số dòng chảy (WIP, thời gian chu trình, thông lượng, tuổi). Theo cách tạm dừng đồng hồ SLA của Zendesk ([Zendesk SLA pause](https://support.zendesk.com/hc/en-us/articles/4408825745690-Can-I-pause-the-SLA-timer-or-reset-it-under-certain-conditions)), **thời gian chờ chủ quán được tách khỏi đồng hồ của hệ thống**. Nếu không tách, quán chậm trả lời sẽ làm hỏng chỉ số của máy. Toàn bộ ngưỡng số dưới đây là điểm khởi đầu do tôi đề xuất (ghi chú xác nhận không có nguồn nào cho ngưỡng chuẩn về tuổi hay độ sâu hàng đợi). Hãy hiệu chỉnh lại khi đã có dữ liệu thật.

| Nhóm | Chỉ số | Định nghĩa |
|---|---|---|
| Dòng chảy hệ thống | Thời gian máy | Tổng thời gian bài ở trạng thái do hệ thống giữ (queued, chạy, thử lại), không tính waiting_user/waiting_credit/cổng chủ quán; p50/p90 theo bước |
| | WIP theo bước | Số bài mở đang ở mỗi nút |
| | Thông lượng | Số bộ committed mỗi ngày; so "bài lên lịch tuần này" với "đã giao" (kiểu andon kế hoạch–thực tế) |
| Cổng chủ quán | Thời gian phản hồi | Từ lúc vào cổng đến lúc duyệt/từ chối, theo quán; nhóm tuổi <4h, 4–24h, 1–3 ngày, quá hạn |
| | Tỉ lệ duyệt lần đầu | Kế hoạch và bộ nội dung được duyệt không sửa |
| Chất lượng | Tỉ lệ trượt từng check | Trượt schema / hard_rule / fact_match / banned phrases trên số lần chạy, theo bước, theo release kiến thức, theo prompt_version |
| | Tỉ lệ needs_review | Bài rơi về needs_review trên tổng bài, kèm thời gian nằm trong needs_review |
| Hạ tầng | Hàng đợi pg-boss | Số job created+retry, tuổi job sẵn sàng lâu nhất, số active, tỉ lệ retry |
| Tiền | Toàn vẹn credit | Số dòng vi phạm của các truy vấn đối soát (kỳ vọng 0) cùng thời điểm chạy gần nhất |
| (Khi gắn LLM) | Token/chi phí/độ trễ | Theo bước và theo bộ hoàn chỉnh; `input_tokens`/`output_tokens` đã có cột sẵn |

Phân mức theo ba tầng ghi nhận / thông báo / gọi người của Datadog, nhưng đổi tên cho hợp với một đội nhỏ. **Đỏ = cần xử lý ngay** (hiện ở đầu Bộ não, gửi thông báo). **Vàng = theo dõi** (hiện trên Bộ não, gom thành bản tin hằng ngày). **Ghi nhận** (chỉ lưu, không hiện đèn). Mỗi luật là một truy vấn SQL chạy định kỳ bằng một job pg-boss "sweeper". Đây là bản rẻ tương đương Trigger → Action Flow của Celonis. Mỗi luật có khoá chống trùng (luật + quán + bài), pending period, và đường dẫn xuống tầng 2.

| # | Luật | Điều kiện (đề xuất) | Mức | Lý do |
|---|---|---|---|---|
| 1 | Trừ credit hai lần | Hơn một dòng `credit_ledger` type='charge' cho cùng một bài/idea | Đỏ | Prometheus: lỗi không thấy được nhưng gây thiệt hại tài chính vẫn phải gọi người. Unique index trên `job_id` (từ mã nguồn) chặn trùng trên cùng một job_run, nhưng không chặn trường hợp một idea có job_run mới (Suy luận) |
| 2 | Trừ credit mà không có bộ nội dung | Có charge nhưng không có `contents` tương ứng, hoặc `job_runs.state` ≠ committed, sau thời gian ân hạn 5 phút | Đỏ | Mẫu "clearing account phải về 0" của Stripe ([Stripe Ledger](https://stripe.dev/blog/ledger-stripe-system-for-tracking-and-validating-money-movement)) |
| 3 | Committed mà không trừ credit | state=committed nhưng không có charge (trừ quán demo) | Đỏ | Thất thoát doanh thu; vi phạm "đúng một lần" theo chiều ngược |
| 4 | Số dư lệch sổ | `balance_after` của dòng mới nhất ≠ tổng `credits` của quán, hoặc số dư âm | Đỏ | Bất biến sổ cái |
| 5 | Pipeline đứng | Có job sẵn sàng (`start_after <= now()`) ở trạng thái created/retry, tuổi > 15 phút, và không có job nào hoàn thành trong 15 phút; hoặc `pgboss.version.maintained_on` cũ hơn 3 lần chu kỳ | Đỏ | Mẫu "page khi job không thành công đủ gần" của Prometheus; metamonitoring |
| 6 | Bài quá hạn chờ mà hệ thống không xử lý | waiting_user/waiting_credit có `wait_until < now() - 15 phút` mà vẫn chưa chuyển cancelled_no_charge | Đỏ | Trường hợp duy nhất ở cổng chủ quán đáng tô đỏ, vì lỗi nằm ở hệ thống chứ không ở chủ quán |
| 7 | Tỉ lệ trượt tăng sau khi phát hành kiến thức | Trong 48 giờ (hoặc 20 lần chạy đầu) sau một release, tỉ lệ trượt của một check ở các bài dùng release mới > 2 lần so với các bài dùng release cũ cùng kỳ, và có ít nhất 5 lần trượt | Vàng (Đỏ nếu fact_match trượt ≥ 50%) | SRE workbook khuyên so canary với nhóm đối chứng đồng thời, không so trước/sau ([SRE canarying](https://sre.google/workbook/canarying-releases/)) |
| 8 | needs_review ùn | Có bài ở needs_review lâu hơn 24 giờ, hoặc số bài needs_review > 10 | Vàng | Hàng đợi người duyệt không có SLA có sẵn trong công cụ nào, phải tự đặt |
| 9 | Job chạy quá lâu | pg-boss active với `now() - started_on` > p95 lịch sử của bước (trước khi `expire_in` 15 phút tự đánh lỗi) | Vàng | Phát hiện sớm hơn cơ chế timeout |
| 10 | Thử lại nhiều | Tỉ lệ job có `retry_count > 0` trong 1 giờ > 20%, hoặc một bài đã thử ≥ 3 lần | Vàng | Tín hiệu nguyên nhân: chỉ thông báo, không gọi người |
| 11 | Ùn ở cổng duyệt kế hoạch | Bài chờ chủ quán duyệt kế hoạch > 48 giờ; hoặc một quán có ≥ 3 bài chờ cùng lúc | Vàng | Gợi ý nhắc chủ quán, không phải sự cố |
| 12 | Chờ câu chuyện sắp hết hạn | waiting_user còn < 24 giờ đến `wait_until` (trong 7 ngày) | Vàng | Thang nhắc kiểu Zendesk: mỗi mốc gửi một lần, có cờ đã gửi |
| 13 | Chờ credit kéo dài | waiting_credit > 24 giờ | Vàng | Kéo dài thì thành bài hết hạn và mất doanh thu |
| 14 | Lệch chuẩn quy trình | Có chuyển trạng thái không nằm trong `allowed_transition` | Vàng (Đỏ nếu cạnh đi vào committed) | Kiểm tra tuân thủ kiểu Celonis, có allowlist |

Năm luật đầu (cộng luật 6) đỏ vì chúng hoặc là tiền, hoặc là cả dây chuyền dừng. Mọi thứ khác là tín hiệu để theo dõi. Một lần trượt kiểm tra rồi tự thử lại thành công chỉ ở mức ghi nhận. Grafana khuyên "ít cảnh báo chất lượng cao, hành động được" ([Grafana alerting](https://grafana.com/docs/grafana/v12.4/alerting/guides/best-practices/)). Với lưu lượng nhỏ, một quán chỉ vài bài mỗi tuần thì một lỗi đã làm tỉ lệ nhảy vọt. SRE workbook nêu rõ ở 10 request/giờ, một lỗi tương đương mức đốt ngân sách 1000 lần ([SRE alerting on SLOs](https://sre.google/workbook/alerting-on-slos/)). Vì thế luật tỉ lệ (7, 10) nên tính trên toàn hệ thống và đòi số lần tối thiểu. Cấp quán chỉ nên dùng luật đếm và tuổi. Bản thân bộ sweeper cũng phải được giám sát: ô "Toàn vẹn credit" chỉ xanh khi lần chạy gần nhất đủ mới. Một lần đối soát đã cũ cũng là lỗi.

## Bảng sự kiện là việc phải làm trước mọi màn hình

Mã nguồn hiện tại có ba lỗ hổng chặn đường quan sát. Thứ nhất, `job_runs` chỉ có `created_at`/`updated_at`, nên không biết bài vào và rời từng trạng thái lúc nào. Thứ hai, unique `(idea_id, kind)` khiến lần chạy lại ghi đè, mất lịch sử từng lần thử (từ mã nguồn). Thứ ba, pg-boss 10.3.3 chuyển job đã xong hoặc lỗi sang `pgboss.archive` sau `archiveCompletedAfterSeconds` (mặc định 12 giờ) rồi xoá khỏi archive sau 7 ngày. Thông điệp lỗi chỉ nằm trong cột `output` của job (đọc từ `node_modules/pg-boss/src/plans.js` bản cài đặt; [pg-boss repo](https://github.com/timgit/pg-boss)). Ghi chú process mining cũng nói rõ: thiếu mốc bắt đầu/kết thúc thì không tách được thời gian xử lý khỏi thời gian chờ. Đó chính là câu hỏi "tắc ở đâu".

Đề xuất tối thiểu gồm hai bảng append-only, ghi **trong cùng transaction với lệnh đổi `state`** thông qua một hàm duy nhất `transition(tx, run, to, reason, detail)`. Hàm này kiểm tra cặp (from, to) với `allowed_transition` trước khi ghi. Cấu trúc theo kiểu XES/OCEL-lite: case id + hoạt động + thời điểm, cộng tài nguyên và các đối tượng liên quan ([OCEL 2.0, arXiv 2403.01975](https://arxiv.org/abs/2403.01975)).

```sql
-- Mọi lần chuyển trạng thái và mọi hành động của người/hệ thống trên một bài
CREATE TABLE pipeline_events (
  id            bigserial PRIMARY KEY,                 -- phá hoà khi trùng thời điểm
  occurred_at   timestamptz NOT NULL DEFAULT now(),
  brand_id      uuid NOT NULL,
  idea_id       uuid NOT NULL,                          -- "case"
  job_run_id    uuid,                                   -- null cho sự kiện cấp bài (chủ quán duyệt kế hoạch)
  step          text NOT NULL,                          -- plan_draft | plan_approval | script_write | caption_write | edit_spec_write | bundle_commit | bundle_approval
  event         text NOT NULL,                          -- state_changed | attempt_started | attempt_finished | check_failed | owner_approved | owner_rejected | reminder_sent | credit_charged | staff_action
  from_state    text, to_state text,
  actor         text NOT NULL,                          -- system | owner:<id> | staff:<id> | sweeper
  attempt       int,
  pgboss_job_id uuid,
  prompt_version text, knowledge_release_ids uuid[],    -- đóng dấu phiên bản lên từng sự kiện
  context_hash  text,
  detail        jsonb NOT NULL DEFAULT '{}'             -- rule, lý do, số credit, mã lỗi...
);
CREATE INDEX ON pipeline_events (idea_id, occurred_at, id);
CREATE INDEX ON pipeline_events (step, event, occurred_at);
CREATE INDEX ON pipeline_events (brand_id, occurred_at);

-- Kết quả từng lần thử, giữ vĩnh viễn ngoài pg-boss
CREATE TABLE job_attempts (
  id uuid PRIMARY KEY, job_run_id uuid NOT NULL, attempt int NOT NULL,
  pgboss_job_id uuid, queued_at timestamptz, started_at timestamptz, finished_at timestamptz,
  outcome text NOT NULL,              -- passed | check_failed | error | timeout | cancelled
  failed_rule text, error text,
  check_results jsonb NOT NULL,       -- bản sao check_results của lần này
  input_tokens int, output_tokens int,
  UNIQUE (job_run_id, attempt)
);

-- Thêm mốc "vào trạng thái hiện tại" để truy vấn nóng khỏi phải quét events
ALTER TABLE job_runs ADD COLUMN state_entered_at timestamptz, ADD COLUMN attempt_count int NOT NULL DEFAULT 0;
```

Kèm theo là một bảng `pipeline_alerts` (rule, dedup_key, severity, state firing/acknowledged/resolved, first_seen, last_seen, brand_id, idea_id, link) để có danh sách "cảnh báo như sự cố đang mở" theo gợi ý của Grafana. Khi đặt job vào pg-boss, nên đưa `brand_id` và `idea_id` vào `data`. Tuy vậy mọi thống kê nên đọc từ bảng của ứng dụng, vì pg-boss v10 không có index trên trường data.

Các truy vấn mẫu dưới đây là bản phác thảo chưa chạy thử:

```sql
-- (a) Đang chạy: WIP và tuổi theo bước, tách theo trạng thái (vùng sơ đồ)
SELECT kind, state, count(*) AS n,
       max(now() - state_entered_at) AS oldest,
       percentile_cont(0.5) WITHIN GROUP (ORDER BY now() - state_entered_at) AS p50_age
FROM job_runs
WHERE state NOT IN ('committed','cancelled_no_charge')
  AND ($1::uuid IS NULL OR brand_id = $1)            -- bộ lọc quán
GROUP BY kind, state;

-- (b) Cổng chủ quán: nhóm tuổi
SELECT step,
  count(*) FILTER (WHERE age < interval '4 hours')  AS lt_4h,
  count(*) FILTER (WHERE age BETWEEN interval '4 hours' AND interval '24 hours') AS h4_24,
  count(*) FILTER (WHERE age > interval '24 hours') AS gt_24h
FROM (SELECT DISTINCT ON (idea_id) idea_id, step, now() - occurred_at AS age, event
      FROM pipeline_events ORDER BY idea_id, occurred_at DESC, id DESC) last
WHERE event = 'state_changed' AND step IN ('plan_approval','bundle_approval')
GROUP BY step;

-- (c) Lịch sử: thời gian nằm ở mỗi trạng thái (từ events), xếp nghẽn theo TỔNG thời gian
WITH s AS (
  SELECT idea_id, step, to_state, occurred_at,
         lead(occurred_at) OVER (PARTITION BY idea_id ORDER BY occurred_at, id) AS left_at
  FROM pipeline_events WHERE event = 'state_changed' AND occurred_at > now() - interval '30 days')
SELECT step, to_state, count(*) AS visits,
       percentile_cont(0.5) WITHIN GROUP (ORDER BY left_at - occurred_at) AS p50,
       percentile_cont(0.9) WITHIN GROUP (ORDER BY left_at - occurred_at) AS p90,
       sum(left_at - occurred_at) AS total
FROM s WHERE left_at IS NOT NULL GROUP BY 1,2 ORDER BY total DESC;

-- (d) Luật 7: tỉ lệ trượt theo release, release mới so với cũ trong cùng cửa sổ
SELECT r.release_id, a.failed_rule,
       count(*) FILTER (WHERE a.outcome = 'check_failed')::float / count(*) AS fail_rate, count(*) AS runs
FROM job_attempts a
JOIN pipeline_events e ON e.job_run_id = a.job_run_id AND e.attempt = a.attempt AND e.event = 'attempt_started'
CROSS JOIN LATERAL unnest(e.knowledge_release_ids) AS r(release_id)
WHERE a.finished_at > now() - interval '48 hours'
GROUP BY 1,2 HAVING count(*) >= 5;

-- (e) Luật 1–3: toàn vẹn credit, kỳ vọng 0 dòng
SELECT jr.idea_id, count(cl.id) AS charges
FROM job_runs jr LEFT JOIN credit_ledger cl ON cl.job_id = jr.id AND cl.type = 'charge'
WHERE jr.kind = 'script_write'
GROUP BY jr.idea_id, jr.state
HAVING count(cl.id) > 1
    OR (jr.state = 'committed' AND count(cl.id) = 0)
    OR (jr.state <> 'committed' AND count(cl.id) > 0);

-- (f) Luật 5: hàng đợi pg-boss đứng (bỏ qua job hẹn giờ)
SELECT name,
  count(*) FILTER (WHERE state IN ('created','retry')) AS queued,
  count(*) FILTER (WHERE state = 'active') AS active,
  max(now() - start_after) FILTER (WHERE state IN ('created','retry') AND start_after <= now()) AS oldest_ready
FROM pgboss.job GROUP BY name;

-- (g) Lệch pha: job_run "queued" mà không còn job pg-boss sống nào
SELECT jr.id FROM job_runs jr
WHERE jr.state = 'queued' AND jr.updated_at < now() - interval '15 minutes'
  AND NOT EXISTS (SELECT 1 FROM pgboss.job j
                  WHERE j.data->>'jobRunId' = jr.id::text AND j.state IN ('created','retry','active'));
```

Ở truy vấn (e), tôi giả định charge được ghi với `job_id` là job_run gốc (script_write) như trong `publishBundle` (từ mã nguồn). Bạn cần kiểm tra lại trước khi dùng. Truy vấn (g) giả định khoá `jobRunId` trong `data`; tên khoá thật phải xem trong code đặt job. Riêng truy vấn (g) bắt một lớp lỗi mà không công cụ có sẵn nào bắt hộ: trạng thái nghiệp vụ và trạng thái hàng đợi lệch nhau.

## Trang Bộ não: năm vùng trong một màn hình

Đề xuất bố cục. Đây là suy luận tổng hợp từ Few, andon, Airflow Home và Grafana. Toàn trang nằm gọn trong một màn hình desktop, không cuộn ở chế độ mặc định. Tám khối số liệu 30 ngày hiện có chuyển xuống một tab "Xu hướng" hoặc thu gọn vào vùng E.

| Vùng | Vị trí | Hiển thị | Tương tác |
|---|---|---|---|
| Thanh lọc | Trên cùng | Chọn quán (mặc định "Tất cả"), khung thời gian cho lớp Lịch sử, công tắc Thiết kế / Đang chạy / Lịch sử | Đổi quán thì mọi vùng đổi theo; trạng thái lưu trên URL để chia sẻ |
| A. Dải sức khoẻ | Ngay dưới, 5 ô | Hàng đợi pg-boss (tuổi job sẵn sàng lâu nhất), Toàn vẹn credit (số vi phạm + "kiểm tra lúc …"), Cảnh báo đỏ đang mở, Bài giao hôm nay so với kế hoạch, Release kiến thức mới nhất và giờ phát hành | Ô xám khi bình thường, chỉ tô màu khi vượt ngưỡng; bấm vào là xuống chi tiết |
| B. Sơ đồ quy trình | Giữa, chiếm khoảng 60% chiều rộng | DAG cố định 6 bước + nút ghép caption/edit_spec + nút kết thúc, phủ lớp theo công tắc đang chọn | Bấm nút: mở ngăn bên với thẻ đặc tả (Thiết kế) hoặc danh sách bài đang ở đó (Đang chạy); bấm cạnh quay ngược: danh sách bài bị trả về |
| C. Cần xử lý | Cột phải | Danh sách cảnh báo đang mở, đỏ trước vàng sau; mỗi dòng gồm luật, quán, bài, đã bao lâu, nút "Xem bài", "Đã nhận" | Đánh dấu đã nhận, ẩn có thời hạn; chuyển xuống bài |
| D. Chỗ tắc lúc này | Dưới sơ đồ, bên trái | Biểu đồ Aging WIP: cột = bước (cổng chủ quán, waiting_credit, needs_review là cột riêng), chấm = bài mở, dải p50/p85/p95 lấy từ bài đã xong | Rê chuột xem bài, bấm mở tầng 3 |
| E. Xu hướng có mốc phát hành | Dưới sơ đồ, bên phải | Đường thông lượng ngày, tỉ lệ trượt từng check, tỉ lệ needs_review; vạch dọc cho mỗi release kiến thức hoặc prompt | Bấm vạch: so sánh release mới với cũ (truy vấn d) và đường sang Kho kiến thức |

Tầng 3 (một bài) dùng dòng thời gian kiểu Inngest. Mỗi bước là một thanh, trong đó thời gian xếp hàng, thời gian chạy và thời gian chờ người được tô khác nhau. Mỗi lần thử là một dòng con kèm kết quả check (rule, detail, contextHash). Bước chờ chủ quán là thanh xám có hạn chót. Bên cạnh là ngữ cảnh đã dùng: các release kiến thức và snapshot. Các thao tác được phép nên giữ ít và an toàn: chạy lại một bước, nhắc chủ quán, huỷ không trừ credit, đánh dấu đã xem needs_review. Mọi thao tác đều ghi vào `audit_events` và `pipeline_events`. Thao tác hàng loạt (nếu có) bắt buộc phải có bước xem trước số bài bị ảnh hưởng, theo mẫu Trigger.dev.

Thứ tự triển khai đề xuất:

| Giai đoạn | Việc | Vì sao trước |
|---|---|---|
| 0. Dữ liệu | `pipeline_events`, `job_attempts`, `state_entered_at`, hàm `transition()` duy nhất, bảng `allowed_transition`; điền ngược tạm từ `updated_at` cho bài đang mở | Không có nó thì mọi biểu đồ tuổi và nghẽn đều đoán |
| 1. Đang chạy + cảnh báo đỏ | Vùng A, B (lớp Đang chạy), C; sweeper với luật 1–6; truy vấn (g) | Trả lời "có gì đang hỏng" và bảo vệ tiền trước |
| 2. Bản thiết kế | Registry các bước trong code để vẽ lớp Thiết kế; luật 14 (lệch chuẩn) | Một nguồn sự thật cho cả hành vi lẫn bản vẽ |
| 3. Từng quán và kiến thức | Bộ lọc quán xuyên trang, bảng "Quán cần chú ý", vùng E có mốc release, luật 7; tầng 3 dạng thác nước | Cần vài tuần dữ liệu events mới có phân vị và so sánh đáng tin |
| 4. Khi gắn LLM thật | Token, chi phí, độ trễ theo bước; mức Warning cho lỗi nhà cung cấp còn lượt thử; tách lỗi hạ tầng (timeout, rate limit) khỏi lỗi nội dung; tone judge như một check mới; hàng đợi duyệt mẫu ngẫu nhiên 1–5% | Mẫu đã có sẵn ở LangSmith/Langfuse; chỉ có nghĩa khi có lời gọi mô hình thật |

## Những gì báo cáo này chưa kiểm chứng được

Không ghi chú nào tìm được nghiên cứu khả dụng (usability study) đo hiệu quả của các mẫu giao diện trên. Lập luận của Temporal hay Airflow chủ yếu là định tính. Không có nguồn nào cho ngưỡng chuẩn về tuổi hàng đợi, tỉ lệ trượt hay SLA của cổng duyệt bởi người. Mọi con số trong bảng luật là điểm khởi đầu của tôi. Không có nguồn chính thức nào về ngưỡng thống kê cho canary chất lượng LLM ở lưu lượng thấp, nên luật 7 với "2 lần và tối thiểu 5 lần trượt" là quy tắc kinh nghiệm. Tài liệu Celonis cần đăng nhập, nên các nhận định về Celonis dựa trên đoạn trích tìm kiếm. Tài liệu chính thức của pg-boss v10 trả về 404, nên các dữ kiện về v10 lấy từ mã nguồn đã cài. Tôi chưa xác nhận bản 10.3.3 có `warningQueueSize` hay heartbeat hay không; nhiều khả năng đó là tính năng của v12. Thiết kế UI chi tiết của Gantt/SLA trong Airflow 3, Dagster+ Insights, Windmill, W&B Weave và Linear chưa được xem. Phía dự án, tôi chưa kiểm tra unique index `credit_ledger_charge_job_id_key` có phải là partial index theo `type='charge'` không, chưa xem trạng thái "chủ quán duyệt kế hoạch" đang lưu ở bảng nào (`plan_items.status`?), và chưa xem khoá liên kết pg-boss job với job_run. Các truy vấn SQL ở trên chưa chạy lần nào.

## Kết luận

Cảm giác "rối" hiện nay không đến từ việc thiếu biểu đồ. Nó đến từ chỗ bản thiết kế, dòng chảy và cảnh báo đang nằm ở ba trang khác nhau và dùng ba ngôn ngữ khác nhau. Khi gộp chúng lên cùng một sơ đồ cố định, mỗi nút đồng thời là một đặc tả, một bộ đếm và một ngọn đèn. Admin khi đó chỉ cần đọc một câu cho mỗi nút: bước này lẽ ra làm gì, lúc này có bao nhiêu bài nằm ở đây, và có điều gì bất thường không. Phần đáng giá nhất lại là phần không ai nhìn thấy. Một hàm `transition()` duy nhất ghi sự kiện cùng transaction sẽ cho bạn cùng lúc dòng thời gian của từng bài, bản đồ nghẽn, kiểm tra tuân thủ và bằng chứng khi đối soát credit.

Hệ quả thứ hai là pipeline của bạn có lợi thế mà công cụ chung không có. Vì DAG cố định và các bước chờ người được đặt tên rõ ràng, bạn có thể tách đồng hồ của máy khỏi đồng hồ của chủ quán, và tô đỏ chỉ khi hệ thống không làm đúng việc của mình (quá hạn mà không huỷ, trừ credit sai, hàng đợi đứng), chứ không phải khi chủ quán trả lời chậm. Làm được điều đó thì trang Bộ não giữ được trạng thái mặc định là xám và yên tĩnh. Mỗi chấm đỏ xuất hiện khi ấy đều thật sự có nghĩa.
