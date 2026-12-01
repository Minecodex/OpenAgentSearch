export type LoginChallenge = {
  kind: "agreement" | "origin" | "sms" | "qr" | "captcha" | "identity" | "unknown";
  document_id?: string;
  ref?: string;
  proof?: string;
  origin?: string;
  title?: string;
  links?: { label: string; url: string }[];
  destination_masked?: string;
};
export type LoginProgress = {
  state: "continue" | "waiting_user" | "complete" | "error";
  mode: "auto" | "manual";
  reason?: string;
  step?: string | number;
  revision?: string | number;
  steps?: number;
  sms_sent?: number;
  password_submits?: number;
  instruction?: string;
  challenge?: LoginChallenge;
};
export type LoginFrame = {
  document_id: string;
  frame: string;
  viewport: { width: number; height: number };
};
export type LoginObservation = {
  document_id: string;
  url?: string;
  controls?: { ref: string; type?: string; autocomplete?: string; tag?: string; label?: string; name?: string }[];
};
export function loginAddress(value?: string) {
  try {
    const url = new URL(value || "");
    return { origin: url.origin, path: url.pathname };
  } catch {
    return null;
  }
}
export function loginCountdown(expires?: string, now = Date.now()) {
  const seconds = Math.max(0, Math.ceil((Date.parse(expires || "") - now) / 1000));
  return Number.isFinite(seconds)
    ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
    : "";
}
