import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { webcrypto } from "node:crypto";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FilePicker, PrivateDocuments } from "./FilePicker.jsx";
import { ApiError } from "./service.js";
beforeEach(() => vi.stubGlobal("crypto", webcrypto));
const id = "01K00000000000000000000001";
const fileReference = (index = 1, purpose = "event_image") => ({
  id: `01K0000000000000000000000${index}`,
  name: `synthetic-${index}.png`,
  mime_type: "image/png",
  size: 3,
  purpose,
  url: `/api/v2/files/01K0000000000000000000000${index}/content`,
});
describe("three-file gallery and authenticated supporting documents", () => {
  it("previews three files, removes/replaces a selection and emits only uploaded IDs", async () => {
    const onChange = vi.fn(),
      onBlocked = vi.fn();
    let count = 0;
    const runtime = {
      api: { uploadFile: vi.fn(async () => fileReference(++count)) },
      withVerifiedAccount: vi.fn((operation) => operation("synthetic-token")),
    };
    render(
      <FilePicker
        runtime={runtime}
        purpose="event_image"
        onChange={onChange}
        onBlocked={onBlocked}
      />,
    );
    const user = userEvent.setup();
    const input = screen.getByLabelText(/Event image/);
    await user.upload(
      input,
      [1, 2, 3].map(
        (number) =>
          new File(["abc"], `synthetic-${number}.png`, { type: "image/png" }),
      ),
    );
    expect(screen.getAllByAltText(/Selected event image/)).toHaveLength(3);
    expect(input).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Remove file 2" }));
    await user.upload(
      input,
      new File(["abc"], "synthetic-replacement.png", { type: "image/png" }),
    );
    await user.click(
      screen.getByRole("checkbox", { name: /sample files only/ }),
    );
    await user.click(
      screen.getByRole("button", { name: "Upload selected files" }),
    );
    await waitFor(() =>
      expect(runtime.api.uploadFile).toHaveBeenCalledTimes(3),
    );
    await waitFor(() => expect(onChange.mock.lastCall[0]).toHaveLength(3));
    expect(runtime.withVerifiedAccount).toHaveBeenCalledTimes(3);
  });
  it("locks an uncertain upload and prevents remove/re-upload/resend", async () => {
    const runtime = {
      api: {
        uploadFile: vi.fn().mockRejectedValue(new ApiError("network", "lost")),
      },
      withVerifiedAccount: (operation) => operation("synthetic"),
    };
    render(
      <FilePicker
        runtime={runtime}
        purpose="supporting_document"
        onChange={vi.fn()}
        onBlocked={vi.fn()}
      />,
    );
    const user = userEvent.setup();
    await user.upload(
      screen.getByLabelText(/Supporting documents/),
      new File(["abc"], "synthetic.pdf", { type: "application/pdf" }),
    );
    await user.click(
      screen.getByRole("checkbox", { name: /sample files only/ }),
    );
    await user.click(
      screen.getByRole("button", { name: "Upload selected files" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("unknown");
    expect(screen.queryByRole("button", { name: "Upload selected files" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Retry upload of/ })).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Remove file 1" }),
    ).toBeDisabled();
    expect(runtime.api.uploadFile).toHaveBeenCalledTimes(1);
  });
  it("fetches a private document with verified auth and revokes its Blob download URL", async () => {
    const file = {
      ...fileReference(1, "supporting_document"),
      mime_type: "application/pdf",
      name: "synthetic.pdf",
    };
    const blob = new Blob(["abc"], { type: "application/pdf" });
    const runtime = {
      api: { downloadSupportingDocument: vi.fn().mockResolvedValue(blob) },
      withVerifiedAccount: vi.fn((operation) => operation("synthetic-token")),
    };
    const revoke = vi.spyOn(URL, "revokeObjectURL");
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});
    render(<PrivateDocuments runtime={runtime} files={[file]} />);
    await userEvent.click(
      screen.getByRole("button", { name: "Download synthetic.pdf" }),
    );
    await waitFor(() =>
      expect(runtime.api.downloadSupportingDocument).toHaveBeenCalledWith(
        file,
        "synthetic-token",
        { signal: expect.any(AbortSignal) },
      ),
    );
    expect(click).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(revoke).toHaveBeenCalled());
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
});

it("previews chosen documents and replaces a rejected file while retaining successful references", async () => {
  const onChange = vi.fn();
  const onBlocked = vi.fn();
  const uploadFile = vi.fn(async (file) => {
    if (file.name === "reject.pdf") throw new ApiError("validation", "Please check the required fields and file limits.", 422);
    return {...fileReference(file.name === "good.png" ? 1 : 2, "supporting_document"),
      name: file.name, mime_type: file.type, size: file.size};
  });
  const runtime = {
    api: {uploadFile},
    withVerifiedAccount: (operation) => operation("synthetic"),
  };
  render(<FilePicker runtime={runtime} purpose="supporting_document" onChange={onChange} onBlocked={onBlocked} />);
  const user = userEvent.setup();
  await user.upload(screen.getByLabelText(/Supporting documents/), [
    new File(["abc"], "good.png", {type: "image/png"}),
    new File(["abc"], "reject.pdf", {type: "application/pdf"}),
  ]);
  expect(screen.getByAltText("Selected document image 1")).toHaveAttribute("src", expect.stringMatching(/^blob:/));
  expect(screen.getByRole("link", {name: "Download to view PDF"})).toHaveAttribute("download", "reject.pdf");
  expect(screen.getByText(/PDF · 3 B/)).toBeVisible();
  expect(onBlocked.mock.lastCall[0]).toBe(true);
  await user.click(screen.getByRole("checkbox", {name: /sample files only/}));
  await user.click(screen.getByRole("button", {name: "Upload selected files"}));
  expect(await screen.findByText("Upload failed")).toBeVisible();
  expect(onChange.mock.lastCall[0].map((file) => file.name)).toEqual(["good.png"]);
  await user.click(screen.getByRole("button", {name: "Replace file 2"}));
  expect(screen.getByText("reject.pdf")).toBeVisible();
  const replacement = screen.getByLabelText("Choose replacement file");
  await user.upload(replacement, new File(["xyz"], "replacement.pdf", {type: "application/pdf"}));
  expect(screen.queryByText("reject.pdf")).not.toBeInTheDocument();
  expect(screen.getByRole("checkbox", {name: /sample files only/})).not.toBeChecked();
  await user.click(screen.getByRole("checkbox", {name: /sample files only/}));
  await user.click(screen.getByRole("button", {name: "Upload selected files"}));
  await waitFor(() => expect(onChange.mock.lastCall[0].map((file) => file.name)).toEqual(["good.png", "replacement.pdf"]));
  expect(onBlocked.mock.lastCall[0]).toBe(false);
  expect(uploadFile.mock.calls.map(([file]) => file.name)).toEqual(["good.png", "reject.pdf", "replacement.pdf"]);
});

it.each([
  ["empty.pdf", "application/pdf", 0, /file is empty/],
  ["large.pdf", "application/pdf", 8 * 1024 * 1024 + 1, /too large/],
  ["mislabelled.png", "application/pdf", 1, /extension does not match/],
  ["phone.HEIC", "image/heic", 1, /HEIC and HEIF are unsupported/],
])("rejects %s before creating a preview or starting an upload", async (name, mime, size, message) => {
  const uploadFile = vi.fn();
  render(<FilePicker runtime={{api: {uploadFile}}} purpose="supporting_document"
    onChange={vi.fn()} onBlocked={vi.fn()} />);
  const user = userEvent.setup({applyAccept: false});
  await user.upload(screen.getByLabelText(/Supporting documents/), new File([new Uint8Array(size)], name, {type: mime}));
  expect(screen.getByRole("alert")).toHaveTextContent(message);
  expect(screen.getByRole("alert")).toHaveTextContent(name);
  expect(uploadFile).not.toHaveBeenCalled();
});

it("recovers the same original upload after reload while retaining the existing attachment", async () => {
  const actor = { id: "receipt-test-actor", role: "user" };
  const snapshot = { user: actor, revision: 1 };
  const original = fileReference(1, "supporting_document");
  const recovered = fileReference(2, "supporting_document");
  const uploadFile = vi.fn().mockRejectedValue(new ApiError("network", "lost"));
  const getUploadReceipt = vi.fn().mockRejectedValueOnce(new ApiError("not_found", "missing", 404))
    .mockResolvedValueOnce(recovered);
  const runtime = {
    api: { uploadFile, getUploadReceipt },
    getSnapshot: () => snapshot,
    withVerifiedAccount: (operation) => operation("synthetic", actor),
  };
  const onChange = vi.fn();
  const onBlocked = vi.fn();
  const picker = (scope) => <FilePicker runtime={runtime} purpose="supporting_document" operationScope={scope}
    initialFiles={[original]} onChange={onChange} onBlocked={onBlocked} />;
  const user = userEvent.setup();
  const first = render(picker("application:receipt"));
  await user.upload(screen.getByLabelText(/Supporting documents/),
    new File(["abc"], "proof.pdf", { type: "application/pdf" }));
  await user.click(screen.getByRole("checkbox", { name: /sample files only/ }));
  await user.click(screen.getByRole("button", { name: "Upload selected files" }));
  await screen.findByText(/upload result unknown/i);
  const { operationId } = uploadFile.mock.calls[0][3];
  first.unmount();

  const other = render(picker("application:other"));
  expect(screen.queryByRole("button", { name: "Check upload result" })).not.toBeInTheDocument();
  other.unmount();
  render(picker("application:receipt"));
  await user.click(screen.getByRole("button", { name: "Check upload result" }));
  expect(await screen.findByText(/no online receipt for this upload yet/i)).toBeVisible();
  expect(onBlocked.mock.lastCall[0]).toBe(true);
  await user.click(screen.getByRole("button", { name: "Check upload result" }));
  await waitFor(() => expect(onChange.mock.lastCall[0]).toEqual([original, recovered]));
  expect(onBlocked.mock.lastCall[0]).toBe(false);
  expect(getUploadReceipt).toHaveBeenCalledTimes(2);
  expect(getUploadReceipt).toHaveBeenLastCalledWith(operationId, "supporting_document", "synthetic",
    { signal: expect.any(AbortSignal) });
  expect(uploadFile).toHaveBeenCalledTimes(1);
});

it("keeps valid files in a mixed selection and allows a known rate-limit reply to be retried", async () => {
  const retained = fileReference(1, "supporting_document");
  const uploaded = fileReference(2, "supporting_document");
  const uploadFile = vi.fn().mockRejectedValueOnce(new ApiError("rate_limit", "retry later", 429))
    .mockResolvedValueOnce(uploaded);
  const onChange = vi.fn();
  const user = userEvent.setup({ applyAccept: false });
  render(<FilePicker runtime={{ api: { uploadFile }, withVerifiedAccount: (operation) => operation("synthetic") }}
    purpose="supporting_document" initialFiles={[retained]} onChange={onChange} onBlocked={vi.fn()} />);
  const input = screen.getByLabelText(/Supporting documents/);
  await user.upload(input, [
    new File(["valid"], "proof.pdf", { type: "application/pdf" }),
    new File(["unsupported"], "notes.txt", { type: "text/plain" }),
  ]);
  expect(screen.getByRole("alert")).toHaveTextContent("notes.txt");
  expect(screen.getByText("proof.pdf")).toBeVisible();
  await user.click(screen.getByRole("checkbox", { name: /sample files only/ }));
  const upload = screen.getByRole("button", { name: "Upload selected files" });
  await user.click(upload);
  expect(await screen.findByText(/Uploads are temporarily limited/i)).toHaveTextContent("proof.pdf");
  expect(upload).toBeEnabled();
  expect(screen.queryByRole("button", { name: "Check upload result" })).not.toBeInTheDocument();
  await user.click(upload);
  await waitFor(() => expect(onChange.mock.lastCall[0]).toEqual([retained, uploaded]));
  await user.upload(input, new File(["valid"], "unuploaded.pdf", { type: "application/pdf" }));
  await user.click(screen.getByRole("button", { name: "Clear unuploaded files" }));
  expect(screen.queryByText("unuploaded.pdf")).not.toBeInTheDocument();
  expect(screen.getByText(/Unuploaded files cleared \(1\)/)).toBeVisible();
  expect(onChange.mock.lastCall[0]).toEqual([retained, uploaded]);
});

it("reports the current file and confirmed count while awaiting each upload", async () => {
  let finishFirst, finishSecond;
  const uploadFile = vi.fn()
    .mockImplementationOnce(() => new Promise(resolve => { finishFirst = resolve; }))
    .mockImplementationOnce(() => new Promise(resolve => { finishSecond = resolve; }));
  const onChange = vi.fn();
  const user = userEvent.setup();
  render(<FilePicker runtime={{ api: { uploadFile }, withVerifiedAccount: operation => operation("synthetic") }}
    purpose="supporting_document" onChange={onChange} onBlocked={vi.fn()} />);
  await user.upload(screen.getByLabelText(/Supporting documents/), [
    new File(["abc"], "proof-of-address.pdf", { type: "application/pdf" }),
    new File(["def"], "proof-of-income.pdf", { type: "application/pdf" }),
  ]);
  await user.click(screen.getByRole("checkbox", { name: /sample files only/ }));
  await user.click(screen.getByRole("button", { name: "Upload selected files" }));
  expect(await screen.findByText("Uploading file 1 of 2. 0 completed.")).toBeVisible();
  const firstRow = screen.getByRole("group", { name: "proof-of-address.pdf" });
  expect(within(firstRow).getByRole("progressbar")).not.toHaveAttribute("value");
  expect(firstRow.closest(".file-picker")).toHaveAttribute("data-update-pending", "true");
  expect(screen.queryByText("Ready")).toBeNull();
  expect(onChange.mock.lastCall[0]).toEqual([]);
  const first = fileReference(1, "supporting_document");
  await waitFor(() => expect(uploadFile).toHaveBeenCalledTimes(1));
  finishFirst(first);
  expect(await screen.findByText("Uploading file 2 of 2. 1 completed.")).toBeVisible();
  expect(within(firstRow).queryByRole("progressbar")).toBeNull();
  expect(within(firstRow).getByText("Ready")).toBeVisible();
  await waitFor(() => expect(onChange.mock.lastCall[0]).toEqual([first]));
  const second = fileReference(2, "supporting_document");
  await waitFor(() => expect(uploadFile).toHaveBeenCalledTimes(2));
  finishSecond(second);
  await waitFor(() => expect(onChange.mock.lastCall[0]).toEqual([first, second]));
});

const recoveryActor = { id: "synthetic-recovery-actor", role: "user" };
const recoverySnapshot = { user: recoveryActor, revision: 1 };
const recoveryScope = "application:synthetic-recovery-event";
const recoveryKey = "rose-upload-receipt:" + JSON.stringify([
  recoveryActor.id, "supporting_document", recoveryScope,
]);
const recoveryRuntime = (uploadFile, getUploadReceipt) => ({
  api: { uploadFile, getUploadReceipt },
  getSnapshot: () => recoverySnapshot,
  withVerifiedAccount: (operation) => operation("synthetic-token", recoveryActor),
});
const recoveryPicker = (runtime, props = {}) => <FilePicker runtime={runtime}
  purpose="supporting_document" operationScope={recoveryScope}
  onChange={vi.fn()} onBlocked={vi.fn()} {...props} />;
const originalRecoveryFile = () => new File(["abc"], "proof.pdf", { type: "application/pdf" });
const recoveredFile = { ...fileReference(2, "supporting_document"), name: "proof.pdf", mime_type: "application/pdf" };
async function loseOriginalUpload(user) {
  await user.upload(screen.getByLabelText(/Supporting documents/), originalRecoveryFile());
  await user.click(screen.getByRole("checkbox", { name: /sample files only/ }));
  await user.click(screen.getByRole("button", { name: "Upload selected files" }));
  await screen.findByText(/upload result unknown/i);
}

it("retries a retained original file only after an explicit missing-receipt check and keeps the operation ID", async () => {
  const uploadFile = vi.fn().mockRejectedValueOnce(new ApiError("network", "lost before server"))
    .mockResolvedValueOnce(recoveredFile);
  const getUploadReceipt = vi.fn().mockRejectedValue(new ApiError("not_found", "absent", 404));
  const onChange = vi.fn(), onBlocked = vi.fn();
  render(recoveryPicker(recoveryRuntime(uploadFile, getUploadReceipt), { onChange, onBlocked }));
  const user = userEvent.setup();
  await loseOriginalUpload(user);
  const first = uploadFile.mock.calls[0];
  const journal = JSON.parse(localStorage.getItem(recoveryKey));
  expect(journal.id).toBe(first[3].operationId);
  expect(journal.fingerprint.sha256).toMatch(/^[0-9a-f]{64}$/);
  expect(screen.queryByRole("button", { name: "Retry original upload (same reference)" })).not.toBeInTheDocument();
  window.dispatchEvent(new Event("online"));
  expect(uploadFile).toHaveBeenCalledTimes(1);
  expect(getUploadReceipt).not.toHaveBeenCalled();

  await user.click(screen.getByRole("button", { name: "Check upload result" }));
  const retry = await screen.findByRole("button", { name: "Retry original upload (same reference)" });
  expect(retry).toBeEnabled();
  expect(uploadFile).toHaveBeenCalledTimes(1);
  expect(onBlocked.mock.lastCall[0]).toBe(true);
  await user.click(retry);
  await waitFor(() => expect(onChange.mock.lastCall[0]).toEqual([recoveredFile]));
  expect(uploadFile).toHaveBeenCalledTimes(2);
  expect(uploadFile.mock.calls[1][0]).toBe(first[0]);
  expect(uploadFile.mock.calls[1][3]).toEqual(first[3]);
  expect(getUploadReceipt).toHaveBeenCalledExactlyOnceWith(first[3].operationId, "supporting_document",
    "synthetic-token", { signal: expect.any(AbortSignal) });
  expect(localStorage.getItem(recoveryKey)).toBeNull();
  expect(onBlocked.mock.lastCall[0]).toBe(false);
});

it("requires matching original bytes after reload and never sends a conflicting reselected file", async () => {
  const uploadFile = vi.fn().mockRejectedValueOnce(new ApiError("network", "lost"))
    .mockResolvedValueOnce(recoveredFile);
  const getUploadReceipt = vi.fn().mockRejectedValue(new ApiError("not_found", "absent", 404));
  const runtime = recoveryRuntime(uploadFile, getUploadReceipt);
  const first = render(recoveryPicker(runtime));
  const user = userEvent.setup();
  await loseOriginalUpload(user);
  const saved = localStorage.getItem(recoveryKey);
  const operationId = uploadFile.mock.calls[0][3].operationId;
  first.unmount();

  const onChange = vi.fn();
  render(recoveryPicker(runtime, { onChange }));
  const recovered = screen.getByRole("group", { name: "proof.pdf" });
  expect(within(recovered).getByText("Unknown upload result")).toBeVisible();
  expect(within(recovered).getByText("PDF · 3 B")).toBeVisible();
  expect(screen.queryByRole("button", { name: /Retry upload of/ })).toBeNull();
  window.dispatchEvent(new Event("online"));
  expect(uploadFile).toHaveBeenCalledTimes(1);
  expect(getUploadReceipt).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Check upload result" }));
  const retry = await screen.findByRole("button", { name: "Retry original upload (same reference)" });
  expect(retry).toBeDisabled();
  const input = screen.getByLabelText("Choose the original file to retry this upload");
  await user.upload(input, new File(["xyz"], "proof.pdf", { type: "application/pdf" }));
  expect(await screen.findByText("This is not the original file. Choose the same filename, type, size and content.")).toBeVisible();
  expect(retry).toBeDisabled();
  expect(uploadFile).toHaveBeenCalledTimes(1);
  expect(localStorage.getItem(recoveryKey)).toBe(saved);

  await user.upload(input, originalRecoveryFile());
  await waitFor(() => expect(retry).toBeEnabled());
  expect(uploadFile).toHaveBeenCalledTimes(1);
  await user.click(retry);
  await waitFor(() => expect(onChange.mock.lastCall[0]).toEqual([recoveredFile]));
  expect(uploadFile).toHaveBeenCalledTimes(2);
  expect(uploadFile.mock.calls[1][3].operationId).toBe(operationId);
  expect(localStorage.getItem(recoveryKey)).toBeNull();
});

it("retains a legacy UUID-only upload reference and explains why reselecting a replacement is unavailable", async () => {
  const operationId = "11111111-1111-4111-8111-111111111111";
  localStorage.setItem(recoveryKey, operationId);
  const uploadFile = vi.fn();
  const getUploadReceipt = vi.fn().mockRejectedValue(new ApiError("not_found", "absent", 404));
  render(recoveryPicker(recoveryRuntime(uploadFile, getUploadReceipt)));
  await userEvent.click(screen.getByRole("button", { name: "Check upload result" }));
  expect(await screen.findByText(/older upload record has no file fingerprint/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Retry original upload (same reference)" })).not.toBeInTheDocument();
  expect(screen.queryByLabelText("Choose the original file to retry this upload")).not.toBeInTheDocument();
  expect(localStorage.getItem(recoveryKey)).toBe(operationId);
  expect(uploadFile).not.toHaveBeenCalled();
});

it("keeps the unresolved reference after a server conflict and requires another explicit receipt check", async () => {
  const uploadFile = vi.fn().mockRejectedValueOnce(new ApiError("network", "lost"))
    .mockRejectedValueOnce(new ApiError("conflict", "different saved payload", 409));
  const getUploadReceipt = vi.fn().mockRejectedValue(new ApiError("not_found", "absent", 404));
  const onBlocked = vi.fn();
  render(recoveryPicker(recoveryRuntime(uploadFile, getUploadReceipt), { onBlocked }));
  const user = userEvent.setup();
  await loseOriginalUpload(user);
  const saved = localStorage.getItem(recoveryKey);
  await user.click(screen.getByRole("button", { name: "Check upload result" }));
  await user.click(await screen.findByRole("button", { name: "Retry original upload (same reference)" }));
  expect(await screen.findByText("Upload still unconfirmed after retrying. Check the original result again.")).toBeVisible();
  expect(uploadFile).toHaveBeenCalledTimes(2);
  expect(uploadFile.mock.calls[1][3]).toEqual(uploadFile.mock.calls[0][3]);
  expect(localStorage.getItem(recoveryKey)).toBe(saved);
  expect(onBlocked.mock.lastCall[0]).toBe(true);
  expect(screen.queryByRole("button", { name: "Retry original upload (same reference)" })).not.toBeInTheDocument();
  window.dispatchEvent(new Event("online"));
  expect(uploadFile).toHaveBeenCalledTimes(2);
});

it("clears only unuploaded event images and labels that boundary", async () => {
  const uploaded = fileReference(1, "event_image");
  const onChange = vi.fn();
  const uploadFile = vi.fn();
  render(<FilePicker runtime={{ api: { uploadFile } }} purpose="event_image" initialFiles={[uploaded]}
    onChange={onChange} onBlocked={vi.fn()} />);
  const user = userEvent.setup();
  await user.upload(screen.getByLabelText(/Event image/), new File(["abc"], "unuploaded.png", { type: "image/png" }));
  await user.click(screen.getByRole("button", { name: "Clear unuploaded files" }));
  expect(screen.queryByText("unuploaded.png")).not.toBeInTheDocument();
  expect(screen.getByText(uploaded.name)).toBeVisible();
  expect(onChange.mock.lastCall[0]).toEqual([uploaded]);
  expect(uploadFile).not.toHaveBeenCalled();
});

it("retries only the refused file and never resends the other selected files", async () => {
  const uploadFile = vi.fn()
    .mockRejectedValueOnce(new ApiError("rate_limit", "retry later", 429))
    .mockResolvedValueOnce(recoveredFile);
  const onChange = vi.fn(), onBlocked = vi.fn();
  const {container} = render(recoveryPicker(recoveryRuntime(uploadFile), {onChange, onBlocked}));
  const user = userEvent.setup();
  const picker = container.querySelector(".file-picker");
  expect(picker).toHaveAttribute("data-update-dirty", "false");
  await user.upload(screen.getByLabelText(/Supporting documents/), [
    originalRecoveryFile(), new File(["abc"], "next.pdf", {type: "application/pdf"}),
  ]);
  expect(picker).toHaveAttribute("data-update-dirty", "true");
  expect(screen.getAllByText(/8 MiB/)).toHaveLength(1);
  await user.click(screen.getByRole("checkbox", {name: /sample files only/}));
  await user.click(screen.getByRole("button", {name: "Upload selected files"}));
  await user.click(await screen.findByRole("button", {name: "Retry upload of proof.pdf"}));
  expect(await screen.findByText("Ready")).toBeVisible();
  expect(uploadFile.mock.calls.map(([file]) => file.name)).toEqual(["proof.pdf", "proof.pdf"]);
  expect(onChange.mock.lastCall[0]).toEqual([recoveredFile]);
  expect(onBlocked.mock.lastCall[0]).toBe(true);
  await user.click(screen.getByRole("button", {name: "Remove file 2"}));
  expect(onBlocked.mock.lastCall[0]).toBe(false);
  expect(picker).toHaveAttribute("data-update-pending", "false");
  expect(picker).toHaveAttribute("data-update-dirty", "true");
  await user.click(screen.getByRole("button", {name: "Remove file 1"}));
  expect(picker).toHaveAttribute("data-update-dirty", "false");
});

it("does not show a late upload receipt after changing accounts", async () => {
  let finish, snapshot = recoverySnapshot;
  const uploadFile = vi.fn(() => new Promise(resolve => { finish = resolve; }));
  const runtime = {...recoveryRuntime(uploadFile), getSnapshot: () => snapshot};
  const onChange = vi.fn();
  const view = render(recoveryPicker(runtime, {onChange}));
  const user = userEvent.setup();
  await user.upload(screen.getByLabelText(/Supporting documents/), originalRecoveryFile());
  await user.click(screen.getByRole("checkbox", {name: /sample files only/}));
  await user.click(screen.getByRole("button", {name: "Upload selected files"}));
  await waitFor(() => expect(uploadFile).toHaveBeenCalledTimes(1));
  snapshot = {user: {...recoveryActor, id:"other-user"}, revision: 2};
  view.rerender(recoveryPicker(runtime, {onChange}));
  await act(async () => finish(recoveredFile));
  expect(screen.queryByText("proof.pdf")).toBeNull();
  expect(screen.queryByText("Ready")).toBeNull();
  expect(onChange.mock.lastCall[0]).toEqual([]);
  expect(localStorage.getItem(recoveryKey)).toBeTruthy();
});
