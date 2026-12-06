import type { webhooks } from "./business-webhooks";
import type { components } from "./business-components";
import type { $defs } from "./business-$defs";
import type { operations } from "./business-operations";
export interface paths {
    "/v1/search/list": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * 搜索列表
         * @description 检索并去重，返回网页列表，可携带内置引擎 AI 卡。存在启用的定向网页时先使用项目生成模型理解问题并规划逐网页参数，未绑定模型返回 MODEL_NOT_CONFIGURED；非法参数最多纠正一次，仍非法返回 SITE_MODEL_INVALID，不静默丢弃或回退普通搜索。仅明确无适用网页时使用普通搜索池。同步请求总时限由项目 list_timeout_ms 配置，默认 15000 毫秒，各阶段共享总截止。
         */
        post: operations["searchList"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/search/content": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * 单 URL 的 Markdown 和纯文本正文
         * @description 读取单个网页，一次提取同时返回 Markdown 与纯文本。使用项目正文池。同步请求总时限由项目 content_timeout_ms 配置，默认 15000 毫秒，各阶段共享总截止。
         */
        post: operations["readContent"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/search/summary": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * 检索、打分、分段摘要与整体总结
         * @description 按项目配置改写、检索、去重、评分、取文并总结。按模型上下文选择一次生成或分批。需要配置模型。项目 search_original_query 默认开启；关闭后只检索改写查询，若无可用改写返回 QUERY_REWRITE_FAILED，原问题仍用于评分及总结。定向网页已取得非空结果但没有足够相关材料时返回 SITE_EVIDENCE_INSUFFICIENT，仅全部来源明确零命中才返回空结果。同步请求总时限由项目 summary_timeout_ms 配置，默认 45000 毫秒，各阶段共享总截止。
         */
        post: operations["summarizeSearch"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
}
