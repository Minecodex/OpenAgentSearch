import type { paths } from "./management-paths";
import type { webhooks } from "./management-webhooks";
import type { components } from "./management-components";
import type { $defs } from "./management-$defs";
import type { WithRequired } from "./management-WithRequired";
export interface Part0 {
    getSiteLoginAssist: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                project: string;
                task: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: components["responses"]["GetSiteLoginAssistResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    stepSiteLoginAssist: {
        parameters: {
            query?: never;
            header: {
                "X-CSRF-Token": string;
            };
            path: {
                project: string;
                task: string;
            };
            cookie?: never;
        };
        requestBody: components["requestBodies"]["StepSiteLoginAssistRequestBody"];
        responses: {
            200: components["responses"]["StepSiteLoginAssistResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    pauseSiteLoginAssist: {
        parameters: {
            query?: never;
            header: {
                "X-CSRF-Token": string;
            };
            path: {
                project: string;
                task: string;
            };
            cookie?: never;
        };
        requestBody: components["requestBodies"]["PauseSiteLoginAssistRequestBody"];
        responses: {
            200: components["responses"]["PauseSiteLoginAssistResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    approveSiteLoginAssist: {
        parameters: {
            query?: never;
            header: {
                "X-CSRF-Token": string;
            };
            path: {
                project: string;
                task: string;
            };
            cookie?: never;
        };
        requestBody: components["requestBodies"]["ApproveSiteLoginAssistRequestBody"];
        responses: {
            200: components["responses"]["ApproveSiteLoginAssistResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    codeSiteLoginAssist: {
        parameters: {
            query?: never;
            header: {
                "X-CSRF-Token": string;
            };
            path: {
                project: string;
                task: string;
            };
            cookie?: never;
        };
        requestBody: components["requestBodies"]["CodeSiteLoginAssistRequestBody"];
        responses: {
            200: components["responses"]["CodeSiteLoginAssistResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    getPublicSiteCatalog: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: components["responses"]["GetSiteCatalogResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    listPublicSiteCategorys: {
        parameters: {
            query?: {
                limit?: number;
                cursor?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: components["responses"]["ListSiteCategorysResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    createPublicSiteCategory: {
        parameters: {
            query?: never;
            header: {
                "X-CSRF-Token": string;
            };
            path?: never;
            cookie?: never;
        };
        requestBody: components["requestBodies"]["CreateSiteCategoryRequestBody"];
        responses: {
            201: components["responses"]["CreateSiteCategoryResponse201"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    getPublicSiteCategory: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                key: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: components["responses"]["GetSiteCategoryResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    updatePublicSiteCategory: {
        parameters: {
            query?: never;
            header: {
                "X-CSRF-Token": string;
            };
            path: {
                key: string;
            };
            cookie?: never;
        };
        requestBody: components["requestBodies"]["UpdateSiteCategoryRequestBody"];
        responses: {
            200: components["responses"]["UpdateSiteCategoryResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    archivePublicSiteCategory: {
        parameters: {
            query: {
                expected_version: number;
            };
            header: {
                "X-CSRF-Token": string;
            };
            path: {
                key: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: components["responses"]["ArchiveSiteCategoryResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    listPublicSitePages: {
        parameters: {
            query?: {
                limit?: number;
                cursor?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: components["responses"]["ListSitePagesResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    createPublicSitePage: {
        parameters: {
            query?: never;
            header: {
                "X-CSRF-Token": string;
            };
            path?: never;
            cookie?: never;
        };
        requestBody: components["requestBodies"]["CreateSitePageRequestBody"];
        responses: {
            201: components["responses"]["CreateSitePageResponse201"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    getPublicSitePage: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                key: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: components["responses"]["GetSitePageResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    updatePublicSitePage: {
        parameters: {
            query?: never;
            header: {
                "X-CSRF-Token": string;
            };
            path: {
                key: string;
            };
            cookie?: never;
        };
        requestBody: components["requestBodies"]["UpdateSitePageRequestBody"];
        responses: {
            200: components["responses"]["UpdateSitePageResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    archivePublicSitePage: {
        parameters: {
            query: {
                expected_version: number;
            };
            header: {
                "X-CSRF-Token": string;
            };
            path: {
                key: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: components["responses"]["ArchiveSitePageResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    listPublicSiteAccounts: {
        parameters: {
            query?: {
                limit?: number;
                cursor?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: components["responses"]["ListSiteAccountsResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    createPublicSiteAccount: {
        parameters: {
            query?: never;
            header: {
                "X-CSRF-Token": string;
            };
            path?: never;
            cookie?: never;
        };
        requestBody: components["requestBodies"]["CreateSiteAccountRequestBody"];
        responses: {
            201: components["responses"]["CreateSiteAccountResponse201"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    getPublicSiteAccount: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                key: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: components["responses"]["GetSiteAccountResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    updatePublicSiteAccount: {
        parameters: {
            query?: never;
            header: {
                "X-CSRF-Token": string;
            };
            path: {
                key: string;
            };
            cookie?: never;
        };
        requestBody: components["requestBodies"]["UpdateSiteAccountRequestBody"];
        responses: {
            200: components["responses"]["UpdateSiteAccountResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    archivePublicSiteAccount: {
        parameters: {
            query: {
                expected_version: number;
            };
            header: {
                "X-CSRF-Token": string;
            };
            path: {
                key: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: components["responses"]["ArchiveSiteAccountResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    startPublicSiteAnalysis: {
        parameters: {
            query?: never;
            header: {
                "X-CSRF-Token": string;
            };
            path?: never;
            cookie?: never;
        };
        requestBody: components["requestBodies"]["StartSiteAnalysisRequestBody"];
        responses: {
            202: components["responses"]["StartSiteAnalysisResponse202"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    startPublicSiteLogin: {
        parameters: {
            query?: never;
            header: {
                "X-CSRF-Token": string;
            };
            path?: never;
            cookie?: never;
        };
        requestBody: components["requestBodies"]["StartSiteLoginRequestBody"];
        responses: {
            202: components["responses"]["StartSiteLoginResponse202"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    startPublicSiteTrial: {
        parameters: {
            query?: never;
            header: {
                "X-CSRF-Token": string;
            };
            path?: never;
            cookie?: never;
        };
        requestBody: components["requestBodies"]["StartSiteTrialRequestBody"];
        responses: {
            202: components["responses"]["StartSiteTrialResponse202"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    getPublicSiteTask: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                task: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: components["responses"]["GetSiteTaskResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    cancelPublicSiteTask: {
        parameters: {
            query?: never;
            header: {
                "X-CSRF-Token": string;
            };
            path: {
                task: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: components["responses"]["CancelSiteTaskResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    confirmPublicSiteAnalysis: {
        parameters: {
            query?: never;
            header: {
                "X-CSRF-Token": string;
            };
            path: {
                task: string;
            };
            cookie?: never;
        };
        requestBody: components["requestBodies"]["ConfirmSiteAnalysisRequestBody"];
        responses: {
            200: components["responses"]["ConfirmSiteAnalysisResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    controlPublicSiteLogin: {
        parameters: {
            query?: never;
            header: {
                "X-CSRF-Token": string;
            };
            path: {
                task: string;
            };
            cookie?: never;
        };
        requestBody: components["requestBodies"]["ControlSiteLoginRequestBody"];
        responses: {
            200: components["responses"]["ControlSiteLoginResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    getPublicSiteLoginFrame: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                task: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: components["responses"]["GetSiteLoginFrameResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    observePublicSiteLogin: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                task: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: components["responses"]["ObserveSiteLoginResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    finishPublicSiteLogin: {
        parameters: {
            query?: never;
            header: {
                "X-CSRF-Token": string;
            };
            path: {
                task: string;
            };
            cookie?: never;
        };
        requestBody: components["requestBodies"]["FinishSiteLoginRequestBody"];
        responses: {
            200: components["responses"]["FinishSiteLoginResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    acceptPublicSiteTrialMethod: {
        parameters: {
            query?: never;
            header: {
                "X-CSRF-Token": string;
            };
            path: {
                task: string;
            };
            cookie?: never;
        };
        requestBody: components["requestBodies"]["AcceptSiteTrialMethodRequestBody"];
        responses: {
            200: components["responses"]["AcceptSiteTrialMethodResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    getPublicSiteLoginAssist: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                task: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: components["responses"]["GetSiteLoginAssistResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    stepPublicSiteLoginAssist: {
        parameters: {
            query?: never;
            header: {
                "X-CSRF-Token": string;
            };
            path: {
                task: string;
            };
            cookie?: never;
        };
        requestBody: components["requestBodies"]["StepSiteLoginAssistRequestBody"];
        responses: {
            200: components["responses"]["StepSiteLoginAssistResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    pausePublicSiteLoginAssist: {
        parameters: {
            query?: never;
            header: {
                "X-CSRF-Token": string;
            };
            path: {
                task: string;
            };
            cookie?: never;
        };
        requestBody: components["requestBodies"]["PauseSiteLoginAssistRequestBody"];
        responses: {
            200: components["responses"]["PauseSiteLoginAssistResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    approvePublicSiteLoginAssist: {
        parameters: {
            query?: never;
            header: {
                "X-CSRF-Token": string;
            };
            path: {
                task: string;
            };
            cookie?: never;
        };
        requestBody: components["requestBodies"]["ApproveSiteLoginAssistRequestBody"];
        responses: {
            200: components["responses"]["ApproveSiteLoginAssistResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    codePublicSiteLoginAssist: {
        parameters: {
            query?: never;
            header: {
                "X-CSRF-Token": string;
            };
            path: {
                task: string;
            };
            cookie?: never;
        };
        requestBody: components["requestBodies"]["CodeSiteLoginAssistRequestBody"];
        responses: {
            200: components["responses"]["CodeSiteLoginAssistResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    getPublicSiteSettings: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 操作结果。 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SiteEnvelope"] & {
                        data?: components["schemas"]["SiteSettings"];
                    };
                };
            };
            /** @description 分类错误，按 Accept-Language 返回中文或英文。 */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SiteEnvelope"];
                };
            };
        };
    };
    updatePublicSiteSettings: {
        parameters: {
            query?: never;
            header: {
                "X-CSRF-Token": string;
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SiteSettingsInput"];
            };
        };
        responses: {
            /** @description 操作结果。 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SiteEnvelope"] & {
                        data?: components["schemas"]["SiteSettings"];
                    };
                };
            };
            /** @description 分类错误，按 Accept-Language 返回中文或英文。 */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SiteEnvelope"];
                };
            };
        };
    };
    getSiteCatalog: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                project: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: components["responses"]["GetSiteCatalogResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    listSiteCategorys: {
        parameters: {
            query?: {
                limit?: number;
                cursor?: string;
            };
            header?: never;
            path: {
                project: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: components["responses"]["ListSiteCategorysResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    createSiteCategory: {
        parameters: {
            query?: never;
            header: {
                "X-CSRF-Token": string;
            };
            path: {
                project: string;
            };
            cookie?: never;
        };
        requestBody: components["requestBodies"]["CreateSiteCategoryRequestBody"];
        responses: {
            201: components["responses"]["CreateSiteCategoryResponse201"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    getSiteCategory: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                project: string;
                key: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: components["responses"]["GetSiteCategoryResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    updateSiteCategory: {
        parameters: {
            query?: never;
            header: {
                "X-CSRF-Token": string;
            };
            path: {
                project: string;
                key: string;
            };
            cookie?: never;
        };
        requestBody: components["requestBodies"]["UpdateSiteCategoryRequestBody"];
        responses: {
            200: components["responses"]["UpdateSiteCategoryResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    archiveSiteCategory: {
        parameters: {
            query: {
                expected_version: number;
            };
            header: {
                "X-CSRF-Token": string;
            };
            path: {
                project: string;
                key: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: components["responses"]["ArchiveSiteCategoryResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    listSitePages: {
        parameters: {
            query?: {
                limit?: number;
                cursor?: string;
            };
            header?: never;
            path: {
                project: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: components["responses"]["ListSitePagesResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    createSitePage: {
        parameters: {
            query?: never;
            header: {
                "X-CSRF-Token": string;
            };
            path: {
                project: string;
            };
            cookie?: never;
        };
        requestBody: components["requestBodies"]["CreateSitePageRequestBody"];
        responses: {
            201: components["responses"]["CreateSitePageResponse201"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    getSitePage: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                project: string;
                key: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: components["responses"]["GetSitePageResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    updateSitePage: {
        parameters: {
            query?: never;
            header: {
                "X-CSRF-Token": string;
            };
            path: {
                project: string;
                key: string;
            };
            cookie?: never;
        };
        requestBody: components["requestBodies"]["UpdateSitePageRequestBody"];
        responses: {
            200: components["responses"]["UpdateSitePageResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    archiveSitePage: {
        parameters: {
            query: {
                expected_version: number;
            };
            header: {
                "X-CSRF-Token": string;
            };
            path: {
                project: string;
                key: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: components["responses"]["ArchiveSitePageResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    listSiteAccounts: {
        parameters: {
            query?: {
                limit?: number;
                cursor?: string;
            };
            header?: never;
            path: {
                project: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: components["responses"]["ListSiteAccountsResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    createSiteAccount: {
        parameters: {
            query?: never;
            header: {
                "X-CSRF-Token": string;
            };
            path: {
                project: string;
            };
            cookie?: never;
        };
        requestBody: components["requestBodies"]["CreateSiteAccountRequestBody"];
        responses: {
            201: components["responses"]["CreateSiteAccountResponse201"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    getSiteAccount: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                project: string;
                key: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: components["responses"]["GetSiteAccountResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    updateSiteAccount: {
        parameters: {
            query?: never;
            header: {
                "X-CSRF-Token": string;
            };
            path: {
                project: string;
                key: string;
            };
            cookie?: never;
        };
        requestBody: components["requestBodies"]["UpdateSiteAccountRequestBody"];
        responses: {
            200: components["responses"]["UpdateSiteAccountResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    archiveSiteAccount: {
        parameters: {
            query: {
                expected_version: number;
            };
            header: {
                "X-CSRF-Token": string;
            };
            path: {
                project: string;
                key: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: components["responses"]["ArchiveSiteAccountResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    startSiteAnalysis: {
        parameters: {
            query?: never;
            header: {
                "X-CSRF-Token": string;
            };
            path: {
                project: string;
            };
            cookie?: never;
        };
        requestBody: components["requestBodies"]["StartSiteAnalysisRequestBody"];
        responses: {
            202: components["responses"]["StartSiteAnalysisResponse202"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    startSiteLogin: {
        parameters: {
            query?: never;
            header: {
                "X-CSRF-Token": string;
            };
            path: {
                project: string;
            };
            cookie?: never;
        };
        requestBody: components["requestBodies"]["StartSiteLoginRequestBody"];
        responses: {
            202: components["responses"]["StartSiteLoginResponse202"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    startSiteTrial: {
        parameters: {
            query?: never;
            header: {
                "X-CSRF-Token": string;
            };
            path: {
                project: string;
            };
            cookie?: never;
        };
        requestBody: components["requestBodies"]["StartSiteTrialRequestBody"];
        responses: {
            202: components["responses"]["StartSiteTrialResponse202"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    getSiteTask: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                project: string;
                task: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: components["responses"]["GetSiteTaskResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    cancelSiteTask: {
        parameters: {
            query?: never;
            header: {
                "X-CSRF-Token": string;
            };
            path: {
                project: string;
                task: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: components["responses"]["CancelSiteTaskResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    confirmSiteAnalysis: {
        parameters: {
            query?: never;
            header: {
                "X-CSRF-Token": string;
            };
            path: {
                project: string;
                task: string;
            };
            cookie?: never;
        };
        requestBody: components["requestBodies"]["ConfirmSiteAnalysisRequestBody"];
        responses: {
            200: components["responses"]["ConfirmSiteAnalysisResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    controlSiteLogin: {
        parameters: {
            query?: never;
            header: {
                "X-CSRF-Token": string;
            };
            path: {
                project: string;
                task: string;
            };
            cookie?: never;
        };
        requestBody: components["requestBodies"]["ControlSiteLoginRequestBody"];
        responses: {
            200: components["responses"]["ControlSiteLoginResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    getSiteLoginFrame: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                project: string;
                task: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: components["responses"]["GetSiteLoginFrameResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    observeSiteLogin: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                project: string;
                task: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: components["responses"]["ObserveSiteLoginResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    finishSiteLogin: {
        parameters: {
            query?: never;
            header: {
                "X-CSRF-Token": string;
            };
            path: {
                project: string;
                task: string;
            };
            cookie?: never;
        };
        requestBody: components["requestBodies"]["FinishSiteLoginRequestBody"];
        responses: {
            200: components["responses"]["FinishSiteLoginResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    acceptSiteTrialMethod: {
        parameters: {
            query?: never;
            header: {
                "X-CSRF-Token": string;
            };
            path: {
                project: string;
                task: string;
            };
            cookie?: never;
        };
        requestBody: components["requestBodies"]["AcceptSiteTrialMethodRequestBody"];
        responses: {
            200: components["responses"]["AcceptSiteTrialMethodResponse200"];
            default: components["responses"]["SiteErrorResponse"];
        };
    };
    runtimeDiagnostics: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 调度、组件健康与进程内计数；不参与业务路由。 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["runtime-diagnostics.schema"];
                };
            };
        };
    };
    getSession: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 恢复会话 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AdminEnvelope"] & {
                        data?: components["schemas"]["Session"];
                    };
                };
            };
            default: components["responses"]["Failure"];
        };
    };
    login: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["SameOriginHeader"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["Login"];
            };
        };
        responses: {
            /** @description 登录 */
            200: {
                headers: {
                    /** @description 设置或清除 HttpOnly 管理会话。 */
                    "Set-Cookie"?: string;
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AdminEnvelope"] & {
                        data?: components["schemas"]["Session"];
                    };
                };
            };
            default: components["responses"]["Failure"];
        };
    };
    logout: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["SameOriginHeader"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 注销 */
            200: {
                headers: {
                    /** @description 设置或清除 HttpOnly 管理会话。 */
                    "Set-Cookie"?: string;
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AdminEnvelope"] & {
                        data?: null;
                    };
                };
            };
            default: components["responses"]["Failure"];
        };
    };
    getHistoryRetention: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: components["responses"]["HistoryRetention"];
            default: components["responses"]["Failure"];
        };
    };
    updateHistoryRetention: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["SameOriginHeader"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["RetentionWrite"];
            };
        };
        responses: {
            200: components["responses"]["HistoryRetention"];
            /** @description expected_version 与当前设置版本不匹配。 */
            409: components["responses"]["Failure"];
            default: components["responses"]["Failure"];
        };
    };
    listProject: {
        parameters: {
            query?: {
                limit?: components["parameters"]["Limit"];
                cursor?: components["parameters"]["Cursor"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 分页查询项目 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AdminEnvelope"] & {
                        data?: {
                            items: components["schemas"]["ProjectView"][];
                            next_cursor: string | null;
                        };
                    };
                };
            };
            default: components["responses"]["Failure"];
        };
    };
    createProject: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["SameOriginHeader"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ProjectCreate"];
            };
        };
        responses: {
            /** @description 创建项目 */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AdminEnvelope"] & {
                        data?: components["schemas"]["ProjectCreated"];
                    };
                };
            };
            default: components["responses"]["Failure"];
        };
    };
    getProject: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: components["parameters"]["ConfigId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 读取项目 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AdminEnvelope"] & {
                        data?: components["schemas"]["ProjectView"];
                    };
                };
            };
            default: components["responses"]["Failure"];
        };
    };
    updateProject: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["SameOriginHeader"];
            };
            path: {
                id: components["parameters"]["ConfigId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ProjectUpdate"];
            };
        };
        responses: {
            /** @description 更新项目 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AdminEnvelope"] & {
                        data?: components["schemas"]["ProjectView"];
                    };
                };
            };
            default: components["responses"]["Failure"];
        };
    };
    listEndpoint: {
        parameters: {
            query?: {
                limit?: components["parameters"]["Limit"];
                cursor?: components["parameters"]["Cursor"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 分页查询接入点 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AdminEnvelope"] & {
                        data?: {
                            items: components["schemas"]["EndpointView"][];
                            next_cursor: string | null;
                        };
                    };
                };
            };
            default: components["responses"]["Failure"];
        };
    };
    createEndpoint: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["SameOriginHeader"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["EndpointCreate"];
            };
        };
        responses: {
            /** @description 创建接入点 */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AdminEnvelope"] & {
                        data?: components["schemas"]["EndpointView"];
                    };
                };
            };
            default: components["responses"]["Failure"];
        };
    };
    getEndpoint: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: components["parameters"]["ConfigId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 读取接入点 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AdminEnvelope"] & {
                        data?: components["schemas"]["EndpointView"];
                    };
                };
            };
            default: components["responses"]["Failure"];
        };
    };
    updateEndpoint: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["SameOriginHeader"];
            };
            path: {
                id: components["parameters"]["ConfigId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["EndpointUpdate"];
            };
        };
        responses: {
            /** @description 更新接入点 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AdminEnvelope"] & {
                        data?: components["schemas"]["EndpointView"];
                    };
                };
            };
            default: components["responses"]["Failure"];
        };
    };
    deleteEndpoint: {
        parameters: {
            query: {
                expected_version: components["parameters"]["ExpectedVersion"];
            };
            header: {
                Origin: components["parameters"]["SameOriginHeader"];
            };
            path: {
                id: components["parameters"]["ConfigId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 检查引用并归档接入点 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AdminEnvelope"] & {
                        data?: components["schemas"]["Deleted"];
                    };
                };
            };
            default: components["responses"]["Failure"];
        };
    };
    testEndpoint: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["SameOriginHeader"];
            };
            path: {
                id: components["parameters"]["ConfigId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 测试已保存的接入点 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AdminEnvelope"] & {
                        data?: components["schemas"]["TestResult"];
                    };
                };
            };
            default: components["responses"]["Failure"];
        };
    };
    listProxy: {
        parameters: {
            query?: {
                limit?: components["parameters"]["Limit"];
                cursor?: components["parameters"]["Cursor"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 分页查询VPN 代理 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AdminEnvelope"] & {
                        data?: {
                            items: components["schemas"]["ProxyView"][];
                            next_cursor: string | null;
                        };
                    };
                };
            };
            default: components["responses"]["Failure"];
        };
    };
    createProxy: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["SameOriginHeader"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ProxyCreate"];
            };
        };
        responses: {
            /** @description 创建VPN 代理 */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AdminEnvelope"] & {
                        data?: components["schemas"]["ProxyView"];
                    };
                };
            };
            default: components["responses"]["Failure"];
        };
    };
    getProxy: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: components["parameters"]["ConfigId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 读取VPN 代理 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AdminEnvelope"] & {
                        data?: components["schemas"]["ProxyView"];
                    };
                };
            };
            default: components["responses"]["Failure"];
        };
    };
    updateProxy: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["SameOriginHeader"];
            };
            path: {
                id: components["parameters"]["ConfigId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ProxyUpdate"];
            };
        };
        responses: {
            /** @description 更新VPN 代理 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AdminEnvelope"] & {
                        data?: components["schemas"]["ProxyView"];
                    };
                };
            };
            default: components["responses"]["Failure"];
        };
    };
    deleteProxy: {
        parameters: {
            query: {
                expected_version: components["parameters"]["ExpectedVersion"];
            };
            header: {
                Origin: components["parameters"]["SameOriginHeader"];
            };
            path: {
                id: components["parameters"]["ConfigId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 检查引用并归档VPN 代理 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AdminEnvelope"] & {
                        data?: components["schemas"]["Deleted"];
                    };
                };
            };
            default: components["responses"]["Failure"];
        };
    };
    testProxy: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["SameOriginHeader"];
            };
            path: {
                id: components["parameters"]["ConfigId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 测试已保存的VPN 代理 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AdminEnvelope"] & {
                        data?: components["schemas"]["TestResult"];
                    };
                };
            };
            default: components["responses"]["Failure"];
        };
    };
}
