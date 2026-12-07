import type { LocalAutomationMcpTool } from "@openpond/contracts";
import { DropdownSelect } from "../DropdownSelect";
import { DetailSection } from "./ScheduledWorkDetailParts";
import { checkOptions, deliveryOptions, type DraftSteps } from "./local-automation-draft-fields";

function McpPicker({ label, connection, operation, connections, tools, onConnection, onOperation }: {
  label: string; connection: string; operation: string; connections: string[]; tools: LocalAutomationMcpTool[];
  onConnection(value: string): void; onOperation(value: string): void;
}) {
  return (
    <div className="scheduled-field-grid">
      <DropdownSelect label={`${label} MCP connection`} value={connection} onChange={onConnection} floating topLayer
        options={[{ value: "", label: "Choose an MCP connection" }, ...connections.map((name) => ({ value: name, label: name }))]} />
      <DropdownSelect label={`${label} MCP tool`} value={operation} onChange={onOperation} disabled={!connection || tools.length === 0} floating topLayer
        options={[{ value: "", label: "Choose a tool" }, ...tools.map(({ name }) => ({ value: name, label: name }))]} />
    </div>
  );
}

export function AutomationDraftSteps({ steps, update, connections, readTools, deliveryTools }: {
  steps: DraftSteps; update(value: Partial<DraftSteps>): void; connections: string[];
  readTools: LocalAutomationMcpTool[]; deliveryTools: LocalAutomationMcpTool[];
}) {
  const message = steps.delivery === "email" || steps.delivery === "slack";
  return (
    <>
      <DetailSection title="Check">
        <DropdownSelect label="Before Work" value={steps.check} options={checkOptions} floating topLayer
          onChange={(value) => update({ check: value as DraftSteps["check"] })} />
        {steps.check === "file" ? <div className="scheduled-field-grid">
          <label className="scheduled-field"><span>File in the Work folder</span><input value={steps.file} maxLength={1024} onChange={(event) => update({ file: event.target.value })} /></label>
          <label className="scheduled-field"><span>Last lines to read</span><input type="number" min={1} max={100} value={steps.lines} onChange={(event) => update({ lines: Number(event.target.value) })} /></label>
        </div> : null}
        {steps.check === "mcp" ? <>
          <McpPicker label="Read" connections={connections} connection={steps.checkConnection} tools={readTools} operation={steps.checkOperation}
            onConnection={(value) => update({ checkConnection: value, checkOperation: "" })}
            onOperation={(value) => update({ checkOperation: value })} />
          <label className="scheduled-field"><span>Tool arguments (JSON)</span><textarea spellCheck={false} maxLength={24_000} value={steps.checkArguments} onChange={(event) => update({ checkArguments: event.target.value })} /></label>
        </> : null}
        {steps.check === "none" ? null : <details>
          <summary>Only continue when a value matches</summary>
          <div className="scheduled-field-grid">
            <label className="scheduled-field"><span>Field path</span><input value={steps.conditionPath} placeholder="latest.status" onChange={(event) => update({ conditionPath: event.target.value })} /></label>
            <label className="scheduled-field"><span>Equals</span><input value={steps.conditionValue} placeholder="failure" onChange={(event) => update({ conditionValue: event.target.value })} /></label>
          </div>
        </details>}
      </DetailSection>
      <DetailSection title="Delivery">
        <DropdownSelect label="After Work" value={steps.delivery} options={deliveryOptions} floating topLayer
          onChange={(value) => update({ delivery: value as DraftSteps["delivery"], destination: "", deliveryOperation: "" })} />
        {message ? <>
          <McpPicker label="Delivery" connections={connections} connection={steps.deliveryConnection} tools={deliveryTools} operation={steps.deliveryOperation}
            onConnection={(value) => update({ deliveryConnection: value, deliveryOperation: "" })}
            onOperation={(value) => update({ deliveryOperation: value })} />
          <label className="scheduled-field">
            <span>{steps.delivery === "email" ? "Recipient email address" : "Slack channel ID"}</span>
            <input type={steps.delivery === "email" ? "email" : "text"} autoComplete="off" maxLength={254}
              value={steps.destination} onChange={(event) => update({ destination: event.target.value })} />
          </label>
          {steps.delivery === "email" ? <label className="scheduled-field"><span>Subject</span>
            <input maxLength={180} value={steps.subject} placeholder="Automation report" onChange={(event) => update({ subject: event.target.value })} />
          </label> : null}
        </> : null}
      </DetailSection>
    </>
  );
}
