import React, { useEffect, useRef, useState } from "react";
import {tr} from "./i18n/index.js";
import "./application-layout.css";

const names = ["first_name","last_name","phone","national_id","age_group_code","gender"];
export function incomplete(form) {
  return names.filter(key => {
    const field = form.elements.namedItem(key);
    if (!field?.value?.trim()) return true;
    if (field instanceof RadioNodeList) {
      return Array.from(field).some(input => input.willValidate && !input.validity.valid);
    }
    return field.validity?.valid === false;
  });
}

export function watchApplicationForm(form, update) {
  const events = ["input", "change", "focusin", "invalid"];
  events.forEach(type => form.addEventListener(type, update, true));
  let resetTimer;
  const afterReset = () => {
    clearTimeout(resetTimer);
    resetTimer = setTimeout(update, 0);
  };
  form.addEventListener("reset", afterReset);
  const observer = new MutationObserver(records => {
    if (records.some(({target}) => !target.closest?.(".application-summary"))) update();
  });
  observer.observe(form, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["disabled", "required"],
  });
  update();
  return () => {
    clearTimeout(resetTimer);
    observer.disconnect();
    form.removeEventListener("reset", afterReset);
    events.forEach(type => form.removeEventListener(type, update, true));
  };
}

export function ApplicationGuide({hasFiles}) {
  const panel = useRef(null);
  const [needsHelp, setNeedsHelp] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const form = panel.current.closest("form");
    const guide = () => setNeedsHelp(true);
    const reset = () => setNeedsHelp(false);
    form.addEventListener("invalid", guide, true);
    form.addEventListener("reset", reset);
    const stop = watchApplicationForm(form, () => setReady(incomplete(form).length === 0));
    return () => {
      stop();
      form.removeEventListener("invalid", guide, true);
      form.removeEventListener("reset", reset);
    };
  }, []);
  const go = target => {
    const form = panel.current.closest("form");
    const first = incomplete(form)[0];
    let field;
    if (target === 'files') {
      field = form.querySelector('.supporting-file-picker input[type=file]:not([hidden]):not(:disabled)');
    } else if (first) {
      field = form.querySelector('[name="'+first+'"]:not(:disabled)');
    } else {
      const review = form.querySelector('.application-summary:not([hidden])');
      if (review) {
        review.open = true;
        field = review.querySelector('summary');
      }
    }
    field?.focus({preventScroll:true});
    field?.scrollIntoView?.({block:'center'});
  };
  return <div className="application-guide" hidden={!needsHelp && !ready} ref={panel} role="group" aria-label={tr('Participant information')}>
    <button type="button" onClick={() => go('details')}>{tr(ready ? 'Check application' : 'Next required field')}</button>
    {hasFiles && <button type="button" onClick={() => go('files')}>{tr('Attachments')}</button>}
  </div>;
}
