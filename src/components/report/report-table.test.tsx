// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { buildReport } from "@/core/recommend/report";
import { fixtureInputs } from "@/test/reportFixture";
import { ReportTable } from "./report-table";

afterEach(cleanup);

const report = buildReport(fixtureInputs(), { bar: 0.9 });
const taskRows = () => [...document.querySelectorAll<HTMLElement>("tr[data-decision]")];

describe("ReportTable", () => {
  it("shows one row per task with the decision in words, not only colour", () => {
    render(<ReportTable clusters={report.clusters} />);
    const rows = taskRows();
    expect(rows).toHaveLength(2);
    const [triage, chat] = rows as [HTMLElement, HTMLElement];
    expect(within(triage).getByText("Ticket triage")).toBeTruthy();
    expect(within(triage).getByText("Switch")).toBeTruthy();
    expect(within(chat).getByText("Keep current")).toBeTruthy();
    expect(triage.dataset.decision).toBe("switch");
  });

  it("shows quality with its interval, cost before and after, and the saving", () => {
    render(<ReportTable clusters={report.clusters} />);
    const triage = taskRows()[0] as HTMLElement;
    expect(within(triage).getByText("small")).toBeTruthy();
    expect(triage.textContent).toContain("100.0%");
    expect(triage.textContent).toContain("100%–100%, n=20");
    expect(triage.textContent).toContain("$2.00 → $0.50");
    expect(triage.textContent).toContain("−75%");
    expect(triage.textContent).toContain("$0.27$0.27 to $0.27");
  });

  it("explains a kept task on a full-width row under it", () => {
    render(<ReportTable clusters={report.clusters} />);
    const chat = taskRows()[1] as HTMLElement;
    const why = chat.nextElementSibling as HTMLElement;
    expect(why.querySelector("td")?.getAttribute("colspan")).toBe("8");
    expect(why.textContent).toMatch(
      /Why the current model stays: quality 75% is below the bar of 90%.*\(closest candidate: small\)/,
    );
    expect(chat.textContent).toContain("(closest)");
    expect(within(chat).getByText("—")).toBeTruthy();
  });

  it("links to the cases only when given a link builder", () => {
    const { unmount } = render(<ReportTable clusters={report.clusters} />);
    expect(screen.queryAllByRole("link")).toHaveLength(0);
    unmount();
    render(<ReportTable clusters={report.clusters} caseHref={(c, m) => `/cases?c=${c}&m=${m}`} />);
    const links = screen.getAllByRole("link", { name: "Review cases" });
    expect(links.map((l) => l.getAttribute("href"))).toEqual([
      "/cases?c=triage&m=small",
      "/cases?c=chat&m=small",
    ]);
  });
});
