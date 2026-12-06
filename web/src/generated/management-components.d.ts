import type { paths } from "./management-paths";
import type { webhooks } from "./management-webhooks";
import type { $defs } from "./management-$defs";
import type { operations } from "./management-operations";
import type { WithRequired } from "./management-WithRequired";
import type { NestedMap0Part0 } from "./management-components-nested-0-0";
import type { NestedMap0Part1 } from "./management-components-nested-0-1";
export interface components {
    schemas: NestedMap0Part0 & NestedMap0Part1;
    responses: {
        /** @description 全局唯一的保留设置，应用于随后新建的请求、所属材料及统计贡献，既有记录按创建时固定的到期时间处理。 */
        HistoryRetention: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["AdminEnvelope"] & {
                    data?: components["schemas"]["RetentionView"];
                };
            };
        };
        /** @description 分类错误及本地化文案。 */
        Failure: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Failure"];
            };
        };
        /** @description 分类错误，按 Accept-Language 返回中文或英文。 */
        SiteErrorResponse: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["SiteEnvelope"];
            };
        };
        /** @description 操作结果。 */
        GetSiteLoginAssistResponse200: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["SiteEnvelope"] & {
                    data?: components["schemas"]["SiteAssistProgress"];
                };
            };
        };
        /** @description 操作结果。 */
        StepSiteLoginAssistResponse200: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["SiteEnvelope"] & {
                    data?: components["schemas"]["SiteAssistProgress"];
                };
            };
        };
        /** @description 操作结果。 */
        PauseSiteLoginAssistResponse200: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["SiteEnvelope"] & {
                    data?: components["schemas"]["SiteAssistProgress"];
                };
            };
        };
        /** @description 操作结果。 */
        ApproveSiteLoginAssistResponse200: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["SiteEnvelope"] & {
                    data?: components["schemas"]["SiteAssistProgress"];
                };
            };
        };
        /** @description 操作结果。 */
        CodeSiteLoginAssistResponse200: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["SiteEnvelope"] & {
                    data?: components["schemas"]["SiteAssistProgress"];
                };
            };
        };
        /** @description 操作结果。 */
        GetSiteCatalogResponse200: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["SiteEnvelope"] & {
                    data?: components["schemas"]["SiteCatalog"];
                };
            };
        };
        /** @description 操作结果。 */
        ListSiteCategorysResponse200: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["SiteEnvelope"] & {
                    data?: {
                        items: components["schemas"]["SiteCategory"][];
                        next_cursor: string | null;
                    };
                };
            };
        };
        /** @description 操作结果。 */
        CreateSiteCategoryResponse201: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["SiteEnvelope"] & {
                    data?: components["schemas"]["SiteCategory"];
                };
            };
        };
        /** @description 操作结果。 */
        GetSiteCategoryResponse200: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["SiteEnvelope"] & {
                    data?: components["schemas"]["SiteCategory"];
                };
            };
        };
        /** @description 操作结果。 */
        UpdateSiteCategoryResponse200: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["SiteEnvelope"] & {
                    data?: components["schemas"]["SiteCategory"];
                };
            };
        };
        /** @description 操作结果。 */
        ArchiveSiteCategoryResponse200: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["SiteEnvelope"] & {
                    data?: null;
                };
            };
        };
        /** @description 操作结果。 */
        ListSitePagesResponse200: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["SiteEnvelope"] & {
                    data?: {
                        items: components["schemas"]["SitePage"][];
                        next_cursor: string | null;
                    };
                };
            };
        };
        /** @description 操作结果。 */
        CreateSitePageResponse201: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["SiteEnvelope"] & {
                    data?: components["schemas"]["SitePage"];
                };
            };
        };
        /** @description 操作结果。 */
        GetSitePageResponse200: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["SiteEnvelope"] & {
                    data?: components["schemas"]["SitePage"];
                };
            };
        };
        /** @description 操作结果。 */
        UpdateSitePageResponse200: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["SiteEnvelope"] & {
                    data?: components["schemas"]["SitePage"];
                };
            };
        };
        /** @description 操作结果。 */
        ArchiveSitePageResponse200: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["SiteEnvelope"] & {
                    data?: null;
                };
            };
        };
        /** @description 操作结果。 */
        ListSiteAccountsResponse200: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["SiteEnvelope"] & {
                    data?: {
                        items: components["schemas"]["SiteAccount"][];
                        next_cursor: string | null;
                    };
                };
            };
        };
        /** @description 操作结果。 */
        CreateSiteAccountResponse201: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["SiteEnvelope"] & {
                    data?: components["schemas"]["SiteAccount"];
                };
            };
        };
        /** @description 操作结果。 */
        GetSiteAccountResponse200: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["SiteEnvelope"] & {
                    data?: components["schemas"]["SiteAccount"];
                };
            };
        };
        /** @description 操作结果。 */
        UpdateSiteAccountResponse200: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["SiteEnvelope"] & {
                    data?: components["schemas"]["SiteAccount"];
                };
            };
        };
        /** @description 操作结果。 */
        ArchiveSiteAccountResponse200: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["SiteEnvelope"] & {
                    data?: null;
                };
            };
        };
        /** @description 操作结果。 */
        StartSiteAnalysisResponse202: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["SiteEnvelope"] & {
                    data?: components["schemas"]["SiteTask"];
                };
            };
        };
        /** @description 操作结果。 */
        StartSiteLoginResponse202: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["SiteEnvelope"] & {
                    data?: components["schemas"]["SiteTask"];
                };
            };
        };
        /** @description 操作结果。 */
        StartSiteTrialResponse202: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["SiteEnvelope"] & {
                    data?: components["schemas"]["SiteTask"];
                };
            };
        };
        /** @description 操作结果。 */
        GetSiteTaskResponse200: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["SiteEnvelope"] & {
                    data?: components["schemas"]["SiteTask"];
                };
            };
        };
        /** @description 操作结果。 */
        CancelSiteTaskResponse200: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["SiteEnvelope"] & {
                    data?: components["schemas"]["SiteTask"];
                };
            };
        };
        /** @description 操作结果。 */
        ConfirmSiteAnalysisResponse200: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["SiteEnvelope"] & {
                    data?: components["schemas"]["SiteReceipt"];
                };
            };
        };
        /** @description 操作结果。 */
        ControlSiteLoginResponse200: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["SiteEnvelope"] & {
                    data?: {
                        accepted: boolean;
                    };
                };
            };
        };
        /** @description 操作结果。 */
        GetSiteLoginFrameResponse200: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["SiteEnvelope"] & {
                    data?: components["schemas"]["SiteFrame"];
                };
            };
        };
        /** @description 操作结果。 */
        ObserveSiteLoginResponse200: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["SiteEnvelope"] & {
                    data?: {
                        [key: string]: unknown;
                    };
                };
            };
        };
        /** @description 操作结果。 */
        FinishSiteLoginResponse200: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["SiteEnvelope"] & {
                    data?: {
                        [key: string]: unknown;
                    };
                };
            };
        };
        /** @description 操作结果。 */
        AcceptSiteTrialMethodResponse200: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["SiteEnvelope"] & {
                    data?: components["schemas"]["SitePage"];
                };
            };
        };
    };
    parameters: {
        SameOriginHeader: string;
        Limit: number;
        Cursor: string;
        ConfigId: string;
        ExpectedVersion: number;
        From: string;
        To: string;
        ProjectId: string;
        Operation: string;
        Status: "running" | "success" | "partial" | "empty" | "error" | "cancelled";
        Q: string;
        RecordId: string;
        CallOrigin: "business" | "debug" | "endpoint_test" | "proxy_test" | "cache_background" | "administrator";
        Capability: "search" | "reader" | "model";
        BusinessLanguage: string;
        CallStatus: "success" | "partial" | "empty" | "error" | "cancelled";
        Evaluation: "complete" | "incomplete" | "unscored" | "no_candidates" | "received" | "missing" | "model";
        EndpointId: string;
    };
    requestBodies: {
        StepSiteLoginAssistRequestBody: {
            content: {
                "application/json": components["schemas"]["SiteAssistStep"];
            };
        };
        PauseSiteLoginAssistRequestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        ApproveSiteLoginAssistRequestBody: {
            content: {
                "application/json": components["schemas"]["SiteAssistApproval"];
            };
        };
        CodeSiteLoginAssistRequestBody: {
            content: {
                "application/json": components["schemas"]["SiteAssistCode"];
            };
        };
        CreateSiteCategoryRequestBody: {
            content: {
                "application/json": components["schemas"]["SiteCategoryInput"];
            };
        };
        UpdateSiteCategoryRequestBody: {
            content: {
                "application/json": components["schemas"]["SiteCategoryInput"] & {
                    expected_version: number;
                };
            };
        };
        CreateSitePageRequestBody: {
            content: {
                "application/json": components["schemas"]["SitePageInput"];
            };
        };
        UpdateSitePageRequestBody: {
            content: {
                "application/json": components["schemas"]["SitePageInput"] & {
                    expected_version: number;
                };
            };
        };
        CreateSiteAccountRequestBody: {
            content: {
                "application/json": components["schemas"]["SiteAccountInput"];
            };
        };
        UpdateSiteAccountRequestBody: {
            content: {
                "application/json": components["schemas"]["SiteAccountInput"] & {
                    expected_version: number;
                };
            };
        };
        StartSiteAnalysisRequestBody: {
            content: {
                "application/json": components["schemas"]["SiteTaskInput"];
            };
        };
        StartSiteLoginRequestBody: {
            content: {
                "application/json": components["schemas"]["SiteTaskInput"];
            };
        };
        StartSiteTrialRequestBody: {
            content: {
                "application/json": components["schemas"]["SiteTaskInput"] & unknown;
            };
        };
        ConfirmSiteAnalysisRequestBody: {
            content: {
                "application/json": components["schemas"]["SiteConfirm"];
            };
        };
        ControlSiteLoginRequestBody: {
            content: {
                "application/json": components["schemas"]["SiteControl"];
            };
        };
        FinishSiteLoginRequestBody: {
            content: {
                "application/json": {
                    expected_identity: string;
                    selector?: string | null;
                    ref?: string | null;
                };
            };
        };
        AcceptSiteTrialMethodRequestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
    };
    headers: never;
    pathItems: never;
}
