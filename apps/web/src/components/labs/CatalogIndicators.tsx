import type { MouseEvent, ReactNode } from "react";
import { Cloud, Folder, HardDrive } from "lucide-react";
import { useRunEvidenceTooltip } from "../training/useRunEvidenceTooltip";
import { labStatusTone, type LabStatusTone } from "./LabStatusBadge";
import "../training/run-flow-diagram.css";
import "../../styles/labs/catalog-indicators.css";

function CatalogIndicator({ label, children }: { label: string; children: ReactNode }) {
  const tooltip = useRunEvidenceTooltip(label);
  return <span className="catalog-indicator" role="img" aria-label={label} tabIndex={0} {...tooltip.triggerProps}>
    <span className="catalog-indicator-icon" aria-hidden>{children}</span>
    {tooltip.tooltip}
  </span>;
}

export function CatalogSourceIcon({ location, label }: {
  location: "local" | "hosted" | "combined" | "retained";
  label?: string;
}) {
  const labels = { local: "On this device", hosted: "Hosted", combined: "Local and hosted", retained: "Retained local evidence" };
  return <CatalogIndicator label={label ?? labels[location]}>
    {location === "combined" ? <span className="catalog-cloud-folder"><Folder size={14} /><Cloud size={9} /></span>
      : location === "hosted" ? <Cloud size={14} /> : location === "retained" ? <HardDrive size={14} /> : <Folder size={14} />}
  </CatalogIndicator>;
}

export function CatalogStatusDot({ label, value = label, tone }: {
  label: string; value?: string; tone?: LabStatusTone;
}) {
  const live = value.toLowerCase() === "running";
  return <CatalogIndicator label={label}><span data-live={live || undefined}
    className={`labs-status-dot ${live ? "positive" : tone ?? labStatusTone(value)}`} /></CatalogIndicator>;
}

export function CatalogText({ label, shortLabel, compact, onClick, disabled }: {
  label: string; shortLabel?: string; compact?: boolean; onClick?: (event: MouseEvent<HTMLButtonElement>) => void; disabled?: boolean;
}) {
  const tooltip = useRunEvidenceTooltip(label);
  const className = compact ? "catalog-text catalog-text-compact" : "catalog-text";
  return <>
    {onClick ? <button type="button" className={`${className} catalog-text-button`} disabled={disabled}
      onClick={onClick} {...tooltip.triggerProps}>{shortLabel ?? label}</button>
      : <span className={className} tabIndex={0} {...tooltip.triggerProps}>{shortLabel ?? label}</span>}
    {tooltip.tooltip}
  </>;
}
