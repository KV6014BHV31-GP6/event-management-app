import React, { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useDemoTool } from "./DemoControls.jsx";
import { PRESENTER_TOOLS } from "./demo-transport.js";
import { PrivateDocuments } from "./PrivateDocuments.jsx";
import { RegistrationGroups } from "./RegistrationGroups.jsx";
import { tr } from "./i18n/index.js";
import { incomplete, watchApplicationForm } from "./ApplicationGuide.jsx";

const participantFields = [
  { name: "first_name", label: "First name", maxLength: 20, autoComplete: "given-name" },
  { name: "last_name", label: "Last name", maxLength: 20, autoComplete: "family-name" },
  { name: "phone", label: "Phone", type: "tel", maxLength: 20, autoComplete: "tel" },
  { name: "national_id", label: "National ID", maxLength: 50 },
];

const genderChoices = [["male", "Male"], ["female", "Female"]];
export const applicationSources = [
  ["direct", "Came directly, for example from the event listing"],
  ["unknown", "Source unknown, for example the participant cannot recall"],
];

export function ApplicationOptions({ label, name, choices, defaultValue, showRequired = true }) {
  return (
    <fieldset className="application-options">
      <legend>{tr(label)}{showRequired && <> <span className="muted">{tr("(required)")}</span></>}</legend>
      <div className="application-options-row">
        {choices.map(([value, text]) => (
          <label key={value}>
            <input
              name={name}
              type="radio"
              value={value}
              required
              defaultChecked={value === defaultValue}
            />
            <span>{tr(text)}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function DemoFormTemplate({ preserveNationalId = false, account, disabled = false }) {
  const localFixture = PRESENTER_TOOLS && preserveNationalId &&
    ["localhost", "127.0.0.1", "[::1]"].includes(globalThis.location.hostname) &&
    account?.role === "user" && account.username === "ac40s1_px";
  const control = useRef(null);
  const fill = () => {
    const button = control.current;
    if (!button || button.matches(":disabled")) return;
    const form = button.form;
    const section = form.closest("details");
    if (section) section.open = true;
    const current = new FormData(form);
    const id = crypto.randomUUID();
    const random = crypto.getRandomValues(new Uint32Array(1))[0];
    const values = {
      first_name: "Demo",
      last_name: `Sample ${id.slice(0, 8)}`,
      phone: `0000${String(random % 100000000).padStart(8, "0")}`,
      gender: random % 2 ? "female" : "male",
      ...(localFixture
        ? { national_id: "SYNTHETIC_AC40_PX" }
        : preserveNationalId ? {} : { national_id: `DEMO-${id}` }),
    };
    for (const [name, value] of Object.entries(values)) {
      const field = form.elements.namedItem(name);
      if (!field || current.get(name) || field.matches?.(":disabled")) continue;
      field.value = value;
      field.setCustomValidity?.("");
      if (field instanceof HTMLInputElement) field.dispatchEvent(new Event("input", { bubbles: true }));
    }
    form.dispatchEvent(new Event("input", { bubbles: true }));
  };

  useDemoTool("Fill synthetic demo details", fill, !disabled);
  if (!PRESENTER_TOOLS) return null;

  return (
    <div>
      <button ref={control} className="button button-quiet button-small" type="button" disabled={disabled} onClick={fill}>
        {tr("Fill synthetic demo details")}
      </button>
      <p className="small muted">{tr(preserveNationalId && !localFixture
        ? "Fills blank demo fields. Enter the National ID linked to this account yourself."
        : "Fills blank fields with fictional details for review.")}</p>
    </div>
  );
}

export function ParticipantFields({ preserveNationalId = false, account }) {
  const prefix = useId();
  return (
    <>
      <DemoFormTemplate preserveNationalId={preserveNationalId} account={account} />
      <div className="form-grid participant-fields">
        {participantFields.map(({ label, name, type = "text", maxLength, autoComplete }) => {
          const id = prefix + name;
          const limitHint = tr("Use up to {{limit}} characters, with at least one non-space character.", { limit: maxLength });
          return (
            <div className="field" key={name}>
              <div className="application-field-heading">
                <label htmlFor={id}>{tr(label)}</label>
                <small aria-hidden="true">{tr("Up to {{number}} characters", { number: maxLength })}</small>
              </div>
              <input
                id={id}
                name={name}
                type={type}
                aria-label={tr(label)}
                autoComplete={autoComplete || "off"}
                aria-describedby={id + "-limit"}
                placeholder={type === "tel" ? tr("Synthetic example: 000012345678") : undefined}
                pattern={`(?=.*\\S).{1,${maxLength}}`}
                required
              />
              <small className="sr-only" id={id + "-limit"}>
                {limitHint}
                {type === "tel" && <> {tr("Synthetic example: 000012345678")}</>}
              </small>
            </div>
          );
        })}
        <RegistrationGroups showRequired={false} />
        <ApplicationOptions label="Gender" name="gender" choices={genderChoices} showRequired={false} />
      </div>
    </>
  );
}

export function ApplicationSummary({ files = [], runtime, source, defaultOpen = false, requireComplete = false }) {
  const section = useRef(null);
  const [review, setReview] = useState(null);
  const [ready, setReady] = useState(!requireComplete);
  const { i18n } = useTranslation();
  const update = () => {
    const details = section.current;
    const form = details?.closest("form");
    if (requireComplete) {
      const missing = form ? incomplete(form) : [];
      const complete = !!form && missing.length === 0;
      if (!complete && details) {
        if (form && details.contains(details.ownerDocument.activeElement)) {
          const target = missing.map(name => form.querySelector(`[name="${name}"]:not(:disabled)`)).find(Boolean)
            || form.querySelector(".application-guide button:not(:disabled)");
          if (target) target.focus();
          else {
            if (!form.hasAttribute("tabindex")) form.tabIndex = -1;
            form.focus();
          }
        }
        details.open = false;
      }
      setReady(complete);
    }
    if (!details?.open || !form) {
      setReview(null);
      return;
    }
    const values = new FormData(form);
    const option = (name, empty) => {
      if (!values.get(name)) return empty;
      return form.elements.namedItem(name)?.selectedOptions?.[0]?.textContent?.trim() || tr("Unavailable");
    };
    setReview({
      ...Object.fromEntries(values),
      ageLabel: option("age_group_code", "—"),
      incomeLabel: option("income_band_code", ""),
    });
  };
  useEffect(() => {
    const form = section.current?.closest("form");
    if (!form) return;
    return watchApplicationForm(form, update);
  }, [i18n.resolvedLanguage, requireComplete]);
  const gender = genderChoices.find(([value]) => value === review?.gender);
  const attribution = applicationSources.find(([value]) => value === review?.source_kind);
  const edit = (name) => {
    const form = section.current.closest("form");
    const field = name === "supporting_documents"
      ? form.querySelector(".supporting-file-picker input[type='file']:not([hidden]):not(:disabled)")
      : form.elements.namedItem(name);
    const target = field?.focus ? field : Array.from(field || []).find(input => input.checked && !input.matches(":disabled"))
      || Array.from(field || []).find(input => !input.matches(":disabled"));
    if (target && !target.matches(":disabled")) {
      section.current.open = false;
      target.focus();
    }
  };
  const editButton = (name, label) => (
    <button className="text-button" type="button" aria-label={tr("Edit {{field}}", { field: tr(label) })} onClick={() => edit(name)}>
      {tr("Edit")}
    </button>
  );
  return (
    <details ref={section} className="application-summary" hidden={requireComplete && !ready} open={(defaultOpen && !requireComplete) || undefined} onToggle={update}>
      <summary><strong>{tr("Review your application")}</strong></summary>
      {review && (
        <dl className="receipt">
          {participantFields.map(({ name, label }) => (
            <React.Fragment key={name}>
              <dt>{tr(label)}</dt><dd>{review[name] || "—"} {editButton(name, label)}</dd>
            </React.Fragment>
          ))}
          <dt>{tr("Age group")}</dt><dd>{review.ageLabel} {editButton("age_group_code", "Age group")}</dd>
          <dt>{tr("Income group (optional)")}</dt><dd>{review.incomeLabel || tr("Not provided")} {editButton("income_band_code", "Income group")}</dd>
          <dt>{tr("Gender")}</dt><dd>{gender ? tr(gender[1]) : "—"} {editButton("gender", "Gender")}</dd>
          {(source || attribution) && <><dt>{tr("Source")}</dt><dd>{source || tr(attribution[1])} {!source && editButton("source_kind", "Source")}</dd></>}
          <dt>{tr("Supporting documents")}</dt>
          <dd>{runtime && files.length
            ? <PrivateDocuments runtime={runtime} files={files} thumbnailOnly />
            : tr("No uploaded files")}
            {runtime && editButton("supporting_documents", "Supporting documents")}
          </dd>
        </dl>
      )}
      <button className="text-button" type="button" onClick={() => edit("first_name")}>
        {tr("Edit application details")}
      </button>
    </details>
  );
}
