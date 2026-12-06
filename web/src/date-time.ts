export function localOffset(date = new Date()) {
  const minutes = -date.getTimezoneOffset();
  return (minutes < 0 ? "-" : "+") + String(Math.floor(Math.abs(minutes) / 60)).padStart(2, "0")
    + ":" + String(Math.abs(minutes) % 60).padStart(2, "0");
}
export function localTimestamp(date = new Date()) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, -1) + localOffset(date);
}
export function splitTimestamp(value: string) {
  const match = value.match(/^(.*)(Z|[+-]\d{2}:\d{2})$/);
  return { date: match?.[1] || "", offset: match?.[2] === "Z" ? "+00:00" : match?.[2] || localOffset() };
}

