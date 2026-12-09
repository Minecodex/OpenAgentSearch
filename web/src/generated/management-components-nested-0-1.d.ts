import type { paths } from "./management-paths";
import type { webhooks } from "./management-webhooks";
import type { components } from "./management-components";
import type { $defs } from "./management-$defs";
import type { operations } from "./management-operations";
import type { WithRequired } from "./management-WithRequired";
export interface NestedMap0Part1 {
    /** @description 仅含已发送的调用，按实际端点 ID 去重，保留首次派发顺序和当时名称。空数组表示未调用，null 表示调用归属缺失。 */
    usedEndpoints: {
        /** Format: uuid */
        endpoint_id: string;
        endpoint_name: string | null;
    }[] | null;
    /**
     * RequestExecutionSummary
     * @description 本次请求实际执行的检索、评分、材料与接入点摘要。
     */
    "request-execution.schema": {
        /** @description 列表和总结按实际发出的查询变体计数，原问题仅在参与搜索时计入。其他操作为 null。单项未知为 null，确知无命中为 0。 */
        retrieval: {
            variant_count: components["schemas"]["count"];
            completed_variants: number;
            incomplete_variants: number;
            /** @description 已完成分支的已知命中下界。 */
            known_raw_candidates: number;
            /** @description 已完成分支的已知去重下界。 */
            known_unique_candidates: number;
            raw_candidates: components["schemas"]["count"];
            unique_candidates: components["schemas"]["count"];
        } | null;
        /** @description 按首次派发顺序列逻辑评分批次。同批重试只计一次。已知未评分的总结返回空数组，不适用或批次未知返回 null。 */
        score_batches: {
            batch_id: string;
            candidate_count: components["schemas"]["count"];
        }[] | null;
        /**
         * @description 总结以最终引用的段判断正文、简介或混合。单 URL 正文用 body，成功的列表用 search_results。无结果用 none，测试或来源未知为 null。
         * @enum {unknown}
         */
        answer_source: "body" | "snippet" | "mixed" | "search_results" | "none" | null;
        endpoints: {
            search: components["schemas"]["usedEndpoints"];
            reader: components["schemas"]["usedEndpoints"];
            model: components["schemas"]["usedEndpoints"];
        };
        $defs: {
            count: number | null;
            /** @description 仅含已发送的调用，按实际端点 ID 去重，保留首次派发顺序和当时名称。空数组表示未调用，null 表示调用归属缺失。 */
            usedEndpoints: {
                /** Format: uuid */
                endpoint_id: string;
                endpoint_name: string | null;
            }[] | null;
        };
    };
    /** CachedOrigin */
    "cache-origin.schema": {
        lookup_id: string;
        snapshot_id: string;
        call_id: string;
        source: string;
        collected_at: number;
    };
    /** SearchVariantEvidence */
    "search-variant.schema": {
        variant_id: string;
        query: string;
        /** @enum {unknown} */
        status: "pending" | "running" | "success" | "partial" | "error" | "cancelled";
        /** @description 已发送的该变体搜索尝试，按实际派发顺序。 */
        call_ids: string[];
        /** @description 交付本变体命中的调用，未知或未取得结果时为 null。 */
        result_call_id: string | null;
        /** @description 已完成分支即时保存。null 表示结果未知，空数组表示确知无命中。 */
        hits: {
            /** Format: uri */
            url: string;
            title: string;
            snippet: string;
            rank: number;
            call_id: string;
            cache?: components["schemas"]["cache-origin.schema"];
        }[] | null;
        /** @description 当前缓存读取标识；缓存命中时不伪造接入点调用。 */
        cache_lookup_id?: string;
    };
    "character-lengths.schema": {
        text: components["schemas"]["Length"];
        markdown: components["schemas"]["Length"];
    };
    /**
     * ReplayMaterial
     * @description 同一请求内的执行快照，普通取文、已核验站点查询和试查统一使用此结构。网页按实际取得的源格式保存，模型按实际发送与收到的 JSON 保存。认证信息在入库前剔除。网页快照不可用时保留已核验的 Markdown 和文本，并以 incomplete 及 reason 标明归档降级。
     */
    "replay-material.schema": {
        /** @description 请求内稳定且唯一的材料标识，同一个 call_id 可对应多篇网页。 */
        material_id: string;
        call_id: string;
        /** @description 已登记为本次请求来源时给出。 */
        source_id?: string;
        /**
         * @description 可选的站点材料用途。site_result 为当次核验正文及页面快照，source_projection 为实际用于来源分段的文本投影；旧记录和普通网页材料可省略。
         * @enum {unknown}
         */
        material_role?: "site_result" | "source_projection";
        /** @enum {unknown} */
        kind: "webpage" | "model";
        /** @enum {unknown} */
        state: "complete" | "incomplete" | "expired";
        reason?: string;
        /** Format: uri */
        url?: string;
        /** Format: uri */
        final_url?: string;
        /** @description 归档材料的媒体类型，类型和子类型统一使用小写。 */
        media_type?: string;
        body?: string;
        /** @description 提取后完整规范文本，原文范围的 Unicode 标量坐标基准。 */
        text?: string;
        /** @description 当次提取的 Markdown。站点查询保存已核验摘录；从完整 HTML 派生的网页 Markdown 通过请求内的 replay document 接口读取。 */
        markdown?: string;
        lengths?: components["schemas"]["character-lengths.schema"];
        truncated?: boolean;
        segment_version?: string;
        /**
         * @description HTML 布局快照状态，与原始材料的 state 分开。
         * @enum {unknown}
         */
        layout_state?: "complete" | "partial" | "unavailable";
        model_input?: Record<string, never>;
        model_output?: Record<string, never>;
        /** @enum {unknown} */
        task?: "rewrite" | "score" | "segments" | "compress" | "synthesis" | "cache_summary" | "site_understand" | "site_plan" | "site_analyze" | "site_step" | "site_collect" | "site_answer" | "site_resolve_option";
        /** @description 模型消息版本；版本 4 起使用自然语言任务及参考材料块，用户消息保留原问题。 */
        prompt_version?: string;
        tokenizer?: string;
        cache?: components["schemas"]["cache-origin.schema"];
    } & (unknown & unknown & unknown & unknown & unknown & unknown & unknown);
    /**
     * ReplayLayout
     * @description 为一份归档 HTML 材料生成的静态预览。srcdoc 已净化，样式和可用资源均内嵌，只供隔离 iframe 显示。
     */
    "replay-layout.schema": {
        material_id: string;
        /** @enum {unknown} */
        state: "complete" | "partial";
        srcdoc: string;
        missing_resource_count: number;
        /** @description 部分布局未能归档的原因。 */
        reason?: string;
        /** @description 当时已知的浏览器视口，以 CSS 像素计。 */
        viewport?: {
            width: number;
            height: number;
        };
    };
    /** BrowserJob */
    "browser-job.schema": {
        job_id: string;
        pod_name: string;
        /** @description 实际执行本作业的 Pod UID。 */
        pod_uid: string;
        /**
         * @description 共享检索或单会话交互执行器。
         * @enum {unknown}
         */
        role?: "shared" | "interactive";
        /** @description 执行器内部从零开始的槽位编号，界面显示时加一。 */
        slot_id?: number;
        /** @description 本次预留的槽位绑定代次，用于隔离迟到控制回执。 */
        binding_generation?: number;
        /**
         * Format: uuid
         * @description 本次实际 Firefox 实例的代次，同一共享实例的槽位具有相同代次。
         */
        browser_generation?: string;
        /** @enum {unknown} */
        egress_mode: "default_network" | "proxy";
        /** @description 本次派发已采用的有效样本，可达与已测不可达均有检测完成时间。 */
        google_probe?: components["schemas"]["google-reachability.schema"] & {
            reachable?: boolean;
        };
        /**
         * @description 本条已派发调用使用的引擎。
         * @enum {unknown}
         */
        search_engine?: "google" | "baidu";
        engine_selection?: {
            /** @constant */
            reason: "google_cooldown";
            /** @enum {unknown} */
            failure_code: "ENDPOINT_RISK_CONTROL" | "SEARCH_ENGINE_UNAVAILABLE" | "SEARCH_RESULTS_UNAVAILABLE" | "UPSTREAM_TIMEOUT";
            /** Format: date-time */
            retry_at: string;
        };
        /** @description 本作业从 Google 切到百度的依据。call_id 指向同一作业触发切换的 Google 调用。 */
        engine_fallback?: {
            /** @constant */
            from: "google";
            /** @enum {unknown} */
            reason: "ENDPOINT_RISK_CONTROL" | "SEARCH_ENGINE_UNAVAILABLE" | "SEARCH_RESULTS_UNAVAILABLE" | "UPSTREAM_TIMEOUT";
            /** Format: uuid */
            call_id: string;
        };
        /** Format: uuid */
        pool_id?: string;
        pool_name?: string;
        /** Format: uuid */
        proxy_id?: string;
        proxy_version?: number;
        proxy_name?: string;
        /** @enum {unknown} */
        scheme?: "socks5" | "https";
        /** @description 普通查询表示同一逻辑调用的后续尝试是否复用作业；站点查询表示是否恢复已核验的账号快照。不同网页及参数组分别持有独立作业。 */
        reused_context: boolean;
        phases: components["schemas"]["phase.schema"][];
    } & (unknown & unknown & unknown & unknown);
    /** EndpointCall */
    "endpoint-call.schema": {
        site_access?: {
            [key: string]: unknown;
        }[];
        site_access_denied?: boolean;
        stage?: string;
        /** @description 发送前对完整提示词的计数。 */
        estimated_input_tokens?: number;
        /** @description 上游确认的实际输入 Token；未提供时省略。 */
        input_tokens?: number;
        /** @description 上游确认的实际输出 Token；未提供时省略。 */
        output_tokens?: number;
        browser_job?: components["schemas"]["browser-job.schema"];
        call_id: string;
        candidate_id?: string;
        source_id?: string;
        /** @description 执行或结果验证失败原因；不与路由 reason 混用。 */
        error_code?: string;
        span_id?: string | null;
        /** @description 本次检索尝试所属的查询变体。 */
        variant_id?: string;
        /** @description 本次评分尝试所属的逻辑批次，重试沿用同一 ID。 */
        score_batch_id?: string;
        /** Format: uuid */
        project_id?: string | null;
        endpoint_name?: string | null;
        /** @enum {unknown} */
        kind?: "search" | "reader" | "model";
        language?: string | null;
        /** Format: date-time */
        started_at?: string;
        /** Format: date-time */
        finished_at?: string;
        input_preview?: string | null;
        /** @enum {unknown} */
        evaluation?: "complete" | "incomplete" | "unscored" | "no_candidates" | "received" | "missing" | "model";
        candidates?: number | null;
        evaluated?: number | null;
        relevant?: number | null;
        retained_chars?: number | null;
        request_id: string;
        endpoint_id: string | null;
        endpoint_version: number | null;
        operation: string;
        /** @enum {string} */
        origin: "business" | "debug" | "endpoint_test" | "proxy_test" | "cache_background" | "administrator";
        queue_ms: number;
        execution_ms: number;
        sent: boolean;
        status: string;
        /** @description 本次派发的选择原因。primary 表示项目首池，language 表示语言命中池，fallback 表示后续池，direct 表示直接指定接入点。 */
        reason: string | null;
        /** @description 本次派发所在的项目池序号，从 1 开始。 */
        pool_priority?: number;
        /**
         * @description 接入点级风控或暂时不可用，仅在实际发生时记录。
         * @enum {string}
         */
        endpoint_failure?: "risk" | "unavailable";
        proxy_id?: string | null;
        proxy_version?: number | null;
    } & (unknown & unknown & unknown & unknown);
    /** Statistics */
    "statistics.schema": {
        /** Format: date-time */
        from: string;
        /** Format: date-time */
        to: string;
        timezone: string;
        overview: components["schemas"]["Metrics"];
        series: {
            /** Format: date-time */
            from: string;
            /** Format: date-time */
            to: string;
            metrics: components["schemas"]["Metrics"];
        }[];
        endpoints: {
            /** Format: uuid */
            endpoint_id: string;
            version: number;
            metrics: components["schemas"]["Metrics"];
            name?: string;
        }[];
        $defs: {
            Metrics: {
                calls: number;
                successes: number;
                queue_ms: number;
                execution_ms: number;
                speed_samples: number;
                speed_ms: number;
                quality_numerator: number;
                quality_denominator: number;
                input_tokens?: number;
                output_tokens?: number;
                usage_samples?: number;
                p95_ms: number | null;
            };
        };
    };
}
