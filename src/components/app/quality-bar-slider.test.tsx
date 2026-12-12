// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COMMIT_DELAY_MS, QualityBarSlider } from "./quality-bar-slider";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const slider = () => screen.getByRole("slider", { name: "Quality bar" }) as HTMLInputElement;

describe("QualityBarSlider", () => {
  it("is a labelled range input showing the value as a percent", () => {
    render(<QualityBarSlider value={0.92} />);
    expect(slider().value).toBe("0.92");
    expect(slider().min).toBe("0.8");
    expect(slider().max).toBe("0.99");
    expect(screen.getByText("92%")).toBeTruthy();
    expect(slider().getAttribute("aria-valuetext")).toMatch(/^92% of cases/);
  });

  it("updates on every move but commits once after the value rests", () => {
    const onChange = vi.fn();
    const onCommit = vi.fn();
    render(<QualityBarSlider value={0.92} onChange={onChange} onCommit={onCommit} />);
    fireEvent.change(slider(), { target: { value: "0.9" } });
    fireEvent.change(slider(), { target: { value: "0.88" } });
    expect(onChange.mock.calls.map((c) => c[0])).toEqual([0.9, 0.88]);
    expect(screen.getByText("88%")).toBeTruthy();
    expect(onCommit).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(COMMIT_DELAY_MS));
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith(0.88);
  });

  it("does not commit when the value comes back to where it was", () => {
    const onCommit = vi.fn();
    render(<QualityBarSlider value={0.92} onCommit={onCommit} />);
    fireEvent.change(slider(), { target: { value: "0.95" } });
    fireEvent.change(slider(), { target: { value: "0.92" } });
    act(() => vi.advanceTimersByTime(COMMIT_DELAY_MS));
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("follows a new value from its parent and marks the sensitivity bars", () => {
    const { rerender } = render(<QualityBarSlider value={0.92} marks={[0.85, 0.9, 0.95]} />);
    rerender(<QualityBarSlider value={0.85} marks={[0.85, 0.9, 0.95]} />);
    expect(slider().value).toBe("0.85");
    const list = document.getElementById(slider().getAttribute("list") ?? "");
    expect(
      [...(list?.querySelectorAll("option") ?? [])].map((o) => o.getAttribute("label")),
    ).toEqual(["85%", "90%", "95%"]);
  });

  it("can be disabled", () => {
    render(<QualityBarSlider value={0.92} disabled />);
    expect(slider().disabled).toBe(true);
  });
});
