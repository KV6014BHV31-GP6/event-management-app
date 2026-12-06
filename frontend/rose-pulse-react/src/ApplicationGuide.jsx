import React, { useEffect, useRef, useState } from "react";
import {tr} from "./i18n/index.js";
import "./application-layout.css";

const names = ["first_name","last_name","phone","national_id","age_group_code","gender"];
export function incomplete(form) {
  return names.filter(key => {
    const field = form.elements.namedItem(key);
    return !field?.value?.trim() || field.validity?.valid === false;
  });
}

// Holds counts only. Identity fields stay in the existing form, never local storage.
export function ApplicationGuide({hasFiles}) {
  const panel = useRef(null);
  const [missing, setMissing] = useState(names.length);
  useEffect(() => {
    const form = panel.current.closest("form");
    const check = () => setMissing(incomplete(form).length);
    const events = ["input","change","focusin"];
    events.forEach(type => form.addEventListener(type, check));
    const observer = new MutationObserver(check);
    observer.observe(form,{subtree:true,childList:true});
    check();
    return () => {
      observer.disconnect();
      events.forEach(type => form.removeEventListener(type, check));
    };
  }, []);
  const go = target => {
    const form = panel.current.closest("form");
    const first = incomplete(form)[0];
    let field;
    if (target === 'files') field = form.querySelector('.supporting-file-picker input[type=file]:not([hidden])');
    if (target === 'details') field = form.querySelector('[name="'+(first || names[0])+'"]');
    if (target === 'review' && !first) {
      const review = form.querySelector('.application-summary');
      if (review) {
        review.open = true;
        field = review.querySelector('summary');
      }
    }
    field?.focus({preventScroll:true});
    field?.scrollIntoView?.({block:'center'});
  };
  return <div className="application-guide" ref={panel} role="group" aria-label={tr('Participant information')}>
    <div className="application-guide-progress">
      <button type="button" onClick={() => go('details')}>{tr(missing ? 'Next required field' : 'Check details')}</button>
      <span role="progressbar" aria-label={tr('Required')} aria-valuemin={0} aria-valuemax={names.length}
        aria-valuenow={names.length - missing}>{names.length - missing} / {names.length}</span>
    </div>
    {hasFiles && <button type="button" onClick={() => go('files')}>{tr('Attachments')}</button>}
    {missing === 0 && <button type="button" onClick={() => go('review')}>{tr('Check application')} ↓</button>}
  </div>;
}
