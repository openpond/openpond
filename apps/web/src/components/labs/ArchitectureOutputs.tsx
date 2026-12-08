import { useEffect, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { createModelArchitectureClient } from "openpond-sdk/training";
import { apiFetch } from "../../api/api-client";
import { useErrorToast } from "../../app/AppToastContext";
import { connectionQueryScope } from "../../lib/query-scope";
import { DropdownSelect } from "../DropdownSelect";
import type { ArchitectureInventoryTarget } from "./ArchitectureCard";
import BaseArchitecture from "./BaseArchitecture";
import ArchitectureExplorer from "./ArchitectureExplorer";

export default function ArchitectureOutputs({
  connection,
  teamId,
  modelProjectId,
  jobId,
  navigation,
  base,
}: ArchitectureInventoryTarget & {
  base?: { modelId: string; revision?: string | null } | null;
}) {
  const [selected, select] = useState("");
  const pages = useInfiniteQuery({
    queryKey: [
      "architecture-outputs",
      connectionQueryScope(connection),
      teamId,
      modelProjectId,
      jobId,
    ],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      createModelArchitectureClient((path) =>
        apiFetch(
          connection,
          path.replace("/training/models/", "/training/saved-models/"),
          {
            signal,
          },
        ),
      ).listArchitectureOutputs(
        { teamId, modelProjectId, jobId, cursor: pageParam },
        signal,
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    retry: false,
    gcTime: 0,
  });
  // Pin the first visible identity. A refresh must never silently replace a
  // selected checkpoint when a new output appears or access changes.
  const initial = pages.data?.pages[0]?.items[0]?.subject;
  const initialKey = initial ? JSON.stringify(initial) : "";
  useEffect(() => {
    if (initialKey) select((current) => current || initialKey);
  }, [initialKey]);
  const items = pages.data?.pages.flatMap((p) => p.items) ?? [];
  const pin = navigation?.location?.output;
  const item = items.find((i) =>
    pin
      ? navigation?.identity(i.subject) === pin
      : JSON.stringify(i.subject) === (selected || initialKey),
  );
  useEffect(() => {
    if (
      pin &&
      !item &&
      pages.hasNextPage &&
      !pages.isFetching &&
      !pages.isError
    )
      void pages.fetchNextPage();
  }, [
    pin,
    item,
    pages.hasNextPage,
    pages.isFetching,
    pages.isError,
    pages.fetchNextPage,
    pages.dataUpdatedAt,
  ]);
  useErrorToast(pages.error, { prefix: "Architecture" });
  if (pages.isError)
    return (
      <button
        type="button"
        className="training-button secondary"
        onClick={() =>
          void (pages.isFetchNextPageError
            ? pages.fetchNextPage()
            : pages.refetch())
        }
      >
        Retry loading outputs
      </button>
    );
  if (pages.isPending) return <p role="status">Finding accessible outputs…</p>;
  if (!items.length && !jobId && !pin && base)
    return <BaseArchitecture base={base} />;
  if (!items.length)
    return (
      <p>
        No accessible saved version or checkpoint was found for this selection.
      </p>
    );

  return (
    <>
      <DropdownSelect
        floating
        topLayer
        searchable
        label={jobId ? "Checkpoint" : "Model version"}
        value={JSON.stringify(item?.subject) ?? ""}
        triggerContent={item ? undefined : "Choose an output"}
        options={items.map(({ label, subject }) => {
          const digest = (
            subject.kind === "saved"
              ? subject.versionHash
              : subject.artifactHash
          ).slice(0, 12);
          return {
            label: label.endsWith(digest) ? label : label + " / " + digest,
            value: JSON.stringify(subject),
          };
        })}
        onChange={(key) => {
          const chosen = items.find((i) => JSON.stringify(i.subject) === key);
          if (navigation && chosen)
            navigation.navigate({
              output: navigation.identity(chosen.subject),
              section: "overview",
            });
          else select(key);
        }}
      />
      {pages.hasNextPage && (
        <button
          type="button"
          className="training-button secondary"
          disabled={pages.isFetchingNextPage}
          onClick={() => void pages.fetchNextPage()}
        >
          Load more outputs
        </button>
      )}
      {item ? (
        <ArchitectureExplorer
          key={JSON.stringify(item.subject)}
          connection={connection}
          teamId={teamId}
          modelProjectId={modelProjectId}
          navigation={navigation}
          subject={item.subject}
        />
      ) : (
        <p role="status">
          {pages.hasNextPage
            ? "Finding the selected output…"
            : "The selected output is unavailable. Choose an available output."}
        </p>
      )}
    </>
  );
}
