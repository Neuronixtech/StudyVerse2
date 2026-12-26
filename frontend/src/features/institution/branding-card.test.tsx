import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IdentityError } from "@/lib/identity-client";
import type { Branding } from "@/lib/institution-client";
import { BrandingCard } from "./branding-card";

const logo = { id: "logo-1", width: 300, height: 100 };
const file = (name = "logo.png", type = "image/png", size = 8) => new File([new Uint8Array(size)], name, { type });
const server = { onUpload: vi.fn(), onRemove: vi.fn(), onRename: vi.fn(), onReload: vi.fn() };
beforeEach(() => Object.values(server).forEach((f) => f.mockReset()));

/** The card as its pages use it: a confirmed change replaces what is shown. */
function open(start: Partial<Branding> = {}, owner = false) {
  function Page() {
    const [value, setValue] = useState<Branding>({ name: "Sunrise Academy", logo: null, edit: 3, ...start });
    return (
      <BrandingCard
        value={value}
        logoUrl={(id) => "/logos/" + id}
        onReload={server.onReload}
        onUpload={async (...args) => setValue(await server.onUpload(...args))}
        onRemove={async (...args) => setValue(await server.onRemove(...args))}
        onRename={owner ? async (...args) => setValue(await server.onRename(...args)) : undefined}
      />
    );
  }
  return render(<Page />);
}
const pick = (f: File) => fireEvent.change(screen.getByLabelText("Logo file"), { target: { files: [f] } });
const button = (name: string | RegExp) => screen.getByRole("button", { name });

describe("Paper branding", () => {
  it("uploads a logo with its progress, then shows it and says what it changes", async () => {
    let finish: (b: Branding) => void = () => {};
    let progress: (sent: number) => void = () => {};
    server.onUpload.mockImplementation((_logo, onProgress) => {
      progress = onProgress;
      return new Promise((resolve) => (finish = resolve));
    });
    open();
    expect(screen.getByText("No logo")).toBeVisible();
    pick(file());
    await waitFor(() => expect(server.onUpload).toHaveBeenCalled());
    expect(server.onUpload.mock.calls[0][0]).toEqual({ mimeType: "image/png", data: "AAAAAAAAAAA=", expectedEdit: 3 });
    progress(0.4);
    await waitFor(() => expect(screen.getByRole("progressbar", { name: "Logo upload" })).toHaveAttribute("aria-valuenow", "40"));
    expect(screen.getByText("Uploading… 40%")).toBeVisible();
    progress(1);
    expect(await screen.findByText("Checking the image…")).toBeVisible();
    finish({ name: "Sunrise Academy", logo, edit: 4 });
    expect(await screen.findByRole("img", { name: "Sunrise Academy logo" })).toHaveAttribute("src", "/logos/logo-1");
    expect(screen.getByRole("status")).toHaveTextContent("Logo saved. Drafts and new papers show it.");
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(button("Replace logo")).toBeEnabled();
    expect(screen.getByText(/Papers that are already finalized never change/)).toBeVisible();
  });

  it("refuses an unsuitable file before sending it, and shows the server's reason for one it refused", async () => {
    open();
    pick(file("logo.svg", "image/svg+xml"));
    expect(screen.getByRole("alert")).toHaveTextContent("Choose a PNG, JPEG or WebP image.");
    pick(file("logo.png", "image/png", 2 * 1024 * 1024 + 1));
    expect(screen.getByRole("alert")).toHaveTextContent("A logo can be at most 2 MB.");
    expect(server.onUpload).not.toHaveBeenCalled();
    server.onUpload.mockRejectedValue(new IdentityError(400, "This image is damaged and cannot be read.", "invalid_image"));
    pick(file());
    expect(await screen.findByText("This image is damaged and cannot be read.")).toBeVisible();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    expect(server.onReload).not.toHaveBeenCalled();
    // The same file can be chosen again.
    pick(file());
    await waitFor(() => expect(server.onUpload).toHaveBeenCalledTimes(2));
  });

  it("asks before removing the logo, and explains what keeps it", async () => {
    server.onRemove.mockResolvedValue({ name: "Sunrise Academy", logo: null, edit: 4 });
    open({ logo });
    await userEvent.click(button("Remove logo"));
    const dialog = screen.getByRole("dialog", { name: "Remove the logo?" });
    expect(dialog).toHaveTextContent("Papers that are already finalized keep their logo.");
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(server.onRemove).not.toHaveBeenCalled();
    await userEvent.click(button("Remove logo"));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove logo" }));
    expect(server.onRemove).toHaveBeenCalledWith(3);
    expect(await screen.findByText("No logo")).toBeVisible();
    // The button that was used is gone: the keyboard continues from the one beside it.
    await waitFor(() => expect(button("Upload logo")).toHaveFocus());
  });

  it("previews the name and logo on a sample paper without a platform footer", async () => {
    open({ logo });
    await userEvent.click(button("Preview on a paper"));
    const dialog = screen.getByRole("dialog", { name: "Your branding on a paper" });
    expect(within(dialog).getByRole("img", { name: "Sunrise Academy logo" })).toHaveAttribute("src", "/logos/logo-1");
    expect(within(dialog).getByRole("heading", { name: "Sample Examination Paper" })).toBeVisible();
    expect(within(dialog).getByRole("heading", { name: "Question 2" })).toBeVisible();
    expect(dialog.querySelector(".katex-error")).toBeNull();
    // The paper is longer than the dialog: the keyboard has to reach it to scroll.
    within(dialog).getByRole("button", { name: "Close dialog" }).focus();
    await userEvent.tab();
    expect(within(dialog).getByRole("region", { name: "Sample paper" })).toHaveFocus();
    expect(dialog.textContent).not.toMatch(/Powered by|no longer eligible/);
  });

  it("lets only the Owner change the name", async () => {
    const { unmount } = open();
    expect(screen.queryByLabelText(/Institution name/)).toBeNull();
    expect(screen.getByText(/Contact Photon Educare to change it/)).toBeVisible();
    unmount();
    server.onRename.mockResolvedValue({ name: "Sunrise College", logo: null, edit: 4 });
    open({}, true);
    const name = screen.getByLabelText(/Institution name/);
    expect(button("Save name")).toBeDisabled();
    await userEvent.clear(name);
    await userEvent.type(name, "  Sunrise College ");
    await userEvent.click(button("Save name"));
    expect(server.onRename).toHaveBeenCalledWith("Sunrise College", 3);
    expect(await screen.findByText("Name saved. Drafts and new papers show it.")).toBeVisible();
    expect(screen.getByLabelText(/Institution name/)).toHaveValue("Sunrise College");
  });

  it("loads the current branding when someone else changed it first", async () => {
    server.onRemove.mockRejectedValue(new IdentityError(409, "The institution changed since you loaded it.", "edit_conflict"));
    open({ logo });
    await userEvent.click(button("Remove logo"));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove logo" }));
    expect(await screen.findByText("The institution changed since you loaded it.")).toBeVisible();
    expect(server.onReload).toHaveBeenCalledOnce();
  });
});
