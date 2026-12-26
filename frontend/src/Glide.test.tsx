import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Glide } from "./Glide";
import { stubLayout } from "./stubLayout";

let finish: () => void;

beforeEach(() => {
  stubLayout();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function animate() {
  const finished = new Promise<void>((resolve) => {
    finish = resolve;
  });
  Element.prototype.getAnimations = () => [{ finished } as unknown as Animation];
}

function Panel({ text }: { text: string | null }) {
  return <Glide as="fold">{text && <p>{text}</p>}</Glide>;
}

test("closed content stays until it has glided away, and cannot be used", async () => {
  animate();
  const { rerender } = render(<Panel text="first" />);
  rerender(<Panel text={null} />);

  expect(screen.getByText("first").closest("[inert]")).toBeTruthy();
  await act(async () => {
    finish();
    await Promise.resolve();
  });
  expect(screen.queryByText("first")).toBeNull();
});

test("content that opens again while it glides away stays", async () => {
  animate();
  const { rerender } = render(<Panel text="first" />);
  rerender(<Panel text={null} />);
  rerender(<Panel text="second" />);
  await act(async () => {
    finish();
    await Promise.resolve();
  });

  expect(screen.getByText("second").closest("[inert]")).toBeNull();
  expect(screen.queryByText("first")).toBeNull();
});

test("without animations, it is gone at once", () => {
  const { rerender } = render(<Panel text="first" />);
  rerender(<Panel text={null} />);
  expect(screen.queryByText("first")).toBeNull();
});
