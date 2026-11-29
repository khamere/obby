import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import WorkflowLine from "../../src/components/message/WorkflowLine";
import useStore, { type AiWorkflow } from "../../src/store";

const serverId = "wf-srv";

const run: AiWorkflow = {
  id: "r1",
  serverId,
  channel: "#chan",
  senderNick: "HelperBot",
  name: "Summarise",
  state: "running",
  startedAt: Date.now(),
  updatedAt: Date.now(),
  steps: [],
  collapsed: true,
  dismissed: false,
  historical: false,
};

describe("WorkflowLine", () => {
  beforeEach(() => {
    useStore.setState({ aiWorkflows: { [serverId]: { r1: run } } });
  });
  afterEach(() => {
    cleanup();
    useStore.setState({ aiWorkflows: {} });
  });

  it("shows the run on a line from the bot that runs it", () => {
    render(
      <WorkflowLine
        serverId={serverId}
        workflowId="r1"
        senderNick="helperbot"
        isPending={false}
      />,
    );
    expect(screen.getByText("Summarise")).toBeTruthy();
  });

  it("shows nothing on a line from another nick that names the run", () => {
    const { container } = render(
      <WorkflowLine
        serverId={serverId}
        workflowId="r1"
        senderNick="mallory"
        isPending={false}
      />,
    );
    expect(container.textContent).toBe("");
  });
});
