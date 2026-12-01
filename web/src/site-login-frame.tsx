import { useEffect, useRef, useState, type PointerEvent } from "react";
import { Btn } from "./ui";
import { useApp } from "./state";
import type { LoginFrame } from "./site-login-types";

export function SiteLoginFrame({ frame, enabled, control }: {
  frame: LoginFrame; enabled: boolean; control: (value: Record<string, unknown>) => Promise<unknown>;
}) {
  const { t } = useApp();
  const [zoom, setZoom] = useState(false);
  const held = useRef<{ pointer: number; document: string; x: number; y: number } | undefined>(undefined);
  const target = useRef<HTMLDivElement>(null);
  function point(event: PointerEvent<HTMLImageElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(frame.viewport.width - 1, Math.floor((event.clientX - rect.left) * frame.viewport.width / rect.width))),
      y: Math.max(0, Math.min(frame.viewport.height - 1, Math.floor((event.clientY - rect.top) * frame.viewport.height / rect.height))),
    };
  }
  function release(event?: PointerEvent<HTMLImageElement>) {
    const previous = held.current;
    if (!previous) return;
    held.current = undefined;
    const coordinate = event ? point(event) : previous;
    void control({ kind: "pointer", phase: "up", document_id: previous.document, x: coordinate.x, y: coordinate.y, button: 0 });
    if (event?.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }
  useEffect(() => { if (!enabled || held.current?.document !== frame.document_id) release(); }, [enabled, frame.document_id]);
  useEffect(() => () => { held.current = undefined; }, []);
  return <>
    <div className="site-live-actions">
      <Btn small onPress={() => setZoom(value => !value)}>{zoom ? t("适应窗口", "Fit to window") : t("原始尺寸", "Original size")}</Btn>
      <span className="field-help">{t("点击画面后可输入、拖动或粘贴；放大后可滚动画面。", "Click the view to type, drag or paste. Scroll the enlarged view as needed.")}</span>
    </div>
    <div ref={target} className={"site-live-frame" + (zoom ? " site-live-frame-zoom" : "")} tabIndex={enabled ? 0 : -1}
      role="application" aria-label={t("站点浏览器画面", "Site browser view")} aria-disabled={!enabled}
      onKeyDown={event => {
        if (!enabled) return;
        const keys: Record<string, string> = { Enter: "Return", Backspace: "BackSpace", ArrowLeft: "Left", ArrowRight: "Right", ArrowUp: "Up", ArrowDown: "Down" };
        if (["Enter", "Tab", "Backspace", "Delete", "Escape", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) {
          event.preventDefault(); event.stopPropagation(); void control({ kind: "key", key: keys[event.key] || event.key });
        } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.nativeEvent.isComposing) {
          event.preventDefault(); void control({ kind: "text", text: event.key });
        }
      }}
      onPaste={event => { if (!enabled) return; event.preventDefault(); const text = event.clipboardData.getData("text"); if (text) void control({ kind: "text", text }); }}
      onCompositionEnd={event => { if (enabled && event.data) void control({ kind: "text", text: event.data }); }}>
      <img src={frame.frame} alt={t("当前站点画面，可点击和输入", "Current webpage. Click to interact.")}
        draggable={false} style={zoom ? { width: frame.viewport.width } : undefined}
        onPointerDown={event => {
          if (!enabled || event.button !== 0) return;
          event.preventDefault(); target.current?.focus({ preventScroll: true });
          const coordinate = point(event);
          held.current = { pointer: event.pointerId, document: frame.document_id, ...coordinate };
          event.currentTarget.setPointerCapture(event.pointerId);
          void control({ kind: "pointer", phase: "down", ...coordinate, button: 0 });
        }}
        onPointerMove={event => {
          if (!enabled || !held.current || held.current.pointer !== event.pointerId) return;
          const coordinate = point(event); Object.assign(held.current, coordinate);
          void control({ kind: "pointer", phase: "move", document_id: held.current.document, ...coordinate, button: 0 });
        }}
        onPointerUp={event => release(event)} onPointerCancel={event => release(event)}
        onLostPointerCapture={() => release()} />
      {!enabled && <div className="site-frame-busy" role="status">{t("Agent 正在操作，暂停后可手动接管。", "The agent is operating. Pause to take manual control.")}</div>}
    </div>
  </>;
}
