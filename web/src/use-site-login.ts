import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "./api";
import { sitePath, type SiteTask } from "./site-types";
import { SiteInputQueue } from "./site-input-queue";
import type { LoginFrame, LoginObservation, LoginProgress } from "./site-login-types";

type Input = Record<string, unknown>;
const ended = (state?: string) => ["complete", "error", "expired", "cancelled"].includes(state || "");
const networkFailure = (error: unknown) => error instanceof TypeError || error instanceof DOMException && error.name === "TimeoutError";

export function useSiteLogin({ project, id, input, close, saved }: {
  project: string; id: string; input?: Input; close: () => void; saved: () => void;
}) {
  const queryClient = useQueryClient();
  const [currentId, setCurrentId] = useState(id);
  const [connection, setConnection] = useState<"opening" | "live" | "disconnected">("opening");
  const [connectionAttempt, setConnectionAttempt] = useState(0);
  const [frame, setFrame] = useState<LoginFrame>();
  const [observation, setObservation] = useState<LoginObservation>();
  const [progress, setProgress] = useState<LoginProgress>();
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const [automatic, setAutomatic] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [receivedAt, setReceivedAt] = useState(0);
  const path = sitePath(project) + "/site-tasks/" + currentId;
  const callbacks = useRef({ close, saved }); callbacks.current = { close, saved };
  const requests = useRef(new Set<AbortController>());
  const deferredCancellation = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const mounted = useRef(true);
  const scope = useRef(path);
  const closed = useRef(false);
  const notified = useRef(false);
  const autoStarted = useRef(false);
  const autoStopped = useRef(false);
  const pendingStep = useRef("");
  const automatedRequest = useRef<AbortController | undefined>(undefined);
  const completionRequests = useRef(0);
  const viewUnavailable = useRef(false);
  const current = useRef({ path, live: false, document: "", automatic: false, progress: undefined as LoginProgress | undefined });

  const task = useQuery<SiteTask>({
    queryKey: ["site-task", project, currentId],
    queryFn: ({ signal }) => api(path, { signal }),
    enabled: !!currentId && !closed.current && connection !== "disconnected",
    retry: false,
    refetchInterval: query => ended(query.state.data?.state) || connection === "disconnected" ? false : 700,
  });
  const expired = task.data?.state === "expired" || !!task.data?.expires_at && Date.parse(task.data.expires_at) <= now;
  const terminal = expired || ended(task.data?.state);
  const live = !closed.current && !terminal && !task.error && task.data?.state === "waiting_user" && connection === "live" && !!frame && now - receivedAt < 5000;
  current.current = { path, live, document: frame?.document_id || "", automatic, progress };

  const request = useCallback(async <T,>(url: string, body?: Input, method = body ? "POST" : "GET", timeout = 25000, external?: AbortSignal): Promise<T> => {
    const controller = new AbortController();
    requests.current.add(controller);
    try {
      return await api<T>(url, {
        method,
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(timeout), ...(external ? [external] : [])]),
      });
    } finally { requests.current.delete(controller); }
  }, []);
  const stopInputs = useRef<() => void>(() => {});
  const disconnect = useCallback(() => {
    stopInputs.current();
    autoStopped.current = true;
    automatedRequest.current?.abort();
    setAutomatic(false);
    setConnection("disconnected"); setFrame(undefined); setObservation(undefined);
  }, []);
  const handleError = useCallback((value: unknown) => {
    if (!mounted.current || closed.current) return;
    if (networkFailure(value)) disconnect();
    else if (!(value instanceof DOMException && value.name === "AbortError")) setError(value);
  }, [disconnect]);
  const [queue] = useState(() => new SiteInputQueue(async (value, signal) => {
    const snapshot = current.current;
    if (!snapshot.live || value.document_id !== snapshot.document || value._scope !== snapshot.path) return;
    const { _scope, ...payload } = value;
    if (snapshot.progress?.mode === "auto") {
      await request(snapshot.path + "/assist/pause", {}, "POST", 10000, signal);
      if (!signal.aborted && mounted.current) setProgress(old => old ? { ...old, mode: "manual", state: "waiting_user", reason: "manual" } : old);
    }
    await request(snapshot.path + "/control", payload, "POST", 10000, signal);
  }));
  stopInputs.current = () => queue.invalidate();
  const complete = useCallback(() => {
    if (!mounted.current || closed.current || notified.current) return;
    notified.current = true; autoStopped.current = true; queue.invalidate();
    callbacks.current.saved();
  }, [queue]);
  const refreshOutcome = useCallback(async (expectedPath: string, signal?: AbortSignal) => {
    if (!mounted.current || closed.current || notified.current || scope.current !== expectedPath) return;
    const latest = await request<SiteTask>(expectedPath, undefined, "GET", 5000, signal);
    if (signal?.aborted || !mounted.current || closed.current || notified.current || scope.current !== expectedPath) return;
    if (latest.state === "complete") complete();
    else if (ended(latest.state)) queryClient.setQueryData(["site-task", project, currentId], latest);
    return latest;
  }, [request, complete, queryClient, project, currentId]);

  useEffect(() => { setCurrentId(id); }, [id]);
  useEffect(() => {
    const previousCancellation = deferredCancellation.current.get(path);
    if (previousCancellation) { clearTimeout(previousCancellation); deferredCancellation.current.delete(path); }
    mounted.current = true; closed.current = false; notified.current = false;
    scope.current = path; autoStarted.current = false; autoStopped.current = false; pendingStep.current = "";
    viewUnavailable.current = false;
    setFrame(undefined); setObservation(undefined); setProgress(undefined); setError(undefined);
    setConnection("opening"); setAutomatic(false);
    return () => {
      mounted.current = false; current.current.live = false; autoStopped.current = true;
      queue.invalidate();
      for (const controller of requests.current) controller.abort();
      if (!closed.current && !notified.current) {
        const timer = setTimeout(() => {
          deferredCancellation.current.delete(path);
          void api(path, { method: "DELETE", signal: AbortSignal.timeout(3000) }).catch(() => {});
        }, 0);
        deferredCancellation.current.set(path, timer);
      }
    };
  }, [path, queue]);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  useEffect(() => {
    if (task.error) disconnect();
  }, [task.error, disconnect]);
  useEffect(() => {
    if (!terminal) return;
    queue.invalidate(); autoStopped.current = true; automatedRequest.current?.abort();
    setFrame(undefined); setObservation(undefined); setAutomatic(false);
  }, [terminal, queue]);
  useEffect(() => {
    if (task.data?.state === "complete") complete();
  }, [task.data?.state, complete]);
  useEffect(() => {
    if (task.data?.state !== "waiting_user" || terminal || connection === "disconnected") return;
    const controller = new AbortController(); let timer: ReturnType<typeof setTimeout>;
    const expectedScope = path;
    async function refresh() {
      try {
        const [image, view] = await Promise.all([
          request<LoginFrame>(path + "/frame", undefined, "GET", 5000, controller.signal),
          request<LoginObservation>(path + "/observe", undefined, "GET", 5000, controller.signal),
        ]);
        if (controller.signal.aborted || scope.current !== expectedScope || closed.current) return;
        if (image.document_id === view.document_id) {
          viewUnavailable.current = false;
          setFrame(image); setObservation(view); setReceivedAt(Date.now()); setNow(Date.now()); setConnection("live");
        }
        timer = setTimeout(refresh, image.document_id === view.document_id ? 500 : 100);
      } catch (value) {
        if (!controller.signal.aborted) {
          // Closing the verified browser precedes publishing the task's terminal
          // state. Resolve that state before treating its lost view as a disconnect.
          queue.invalidate(); current.current.live = false; viewUnavailable.current = true;
          setFrame(undefined); setObservation(undefined); setConnection("opening");
          try {
            const latest = await refreshOutcome(expectedScope, controller.signal);
            if (controller.signal.aborted || scope.current !== expectedScope || closed.current || notified.current) return;
            if (ended(latest?.state)) return;
            if (latest && completionRequests.current > 0) {
              timer = setTimeout(refresh, 250); return;
            }
          } catch {
            if (controller.signal.aborted || scope.current !== expectedScope || closed.current) return;
          }
          handleError(value); disconnect();
        }
      }
    }
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
    // Connection changes to live do not restart an already-running poll loop.
  }, [path, task.data?.state, terminal, connectionAttempt, connection === "disconnected", request, handleError, disconnect, queue, refreshOutcome]);
  const run = useCallback(async (resume = false) => {
    if (current.current.automatic || !current.current.live || closed.current) return;
    const expectedScope = path;
    autoStopped.current = false; setAutomatic(true); setError(undefined);
    current.current.automatic = true;
    const controller = new AbortController(); automatedRequest.current = controller;
    try {
      let continueRun = true;
      while (continueRun && !autoStopped.current && !closed.current && scope.current === expectedScope) {
        const step = pendingStep.current || crypto.randomUUID(); pendingStep.current = step;
        let result: LoginProgress;
        completionRequests.current++;
        try { result = await request<LoginProgress>(path + "/assist", { step_id: step, ...(resume ? { resume: true } : {}) }, "POST", 30000, controller.signal); }
        finally { completionRequests.current--; }
        if (autoStopped.current || scope.current !== expectedScope || closed.current) break;
        pendingStep.current = ""; resume = false; setProgress(result);
        if (result.state === "complete") { complete(); break; }
        continueRun = result.state === "continue";
        if (continueRun && (viewUnavailable.current || !current.current.live)) {
          autoStopped.current = true; current.current.automatic = false; setAutomatic(false);
          try {
            const paused = await request<LoginProgress>(path + "/assist/pause", {}, "POST", 5000);
            if (scope.current === expectedScope && mounted.current && !closed.current && !notified.current) setProgress({ ...paused, mode: "manual" });
          } catch { /* The reconnect handshake also pauses before enabling input. */ }
          if (scope.current === expectedScope && mounted.current && !closed.current && !notified.current) disconnect();
          break;
        }
      }
    } catch (value) {
      if (!controller.signal.aborted) {
        try { if ((await refreshOutcome(expectedScope))?.state === "complete") return; } catch {}
        handleError(value);
      }
    }
    finally {
      if (automatedRequest.current === controller) automatedRequest.current = undefined;
      if (scope.current === expectedScope && mounted.current) { setAutomatic(false); current.current.automatic = false; }
    }
  }, [path, request, handleError, complete, disconnect, refreshOutcome]);
  useEffect(() => {
    if (live && task.data?.result?.assist_available && !autoStarted.current) {
      autoStarted.current = true;
      const expected = path;
      void request<LoginProgress>(path + "/assist").then(result => {
        if (!mounted.current || closed.current || scope.current !== expected) return;
        setProgress(result);
        if (result.state === "complete") complete();
        else if (result.state === "continue" && result.mode === "auto") void run();
      }).catch(handleError);
    }
  }, [path, live, task.data?.result?.assist_available, run, request, complete, handleError]);
  useEffect(() => {
    if (!live || automatic || !task.data?.result?.assist_available || !progress) return;
    const controller = new AbortController(); let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const result = await request<LoginProgress>(path + "/assist", undefined, "GET", 5000, controller.signal);
        if (controller.signal.aborted || closed.current) return;
        setProgress(result);
        if (result.state === "complete") { complete(); return; }
        if (result.state === "continue" && result.mode === "auto") { void run(); return; }
        timer = setTimeout(refresh, 1000);
      } catch (value) { if (!controller.signal.aborted) handleError(value); }
    }
    timer = setTimeout(refresh, 1000);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [path, live, automatic, task.data?.result?.assist_available, !!progress, request, run, complete, handleError]);

  const pause = useCallback(async () => {
    autoStopped.current = true; automatedRequest.current?.abort(); pendingStep.current = "";
    setAutomatic(false); current.current.automatic = false; queue.invalidate();
    try {
      const result = await request<LoginProgress>(path + "/assist/pause", {}, "POST", 10000);
      setProgress({ ...result, mode: "manual" });
    } catch (value) { handleError(value); }
  }, [path, queue, request, handleError]);
  function control(value: Input) {
    if (!current.current.live || current.current.automatic) return Promise.resolve();
    return queue.push({ document_id: current.current.document, ...value, _scope: path }).catch(handleError);
  }
  async function reconnect() {
    if (busy) return;
    setBusy(true); queue.invalidate(); setError(undefined);
    try {
      const result = await task.refetch();
      if (result.error) { disconnect(); return; }
      if (result.data?.state === "waiting_user") {
        const paused = await request<LoginProgress>(path + "/assist/pause", {}, "POST", 10000);
        setProgress({ ...paused, mode: "manual" });
      }
      setConnection("opening");
      setConnectionAttempt(value => value + 1);
    } catch (value) {
      handleError(value); disconnect();
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  async function restart() {
    const body = input || task.data?.input;
    if (!body || busy) return;
    setBusy(true); queue.invalidate(); autoStopped.current = true; automatedRequest.current?.abort();
    try {
      void api(path, { method: "DELETE", signal: AbortSignal.timeout(3000) }).catch(() => {});
      const created = await request<SiteTask>(sitePath(project) + "/site-login", body as Input);
      setCurrentId(created.id);
    } catch (value) { handleError(value); }
    finally { setBusy(false); }
  }
  function dismiss() {
    if (closed.current) return;
    closed.current = true; current.current.live = false; autoStopped.current = true; queue.invalidate();
    for (const controller of requests.current) controller.abort();
    void api(path, { method: "DELETE", signal: AbortSignal.timeout(3000) }).catch(() => {});
    callbacks.current.close();
  }
  async function verify(identity: string) {
    if (!current.current.live || automatic || !identity) return;
    setBusy(true); setError(undefined);
    completionRequests.current++;
    try { await request(path + "/finish", { expected_identity: identity }); complete(); }
    catch (value) {
      try { if ((await refreshOutcome(path))?.state === "complete") return; } catch {}
      handleError(value);
    }
    finally { completionRequests.current--; if (mounted.current) setBusy(false); }
  }
  async function approve() {
    const challenge = progress?.challenge;
    if (challenge?.kind !== "origin" || !current.current.live || busy) return;
    setBusy(true); setError(undefined);
    try {
      await request(path + "/assist/approve", { kind: challenge.kind, document_id: challenge.document_id, origin: challenge.origin, approved: true });
      await run(true);
    } catch (value) { handleError(value); }
    finally { if (mounted.current) setBusy(false); }
  }
  async function submitCode(value: string) {
    const challenge = progress?.challenge;
    if (!challenge || !current.current.live || busy) return;
    setBusy(true); setError(undefined);
    try {
      const result = await request<LoginProgress>(path + "/assist/code", { document_id: challenge.document_id, ref: challenge.ref, value });
      if (result?.state === "complete") complete();
      else await run(true);
    } catch (value) { handleError(value); }
    finally { if (mounted.current) setBusy(false); }
  }
  return { task, frame: live ? frame : undefined, observation, progress, live, terminal, expired, connection, now, error, busy, automatic,
    assistAvailable: !!task.data?.result?.assist_available, canRestart: !!(input || task.data?.input),
    control, pause, run, reconnect, restart, dismiss, verify, approve, submitCode };
}
