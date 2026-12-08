import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createModelArchitectureClient,
  type ModelArchitectureRequest,
} from "openpond-sdk/training";
import { apiFetch } from "../../api/api-client";
import { useErrorToast } from "../../app/AppToastContext";
import { connectionQueryScope } from "../../lib/query-scope";
import { DropdownSelect } from "../DropdownSelect";
import type { ArchitectureTarget } from "./ArchitectureCard";
import { netronMessage } from "./architecture-message";
import "./architecture.css";

export function useNetronFrame() {
  return useQuery({
    queryKey: ["netron-frame", "dockable-inspector-v3"],
    networkMode: "always",
    staleTime: Infinity,
    queryFn: async ({ signal }) => {
      const response = await fetch("/netron/frame.txt?inspector=3", { signal });
      if (!response.ok) throw new Error("Viewer assets are unavailable.");
      return response.text();
    },
  });
}

export function Viewer({
  template,
  data,
  onNode,
}: {
  template: string;
  data: string;
  onNode: (id: string) => void;
}) {
  const [attempt, retry] = useState(0);
  const port = useRef<MessagePort | null>(null);
  const [status, setStatus] = useState<"loading" | "rendered" | "failed">(
    "loading",
  );
  useErrorToast(
    status === "failed" ? "Netron could not display this section." : null,
    {
      prefix: "Architecture",
    },
  );
  useEffect(
    () => () => {
      port.current?.close();
      port.current = null;
    },
    [],
  );
  return (
    <>
      {status === "loading" && <p role="status">Drawing graph…</p>}
      {status === "failed" && (
        <button
          type="button"
          className="training-button secondary"
          onClick={() => {
            setStatus("loading");
            retry((n) => n + 1);
          }}
        >
          Redraw graph
        </button>
      )}
      <iframe
        key={attempt}
        title="Netron architecture"
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        srcDoc={template.replace("APP_ORIGIN", location.origin)}
        onLoad={(event) => {
          port.current?.close();
          const channel = new MessageChannel();
          port.current = channel.port1;
          channel.port1.onmessage = ({ data: state }) => {
            if (port.current !== channel.port1) return;
            if (typeof state?.selectedNode === "string")
              onNode(state.selectedNode);
            else if (state === "ready") {
              channel.port1.postMessage({
                graph: data,
                placement: localStorage.getItem("architecture.inspector"),
              });
            } else if (
              state?.placement === "bottom" ||
              state?.placement === "right"
            ) {
              localStorage.setItem("architecture.inspector", state.placement);
            } else if (state === "rendered" || state === "failed")
              setStatus(state);
          };
          // The sandbox has an opaque origin. Only the frame receives this port.
          event.currentTarget.contentWindow?.postMessage(
            "openpond-architecture",
            "*",
            [channel.port2],
          );
        }}
      />
    </>
  );
}

export default function ArchitectureExplorer({
  connection,
  teamId,
  modelProjectId,
  subject,
  local,
  navigation,
}: ArchitectureTarget) {
  const panel = useRef<HTMLDialogElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [temporary, setTemporary] = useState<{
    section: string;
    descriptionHash?: string;
  }>({ section: "overview" });
  useEffect(() => {
    if (navigation && !navigation.location)
      navigation.pinDefault(navigation.identity(subject));
  }, [navigation, subject]);
  const selection = navigation
    ? {
        section: navigation.location?.section ?? "overview",
        descriptionHash: navigation.location?.descriptionHash,
      }
    : temporary;
  function select(next: typeof temporary) {
    if (navigation)
      navigation.navigate({ output: navigation.identity(subject), ...next });
    else setTemporary(next);
  }
  const [error, setError] = useState<unknown>(null);
  const target = { teamId, modelProjectId, subject, ...selection };
  const read = async (
    input: ModelArchitectureRequest,
    signal?: AbortSignal,
  ) => {
    return createModelArchitectureClient((path) =>
      local
        ? apiFetch(connection, "/v1/training/local-model-architecture", {
            method: "POST",
            body: JSON.stringify({
              ...local,
              section: input.section,
              descriptionHash: input.descriptionHash,
            }),
            signal,
          })
        : apiFetch(
            connection,
            path.replace("/training/models/", "/training/saved-models/"),
            {
              signal,
            },
          ),
    ).getArchitecture(input, signal);
  };
  const frame = useNetronFrame();
  const scope = connectionQueryScope(connection);
  const cache = useQueryClient();
  const queryKey = ["model-architecture", scope, local, target] as const;
  const query = useQuery({
    queryKey,
    // Device reads and bundled assets use loopback even without internet.
    networkMode: local ? "always" : "online",
    queryFn: ({ signal }) => read(target, signal),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: true,
    staleTime: 0,
  });
  useErrorToast(error ?? query.error ?? frame.error, {
    prefix: "Architecture",
  });
  function toggleExpanded(next: boolean) {
    const dialog = panel.current;
    if (!dialog) return;
    dialog.close();
    if (next) dialog.showModal();
    else dialog.show();
    setExpanded(next);
  }
  const graph = query.error ? undefined : query.data;
  const lifetime = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    const ctrl = new AbortController();
    lifetime.current = ctrl;
    return () => ctrl.abort();
  }, [
    scope,
    teamId,
    modelProjectId,
    selection.section,
    selection.descriptionHash,
    graph?.descriptionHash,
  ]);
  async function download() {
    if (!graph) return;
    const signal = lifetime.current?.signal;
    try {
      setError(null);
      const verified = await read(
        { ...target, descriptionHash: graph.descriptionHash },
        signal,
      );
      if (signal?.aborted) return;
      const url = URL.createObjectURL(
        new Blob([netronMessage(verified)], {
          type: "application/octet-stream",
        }),
      );
      const link = document.createElement("a");
      link.download =
        "architecture-" +
        graph.descriptionHash.slice(0, 12) +
        "-" +
        graph.section +
        ".netron";
      link.href = url;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch (reason) {
      if (!signal?.aborted) {
        // A failed export can indicate revoked access. Drop the previous graph.
        cache.removeQueries({ queryKey, exact: true });
        setError(reason);
      }
    }
  }
  if (error || query.error || frame.error)
    return (
      <button
        className="training-button secondary"
        type="button"
        onClick={() => {
          setError(null);
          setExpanded(false);
          select({ section: "overview" });
          void frame.refetch();
          if (selection.section === "overview") void query.refetch();
        }}
      >
        Reopen overview
      </button>
    );
  return (
    <dialog
      open
      ref={panel}
      aria-label="Model architecture"
      className="architecture-explorer"
      onCancel={(event) => {
        event.preventDefault();
        toggleExpanded(false);
      }}
    >
      {!graph || !frame.data ? (
        <p role="status">Loading architecture…</p>
      ) : (
        <>
          {graph.section !== "overview" && (
            <nav aria-label="Graph location">
              <button
                type="button"
                className="training-button secondary"
                onClick={() => select({ section: "overview" })}
              >
                Back to overview
              </button>
            </nav>
          )}
          <div className="training-result-heading">
            <DropdownSelect
              floating
              topLayer
              label="Graph section"
              value={graph.section}
              searchable
              options={graph.sections.map((s) => ({
                value: s.id,
                label: s.label,
              }))}
              onChange={(section) =>
                select({ section, descriptionHash: graph.descriptionHash })
              }
            />
            <button
              type="button"
              className="training-button secondary"
              onClick={() => toggleExpanded(!expanded)}
            >
              {expanded ? "Collapse" : "Expand"}
            </button>
            <button
              type="button"
              className="training-button secondary"
              onClick={() => void download()}
            >
              Download graph
            </button>
          </div>
          <p>
            {graph.base} / {graph.method} / {graph.coverage} coverage
          </p>
          {graph.nodes.some((node) => node.section) && (
            <p>
              Choose a layer in the graph or the section menu to inspect it.
            </p>
          )}
          {graph.nodes.length > 0 && (
            <Viewer
              key={graph.descriptionHash + graph.section}
              template={frame.data}
              data={netronMessage(graph)}
              onNode={(id) => {
                const section = graph.nodes.find(
                  (node) => node.id === id,
                )?.section;
                if (
                  section &&
                  section !== graph.section &&
                  graph.sections.some((s) => s.id === section)
                )
                  select({ section, descriptionHash: graph.descriptionHash });
              }}
            />
          )}
          <details>
            <summary>Coverage and section details</summary>
            <p>Base revision {graph.revision ?? "unknown"}</p>
            <p>
              Output{" "}
              {graph.subject.kind === "saved"
                ? graph.subject.versionHash
                : graph.subject.artifactHash}
            </p>
            {graph.notes.map((note) => (
              <p key={note}>{note}</p>
            ))}

            <p>
              Downloads include this section’s structure and metadata. Saved
              copies remain available after access changes.
            </p>
            {graph.nodes.map((n) => (
              <div key={n.id}>
                {n.section ? (
                  <button
                    type="button"
                    className="training-button secondary"
                    onClick={() =>
                      select({
                        section: n.section!,
                        descriptionHash: graph.descriptionHash,
                      })
                    }
                  >
                    {n.op}
                  </button>
                ) : (
                  <strong>{n.op}</strong>
                )}{" "}
                {n.id} {n.facts.join(", ")}
                {n.inputs.length > 0 && <div>Inputs {n.inputs.join(", ")}</div>}
                {n.tensors.map((t) => (
                  <div key={t.name}>
                    {t.name} {t.dtype} [{t.shape.join(" × ")}]
                  </div>
                ))}
              </div>
            ))}
          </details>
        </>
      )}
    </dialog>
  );
}
