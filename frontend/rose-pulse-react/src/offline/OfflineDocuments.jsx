import React, { useImperativeHandle, useState } from "react";
import { documentFileAccept, uploadFileProblem } from "../phase2-api.js";
import { tr } from "../i18n/index.js";

export function OfflineDocuments({ ref }) {
  const [documents, setDocuments] = useState([]);
  const [error, setError] = useState("");
  useImperativeHandle(ref, () => ({
    selected: () => documents,
    clear() { setDocuments([]); setError(""); },
  }), [documents]);

  function choose(event) {
    const files = Array.from(event.target.files);
    event.target.value = "";
    const problem = files.map(file => uploadFileProblem(file, "supporting_document")).find(Boolean);
    if (problem || documents.length + files.length > 3) {
      setError(problem || "Choose up to three supporting documents.");
      return;
    }
    setError("");
    setDocuments([...documents, ...files.map(file => ({ file, operation_id: crypto.randomUUID() }))]);
  }
  return <fieldset>
    <legend>{tr("Supporting documents (optional)")}</legend>
    <label className="field">
      <span>{tr("Choose synthetic files to save with this draft")}</span>
      <input type="file" accept={documentFileAccept} multiple onChange={choose} />
    </label>
    {documents.map(({ file, operation_id }) => <p key={operation_id}>
      {file.name} ({file.size} B){" "}
      <button type="button" onClick={() => setDocuments(documents.filter(doc => doc.operation_id !== operation_id))}>
        {tr("Remove")} {file.name}
      </button>
    </p>)}
    {error && <p role="alert">{tr(error)}</p>}
  </fieldset>;
}
