import type { webhooks } from "./management-webhooks";
import type { components } from "./management-components";
import type { $defs } from "./management-$defs";
import type { operations } from "./management-operations";
import type { WithRequired } from "./management-WithRequired";
export interface paths {
    "/admin/v1/site-pages/{key}/node": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 读取网页查询脚本、可信参数契约和诊断。 */
        get: operations["getPublicSiteNode"];
        /** 检查 JavaScript 与契约后保存脚本，业务验收由作者负责。 */
        put: operations["savePublicSiteNode"];
        post?: never;
        /** 移除查询脚本并停用网页。 */
        delete: operations["removePublicSiteNode"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/site-pages/{key}/node-task": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 下载本站完整单文件 skill.md */
        get: operations["exportPublicSiteNodeTask"];
        put?: never;
        /** 下载本站完整单文件 skill.md */
        post: operations["preparePublicSiteNodeTask"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/site-pages/{key}/node-test": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Run a complete natural-language trial or parameter-only developer diagnostic */
        post: operations["testPublicSiteNode"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/projects/{project}/site-pages/{key}/node": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 读取网页查询脚本、可信参数契约和诊断。 */
        get: operations["getProjectSiteNode"];
        /** 检查 JavaScript 与契约后保存脚本，业务验收由作者负责。 */
        put: operations["saveProjectSiteNode"];
        post?: never;
        /** 移除查询脚本并停用网页。 */
        delete: operations["removeProjectSiteNode"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/projects/{project}/site-pages/{key}/node-task": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 下载本站完整单文件 skill.md */
        get: operations["exportProjectSiteNodeTask"];
        put?: never;
        /** 下载本站完整单文件 skill.md */
        post: operations["prepareProjectSiteNodeTask"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/projects/{project}/site-pages/{key}/node-test": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Run a complete natural-language trial or parameter-only developer diagnostic */
        post: operations["testProjectSiteNode"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/projects/{project}/site-tasks/{task}/assist": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 读取登录辅助进度 */
        get: operations["getSiteLoginAssist"];
        put?: never;
        /** 执行一个登录辅助步骤 */
        post: operations["stepSiteLoginAssist"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/projects/{project}/site-tasks/{task}/assist/pause": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 接管登录窗口 */
        post: operations["pauseSiteLoginAssist"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/projects/{project}/site-tasks/{task}/assist/approve": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 确认当前登录任务的凭据接收来源 */
        post: operations["approveSiteLoginAssist"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/projects/{project}/site-tasks/{task}/assist/code": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 输入本次收到的验证码 */
        post: operations["codeSiteLoginAssist"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/site-catalog": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 读取公共站点配置和登录状态。 */
        get: operations["getPublicSiteCatalog"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/site-categories": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 分页读取分类。 */
        get: operations["listPublicSiteCategorys"];
        put?: never;
        /** 创建分类。 */
        post: operations["createPublicSiteCategory"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/site-categories/{key}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 读取分类。 */
        get: operations["getPublicSiteCategory"];
        /** 更新分类并校验版本。 */
        put: operations["updatePublicSiteCategory"];
        post?: never;
        /** 归档分类，被引用时拒绝删除。 */
        delete: operations["archivePublicSiteCategory"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/site-pages": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 分页读取网页。 */
        get: operations["listPublicSitePages"];
        put?: never;
        /** 创建网页。 */
        post: operations["createPublicSitePage"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/site-pages/{key}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 读取网页。 */
        get: operations["getPublicSitePage"];
        /** 更新网页并校验版本。 */
        put: operations["updatePublicSitePage"];
        post?: never;
        /** 归档网页，被引用时拒绝删除。 */
        delete: operations["archivePublicSitePage"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/site-accounts": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 分页读取网站账号。 */
        get: operations["listPublicSiteAccounts"];
        put?: never;
        /** 创建网站账号。 */
        post: operations["createPublicSiteAccount"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/site-accounts/{key}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 读取网站账号。 */
        get: operations["getPublicSiteAccount"];
        /** 更新网站账号并校验版本。 */
        put: operations["updatePublicSiteAccount"];
        post?: never;
        /** 归档网站账号，被引用时拒绝删除。 */
        delete: operations["archivePublicSiteAccount"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/site-analysis": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * 启动网页分析任务。
         * @description 总执行预算为 300 秒，任务有效期为 360 秒。模型调用受剩余总预算和取消信号限制。试查最多尝试三轮，学到的参数化流程通过独立重放核验后自动保存并启用；需要扫码、验证码或人工确认时立即停止。流程失效后后台去重修复，成功恢复可用，失败停用；管理员修改或取消后旧任务不可回写。
         */
        post: operations["startPublicSiteAnalysis"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/site-login": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 启动网页登录任务。 */
        post: operations["startPublicSiteLogin"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/site-trials": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * 启动网页试查任务。
         * @description 总执行预算为 300 秒，任务有效期为 360 秒。模型调用受剩余总预算和取消信号限制。试查最多尝试三轮，学到的参数化流程通过独立重放核验后自动保存并启用；需要扫码、验证码或人工确认时立即停止。流程失效后后台去重修复，成功恢复可用，失败停用；管理员修改或取消后旧任务不可回写。
         */
        post: operations["startPublicSiteTrial"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/site-tasks/{task}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 读取本人创建的站点任务。 */
        get: operations["getPublicSiteTask"];
        put?: never;
        post?: never;
        /**
         * 取消站点任务并回收浏览器。
         * @description 登录任务由创建它的有效管理会话取消。撤销网站账号授权后仍可取消；登录取消回执仅返回任务元数据，input 为空对象，result、error、confirmed 为空。
         */
        delete: operations["cancelPublicSiteTask"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/site-tasks/{task}/confirm": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 原子确认分析草稿及其分类归属。重复确认返回原回执。 */
        post: operations["confirmPublicSiteAnalysis"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/site-tasks/{task}/control": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 向当前网页登录会话发送操作或凭据引用。 */
        post: operations["controlPublicSiteLogin"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/site-tasks/{task}/frame": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 读取当前网页登录画面，画面不归档。 */
        get: operations["getPublicSiteLoginFrame"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/site-tasks/{task}/observe": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 读取当前登录页的无秘密控件引用。 */
        get: operations["observePublicSiteLogin"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/site-tasks/{task}/finish": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 核验账号及受保护资源后保存加密 profile。 */
        post: operations["finishPublicSiteLogin"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/site-tasks/{task}/method": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 保存当前网页版本已验证的查询方法。 */
        post: operations["acceptPublicSiteTrialMethod"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/site-tasks/{task}/assist": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 读取登录辅助进度 */
        get: operations["getPublicSiteLoginAssist"];
        put?: never;
        /** 执行一个登录辅助步骤 */
        post: operations["stepPublicSiteLoginAssist"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/site-tasks/{task}/assist/pause": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 接管登录窗口 */
        post: operations["pausePublicSiteLoginAssist"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/site-tasks/{task}/assist/approve": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 确认当前登录任务的凭据接收来源 */
        post: operations["approvePublicSiteLoginAssist"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/site-tasks/{task}/assist/code": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 输入本次收到的验证码 */
        post: operations["codePublicSiteLoginAssist"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/site-settings": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 读取公共站点管理模型。 */
        get: operations["getPublicSiteSettings"];
        /**
         * 按版本配置或清除站点分析模型。
         * @description 模型列表中的设定、切换和取消共用此接口。未配置时，当前版本测试通过的首个可用生成模型自动选用；已有选择不会被后续测试覆盖。
         */
        put: operations["updatePublicSiteSettings"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/projects/{project}/site-catalog": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 读取项目站点配置和登录状态。 */
        get: operations["getSiteCatalog"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/projects/{project}/site-categories": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 分页读取分类。 */
        get: operations["listSiteCategorys"];
        put?: never;
        /** 创建分类。 */
        post: operations["createSiteCategory"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/projects/{project}/site-categories/{key}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 读取分类。 */
        get: operations["getSiteCategory"];
        /** 更新分类并校验版本。 */
        put: operations["updateSiteCategory"];
        post?: never;
        /** 归档分类，被引用时拒绝删除。 */
        delete: operations["archiveSiteCategory"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/projects/{project}/site-pages": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 分页读取网页。 */
        get: operations["listSitePages"];
        put?: never;
        /** 创建网页。 */
        post: operations["createSitePage"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/projects/{project}/site-pages/{key}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 读取网页。 */
        get: operations["getSitePage"];
        /** 更新网页并校验版本。 */
        put: operations["updateSitePage"];
        post?: never;
        /** 归档网页，被引用时拒绝删除。 */
        delete: operations["archiveSitePage"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/projects/{project}/site-accounts": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 分页读取网站账号。 */
        get: operations["listSiteAccounts"];
        put?: never;
        /** 创建网站账号。 */
        post: operations["createSiteAccount"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/projects/{project}/site-accounts/{key}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 读取网站账号。 */
        get: operations["getSiteAccount"];
        /** 更新网站账号并校验版本。 */
        put: operations["updateSiteAccount"];
        post?: never;
        /** 归档网站账号，被引用时拒绝删除。 */
        delete: operations["archiveSiteAccount"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/projects/{project}/site-analysis": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * 启动网页分析任务。
         * @description 总执行预算为 300 秒，任务有效期为 360 秒。模型调用受剩余总预算和取消信号限制。试查最多尝试三轮，学到的参数化流程通过独立重放核验后自动保存并启用；需要扫码、验证码或人工确认时立即停止。流程失效后后台去重修复，成功恢复可用，失败停用；管理员修改或取消后旧任务不可回写。
         */
        post: operations["startSiteAnalysis"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/projects/{project}/site-login": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 启动网页登录任务。 */
        post: operations["startSiteLogin"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/projects/{project}/site-trials": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * 启动网页试查任务。
         * @description 总执行预算为 300 秒，任务有效期为 360 秒。模型调用受剩余总预算和取消信号限制。试查最多尝试三轮，学到的参数化流程通过独立重放核验后自动保存并启用；需要扫码、验证码或人工确认时立即停止。流程失效后后台去重修复，成功恢复可用，失败停用；管理员修改或取消后旧任务不可回写。
         */
        post: operations["startSiteTrial"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/projects/{project}/site-tasks/{task}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 读取本人创建的站点任务。 */
        get: operations["getSiteTask"];
        put?: never;
        post?: never;
        /**
         * 取消站点任务并回收浏览器。
         * @description 登录任务由创建它的有效管理会话取消。撤销网站账号授权后仍可取消；登录取消回执仅返回任务元数据，input 为空对象，result、error、confirmed 为空。
         */
        delete: operations["cancelSiteTask"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/projects/{project}/site-tasks/{task}/confirm": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 原子确认分析草稿及其分类归属。重复确认返回原回执。 */
        post: operations["confirmSiteAnalysis"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/projects/{project}/site-tasks/{task}/control": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 向当前网页登录会话发送操作或凭据引用。 */
        post: operations["controlSiteLogin"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/projects/{project}/site-tasks/{task}/frame": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 读取当前网页登录画面，画面不归档。 */
        get: operations["getSiteLoginFrame"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/projects/{project}/site-tasks/{task}/observe": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 读取当前登录页的无秘密控件引用。 */
        get: operations["observeSiteLogin"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/projects/{project}/site-tasks/{task}/finish": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 核验账号及受保护资源后保存加密 profile。 */
        post: operations["finishSiteLogin"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/projects/{project}/site-tasks/{task}/method": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 保存当前网页版本已验证的查询方法。 */
        post: operations["acceptSiteTrialMethod"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/diagnostics": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 运行状态与诊断丢弃计数 */
        get: operations["runtimeDiagnostics"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/session": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 恢复会话 */
        get: operations["getSession"];
        put?: never;
        /** 登录 */
        post: operations["login"];
        /** 注销 */
        delete: operations["logout"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/settings/retention": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 查看全局历史保留设置 */
        get: operations["getHistoryRetention"];
        /** 统一修改所有项目新记录的历史保留天数 */
        put: operations["updateHistoryRetention"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/projects": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 分页查询项目 */
        get: operations["listProject"];
        put?: never;
        /** 创建项目 */
        post: operations["createProject"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/projects/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 读取项目 */
        get: operations["getProject"];
        /** 更新项目 */
        put: operations["updateProject"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/endpoints": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * 分页查询接入点
         * @description 包含两个稳定的 Firefox 系统能力及其就绪 Pod 数，项目引用能力 ID。
         */
        get: operations["listEndpoint"];
        put?: never;
        /**
         * 创建接入点
         * @description 创建手工配置的原生服务或模型接入点。内置浏览器能力由系统提供。
         */
        post: operations["createEndpoint"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/endpoints/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 读取接入点 */
        get: operations["getEndpoint"];
        /**
         * 更新接入点
         * @description 变更手工配置的接入点。内置 Firefox 执行成员由部署副本自动同步。
         */
        put: operations["updateEndpoint"];
        post?: never;
        /**
         * 检查引用并归档接入点
         * @description 系统内置能力受保护；对其执行写入或归档返回 409。
         */
        delete: operations["deleteEndpoint"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/endpoints/{id}/test": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * 测试已保存的接入点
         * @description 保存当前版本测试回执；站点分析模型未配置时，首个通过测试的可用生成模型自动选用。已有选择不被覆盖，过期版本、已归档或被较新回执取代的测试不触发绑定。
         */
        post: operations["testEndpoint"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/proxies": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 分页查询VPN 代理 */
        get: operations["listProxy"];
        put?: never;
        /** 创建VPN 代理 */
        post: operations["createProxy"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/proxies/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 读取VPN 代理 */
        get: operations["getProxy"];
        /** 更新VPN 代理 */
        put: operations["updateProxy"];
        post?: never;
        /** 检查引用并归档VPN 代理 */
        delete: operations["deleteProxy"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/proxies/{id}/test": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 测试已保存的VPN 代理 */
        post: operations["testProxy"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/proxy-pools": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 分页查询代理池 */
        get: operations["listPool"];
        put?: never;
        /** 创建代理池 */
        post: operations["createPool"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/proxy-pools/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 读取代理池 */
        get: operations["getPool"];
        /** 更新代理池 */
        put: operations["updatePool"];
        post?: never;
        /** 检查引用并归档代理池 */
        delete: operations["deletePool"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/projects/{id}/key": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 轮换项目 Key */
        post: operations["rotateProjectKey"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/language-routes": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 读取语言优先映射 */
        get: operations["getLanguageRoutes"];
        /** 替换语言优先映射 */
        put: operations["putLanguageRoutes"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/projects/{id}/debug/list": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 按项目调试 List */
        post: operations["debugList"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/projects/{id}/debug/content": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 按项目调试 Content */
        post: operations["debugContent"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/projects/{id}/debug/summary": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 按项目调试 Summary */
        post: operations["debugSummary"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/requests": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 查询请求记录 */
        get: operations["listRequests"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/requests/aggregates": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 全窗请求汇总 */
        get: operations["aggregateRequests"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/requests/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 请求概况 */
        get: operations["getRequestDetail"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/requests/{id}/cancel": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 取消可见的在途请求 */
        post: operations["cancelRequest"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/requests/{id}/evidence": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 请求来源与分段 */
        get: operations["getEvidence"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/requests/{id}/spans/{span_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 请求单步载荷 */
        get: operations["getSpanDetail"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/requests/{id}/replay/{material_id}/layout": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * 读取单份归档网页的静态布局
         * @description 校验管理会话、请求归属、材料归属及保留期。父页按需取得 JSON，以隔离 iframe 显示其中的 srcdoc。
         */
        get: operations["getReplayLayout"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/requests/{id}/replay/{material_id}/document": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * 将当次已归档的 HTML 转为网页 Markdown 和纯文本
         * @description 按请求、材料、保留期及当前站点授权读取。只转换已保存的 HTML，不重新访问网站。结果描述页面正文，独立于核验摘录和来源分段的字符坐标。
         */
        get: operations["getReplayDocument"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/requests/{id}/export": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 请求脱敏导出 */
        get: operations["getExport"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/endpoint-calls": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * 查询上游尝试
         * @description Firefox 搜索切换引擎时分别记录 Google 和百度调用，百度调用在 browser_job.engine_fallback 中关联触发切换的 Google 调用。
         */
        get: operations["listCalls"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/endpoint-calls/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 调用详情 */
        get: operations["getCall"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/endpoint-statistics": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 按窗口聚合 */
        get: operations["getStatistics"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/health/live": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Live */
        get: operations["healthLive"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/health/ready": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Ready */
        get: operations["healthReady"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/cache/overview": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 缓存库存、命中及任务消费概览 */
        get: operations["cacheOverview"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/cache/tasks": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 查询缓存后台任务 */
        get: operations["cacheTasks"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/cache/tasks/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 查看缓存任务阶段和版本 */
        get: operations["cacheTask"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/settings/cache-concurrency": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 后台浏览器并发 */
        get: operations["getCacheConcurrency"];
        /** 修改后台浏览器并发 */
        put: operations["putCacheConcurrency"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/settings/cache-policy": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 系统双热点默认策略 */
        get: operations["getCachePolicy"];
        /** 修改系统双热点默认策略 */
        put: operations["putCachePolicy"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/v1/settings/cache-model-budgets": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 后台模型预算 */
        get: operations["getCacheModelBudget"];
        /** 修改后台模型预算 */
        put: operations["putCacheModelBudget"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
}
