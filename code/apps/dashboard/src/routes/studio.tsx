import { useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { getTemplates, updateTemplate } from "@/lib/api/templates";
import { validateHtml, ApiError } from "@/lib/api";

export const Route = createFileRoute("/studio")({
  validateSearch: (search: Record<string, unknown>): { template?: number } => ({
    template:
      search.template !== undefined && search.template !== ""
        ? Number(search.template)
        : undefined,
  }),
  component: StudioPage,
});

interface SelectedInfo {
  path: number[];
  tag: string;
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

// Script injected into the sandboxed canvas iframe. It makes template
// elements selectable, draggable and text-editable, and reports changes to
// the parent window via postMessage. The iframe runs with
// sandbox="allow-scripts" (no allow-same-origin), so this script cannot
// touch the dashboard's origin.
const DESIGNER_SCRIPT = `
(function () {
  var selected = null;
  var overlay = null;
  var drag = null;

  function pathOf(el) {
    var path = [];
    var node = el;
    while (node && node !== document.body) {
      var parent = node.parentElement;
      if (!parent) break;
      path.unshift(Array.prototype.indexOf.call(parent.children, node));
      node = parent;
    }
    return path;
  }

  function elAt(path) {
    var node = document.body;
    for (var i = 0; i < path.length; i++) {
      if (!node || !node.children) return null;
      node = node.children[path[i]];
    }
    return node || null;
  }

  function describe(el) {
    var r = el.getBoundingClientRect();
    var b = document.body.getBoundingClientRect();
    return {
      path: pathOf(el),
      tag: el.tagName.toLowerCase(),
      text: (el.textContent || "").trim().slice(0, 300),
      x: Math.round(r.left - b.left),
      y: Math.round(r.top - b.top),
      width: Math.round(r.width),
      height: Math.round(r.height)
    };
  }

  function ensureOverlay() {
    if (overlay) return overlay;
    overlay = document.createElement("div");
    overlay.setAttribute("data-forma-studio-overlay", "");
    overlay.style.cssText =
      "position:fixed;z-index:2147483647;pointer-events:none;display:none;" +
      "border:2px solid #4f8cff;background:rgba(79,140,255,0.12);border-radius:2px;";
    document.body.appendChild(overlay);
    return overlay;
  }

  function showOverlay(el) {
    var o = ensureOverlay();
    var r = el.getBoundingClientRect();
    o.style.display = "block";
    o.style.left = r.left + "px";
    o.style.top = r.top + "px";
    o.style.width = r.width + "px";
    o.style.height = r.height + "px";
  }

  function hideOverlay() {
    if (overlay) overlay.style.display = "none";
  }

  function select(el, notify) {
    selected = el;
    showOverlay(el);
    if (notify !== false) {
      parent.postMessage({ source: "forma-studio", type: "select", info: describe(el) }, "*");
    }
  }

  function deselect(notify) {
    selected = null;
    hideOverlay();
    if (notify !== false) {
      parent.postMessage({ source: "forma-studio", type: "deselect" }, "*");
    }
  }

  document.addEventListener("click", function (e) {
    var el = e.target && e.target.closest ? e.target.closest("*") : null;
    if (!el || el === document.body || el === document.documentElement) {
      deselect();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    select(el);
  }, true);

  document.addEventListener("mousedown", function (e) {
    if (!selected || e.button !== 0) return;
    if (e.target !== selected && !selected.contains(e.target)) return;
    e.preventDefault();
    var rect = selected.getBoundingClientRect();
    var originParent = selected.offsetParent || document.body;
    var parentRect = originParent.getBoundingClientRect();
    var base = {
      x: e.clientX,
      y: e.clientY,
      left: rect.left - parentRect.left,
      top: rect.top - parentRect.top
    };
    drag = base;
    function onMove(ev) {
      if (!drag) return;
      selected.style.position = "absolute";
      selected.style.margin = "0";
      selected.style.left = Math.round(base.left + ev.clientX - base.x) + "px";
      selected.style.top = Math.round(base.top + ev.clientY - base.y) + "px";
      showOverlay(selected);
      parent.postMessage({ source: "forma-studio", type: "move", info: describe(selected) }, "*");
    }
    function onUp() {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
      drag = null;
    }
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  }, true);

  document.addEventListener("dblclick", function (e) {
    var el = e.target && e.target.closest ? e.target.closest("*") : null;
    if (!el || el === document.body || el === document.documentElement) return;
    e.preventDefault();
    e.stopPropagation();
    select(el);
    el.contentEditable = "true";
    el.focus();
    function onFocusOut() {
      el.removeEventListener("focusout", onFocusOut);
      el.contentEditable = "false";
      parent.postMessage({ source: "forma-studio", type: "text", info: describe(el) }, "*");
    }
    el.addEventListener("focusout", onFocusOut);
  }, true);

  window.addEventListener("message", function (e) {
    var msg = e.data;
    if (!msg || msg.source !== "forma-studio-parent") return;
    if (msg.type === "getHtml") {
      var clone = document.body.cloneNode(true);
      var ov = clone.querySelector("[data-forma-studio-overlay]");
      if (ov && ov.parentNode) ov.parentNode.removeChild(ov);
      var editable = clone.querySelectorAll("[contenteditable]");
      for (var i = 0; i < editable.length; i++) editable[i].removeAttribute("contenteditable");
      parent.postMessage({ source: "forma-studio", type: "html", html: clone.innerHTML }, "*");
    } else if (msg.type === "setText" && msg.path) {
      var el = elAt(msg.path);
      if (el) {
        el.textContent = msg.text;
        select(el);
      }
    } else if (msg.type === "selectPath" && msg.path) {
      var target = elAt(msg.path);
      if (target) select(target);
    }
  });

  parent.postMessage({ source: "forma-studio", type: "ready" }, "*");
})();
`;

function buildCanvasSrcDoc(templateHtml: string): string {
  const withoutScripts = templateHtml.replace(/<script[\s\S]*?<\/script\s*>/gi, "");
  return `<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8" />
    <style>
      html, body {
        margin: 0;
        padding: 0;
        background: #ffffff;
        overflow: auto;
      }
      *, *::before, *::after { box-sizing: border-box; }
    </style>
    <script>${DESIGNER_SCRIPT.replace(/<\/script/gi, "<\\/script")}</script>
  </head>
  <body>${withoutScripts}</body>
</html>`;
}

function StudioPage() {
  const search = Route.useSearch();
  const queryClient = useQueryClient();
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const htmlResolverRef = useRef<((html: string) => void) | null>(null);
  const [selectedId, setSelectedId] = useState<number | undefined>(search.template);
  const [selected, setSelected] = useState<SelectedInfo | null>(null);
  const [textDraft, setTextDraft] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ["templates"],
    queryFn: () => getTemplates(),
  });

  const templates = useMemo(() => data?.templates ?? [], [data]);
  const activeTemplate = useMemo(
    () => templates.find((t) => t.id === selectedId) ?? null,
    [templates, selectedId],
  );

  const srcDoc = useMemo(
    () => (activeTemplate ? buildCanvasSrcDoc(activeTemplate.content) : ""),
    [activeTemplate],
  );

  useEffect(() => {
    function onMessage(event: MessageEvent) {
      const msg = event.data;
      if (!msg || msg.source !== "forma-studio") return;
      if (msg.type === "select" || msg.type === "move" || msg.type === "text") {
        setSelected(msg.info as SelectedInfo);
        setTextDraft((msg.info as SelectedInfo).text);
      } else if (msg.type === "deselect") {
        setSelected(null);
        setTextDraft("");
      } else if (msg.type === "html") {
        if (htmlResolverRef.current) {
          htmlResolverRef.current(msg.html as string);
          htmlResolverRef.current = null;
        }
      }
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  useEffect(() => {
    setSelected(null);
    setTextDraft("");
    setStatus(null);
    setError(null);
  }, [selectedId]);

  function postToCanvas(message: Record<string, unknown>) {
    iframeRef.current?.contentWindow?.postMessage(
      { source: "forma-studio-parent", ...message },
      "*",
    );
  }

  function requestHtml(): Promise<string> {
    return new Promise((resolve, reject) => {
      htmlResolverRef.current = resolve;
      postToCanvas({ type: "getHtml" });
      setTimeout(() => {
        if (htmlResolverRef.current) {
          htmlResolverRef.current = null;
          reject(new Error("Canvas did not respond"));
        }
      }, 5000);
    });
  }

  function applyTextEdit() {
    if (!selected) return;
    postToCanvas({ type: "setText", path: selected.path, text: textDraft });
    setStatus("Text updated on canvas. Save to persist.");
  }

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!activeTemplate) throw new Error("No template selected");
      const html = await requestHtml();
      const validation = await validateHtml(html);
      if (!validation.valid) {
        throw new ApiError(
          `HTML validation failed: ${validation.errors.join("; ")}`,
          400,
        );
      }
      return updateTemplate(activeTemplate.id, html);
    },
    onSuccess: () => {
      setError(null);
      setStatus(`Template "${activeTemplate?.name}" saved.`);
      void queryClient.invalidateQueries({ queryKey: ["templates"] });
    },
    onError: (err) => {
      setStatus(null);
      setError(err instanceof Error ? err.message : "Failed to save template");
    },
  });

  return (
    <div className="flex h-svh flex-col gap-4 bg-background p-4 text-foreground md:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Studio</h1>
          <p className="text-sm text-muted-foreground">
            Edit a template by hand: click to select, drag to move, double-click to
            edit text. AI-generated templates live in the{" "}
            <Link to="/ai" className="text-primary hover:underline">
              AI Studio
            </Link>
            .
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={selectedId ?? ""}
            onChange={(e) =>
              setSelectedId(e.target.value === "" ? undefined : Number(e.target.value))
            }
            className="rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <option value="">Select a template...</option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <Button
            type="button"
            onClick={() => saveMutation.mutate()}
            disabled={!activeTemplate || saveMutation.isPending}
          >
            {saveMutation.isPending ? "Saving..." : "Save template"}
          </Button>
        </div>
      </header>

      {!activeTemplate ? (
        <Card>
          <CardContent className="p-6">
            {isLoading ? (
              <p className="text-sm text-muted-foreground">Loading templates...</p>
            ) : templates.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No templates yet. Upload one on the{" "}
                <Link to="/templates" className="text-primary hover:underline">
                  Templates
                </Link>{" "}
                page or generate one in the{" "}
                <Link to="/ai" className="text-primary hover:underline">
                  AI Studio
                </Link>
                .
              </p>
            ) : (
              <p className="text-sm text-muted-foreground">
                Pick a template above to edit it on the canvas.
              </p>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[1fr_280px]">
          <Card className="flex min-h-0 flex-col">
            <CardHeader>
              <CardTitle>Canvas</CardTitle>
              <CardDescription>
                {activeTemplate.name} — placeholders like {"{{ name }}"} stay intact
                and fill in when entries render.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex min-h-0 flex-1 flex-col gap-3">
              <div className="relative min-h-0 flex-1 overflow-auto rounded-lg border bg-white ring-1 ring-foreground/10">
                <iframe
                  key={activeTemplate.id}
                  ref={iframeRef}
                  title="Template designer canvas"
                  sandbox="allow-scripts"
                  srcDoc={srcDoc}
                  className="h-full min-h-[480px] w-full"
                />
              </div>
              {(status || error) && (
                <div
                  className={`rounded-md px-3 py-2 text-sm ${
                    error
                      ? "bg-destructive/10 text-destructive"
                      : "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300"
                  }`}
                >
                  {error ?? status}
                </div>
              )}
            </CardContent>
          </Card>

          <Card className="flex min-h-0 flex-col">
            <CardHeader>
              <CardTitle>Selection</CardTitle>
              <CardDescription>
                Click an element on the canvas to inspect or edit it.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              {selected ? (
                <>
                  <div className="flex flex-col gap-1 text-sm">
                    <p>
                      <span className="font-medium">Element:</span>{" "}
                      <code className="rounded bg-muted px-1 py-0.5 text-xs">
                        &lt;{selected.tag}&gt;
                      </code>
                    </p>
                    <p className="text-muted-foreground">
                      Position {selected.x}, {selected.y} · {selected.width}×
                      {selected.height}px
                    </p>
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="text-sm font-medium">Text content</label>
                    <textarea
                      value={textDraft}
                      onChange={(e) => setTextDraft(e.target.value)}
                      rows={4}
                      className="rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                    <Button type="button" variant="outline" onClick={applyTextEdit}>
                      Apply text
                    </Button>
                  </div>
                </>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Nothing selected. Click an element on the canvas, drag it to move
                  it, or double-click it to edit its text.
                </p>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
