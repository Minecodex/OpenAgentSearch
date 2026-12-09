import type { components } from "./generated/management";
export type SiteField = Omit<Required<components["schemas"]["SiteField"]>,"contract"> & Pick<components["schemas"]["SiteField"],"contract">;
export type SiteScope = "public" | "project";
type Ownership = { project_id: string | null; scope: SiteScope };
export type SiteCategory = Omit<components["schemas"]["SiteCategory"], "project_id" | "scope"> & Ownership;
export type SiteAccount = Omit<components["schemas"]["SiteAccount"], "project_id" | "scope"> & Ownership;
export type SitePage = Omit<components["schemas"]["SitePage"], "fields" | "project_id" | "scope"> & Ownership & {
  fields: SiteField[];
};
export type SiteCatalog = {
  categories: SiteCategory[];
  pages: SitePage[];
  accounts: SiteAccount[];
  available_accounts: SiteAccount[];
};
export type SiteTask = Omit<
  components["schemas"]["SiteTask"],
  "result" | "error" | "project_id" | "scope"
> & Ownership & { result: any; error?: { code: string; message: string; details?: any } | null };
export const sitePath = (project?: string | null) => project
  ? "/admin/v1/projects/" + encodeURIComponent(project)
  : "/admin/v1";
export function siteFieldLabel(fields: SiteField[], key: string, t: (zh:string,en:string)=>string) {
  const declared=fields.find(field=>field.key===key)?.label;if(declared)return declared;
  const common:Record<string,string>={city:t("城市","City"),country:t("国家或地区","Country or region"),date:t("日期","Date"),period:t("时段","Period"),time_period:t("时段","Period"),seat:t("席别","Seat class"),currency:t("币种","Currency"),origin:t("出发地","Origin"),destination:t("目的地","Destination")};
  return common[key] || key;
}
export function sitePageInput(page: Pick<SitePage, "name" | "url" | "country" | "fields" | "category_id" | "account_id" | "protected" | "enabled" | "allowed_origins" | "login_origins">) {
  return {
    name: page.name,
    url: page.url,
    country: page.country || "",
    fields: page.fields || [],
    category_id: page.category_id,
    account_id: page.protected ? page.account_id || null : null,
    protected: page.protected,
    enabled: page.enabled,
    allowed_origins: page.allowed_origins || [],
    login_origins: page.login_origins || [],
  };
}
export function siteAccountLabel(account: SiteAccount, t: (zh: string, en: string) => string) {
  return account.name + " · " + (account.scope === "public" ? t("公共", "Public") : t("本项目", "This project"));
}
export const countryCodes =
  "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW".split(
    " ",
  );
export function countryLabel(code: string, language: string) {
  return code
    ? new Intl.DisplayNames([language], { type: "region" }).of(code) || code
    : "";
}
