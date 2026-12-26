import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { ContentDoc } from "@/lib/question-bank-client";
import { ContentEditor } from "./content-editor";

function open() {
  const changed = vi.fn<(doc: ContentDoc, valid: boolean) => void>();
  render(<ContentEditor label="Question text" value={null} onChange={changed} imageSrc={(id) => id} />);
  return { stored: () => changed.mock.lastCall?.[0].blocks, field: screen.getByLabelText("Question text: paragraph") };
}

describe("Mathematical entry", () => {
  it("offers to convert pasted LaTeX and changes nothing until asked", async () => {
    const { stored, field } = open();
    await userEvent.click(field);
    await userEvent.paste("Energy is \\(E = mc^2\\)");
    expect(screen.getByText("This looks like mathematics")).toBeVisible();
    expect(stored()).toEqual([{ kind: "paragraph", children: [{ kind: "text", text: "Energy is \\(E = mc^{2}\\)".replace("^{2}", "^2") }] }]);
    await userEvent.click(screen.getByRole("button", { name: "Convert to mathematics" }));
    expect(stored()).toEqual([
      { kind: "paragraph", children: [{ kind: "text", text: "Energy is " }, { kind: "math", latex: "E = mc^2" }] },
    ]);
    expect(screen.queryByText("This looks like mathematics")).toBeNull();
  });

  it("keeps the text as typed when the author says so, and asks again only after a change", async () => {
    const { stored, field } = open();
    await userEvent.click(field);
    await userEvent.paste("The \\frac command");
    await userEvent.click(screen.getByRole("button", { name: "Keep as typed" }));
    expect(screen.queryByText("This looks like mathematics")).toBeNull();
    expect(stored()).toEqual([{ kind: "paragraph", children: [{ kind: "text", text: "The \\frac command" }] }]);
    await userEvent.type(field, "s");
    expect(screen.getByText("This looks like mathematics")).toBeVisible();
  });

  it("inserts symbols before any box was focused, at the end of the text", async () => {
    const { stored, field } = open();
    await userEvent.type(field, "Angle ");
    await userEvent.tab();
    await userEvent.click(screen.getByRole("button", { name: "Theta" }));
    expect(field).toHaveValue("Angle $\\theta$");
    expect(stored()).toEqual([{ kind: "paragraph", children: [{ kind: "text", text: "Angle " }, { kind: "math", latex: "\\theta" }] }]);
  });

  it("adds an equation from the toolbar and explains one that cannot be shown", async () => {
    const { stored } = open();
    await userEvent.click(screen.getByRole("button", { name: "Equation on its own line" }));
    const equation = screen.getByLabelText("Question text: equation (LaTeX)");
    await userEvent.click(equation);
    await userEvent.paste("\\frac{1");
    expect(screen.getByText(/This formula cannot be shown yet/)).toBeVisible();
    await userEvent.clear(equation);
    await userEvent.paste("$$F = ma$$");
    await userEvent.click(screen.getByRole("button", { name: "Remove them" }));
    expect(stored()).toEqual([{ kind: "math", latex: "F = ma" }]);
  });
});
