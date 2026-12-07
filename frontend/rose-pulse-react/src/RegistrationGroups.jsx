import React, { useEffect, useState, useId } from 'react';
import { demoTransport } from './demo-transport.js';
import { tr } from './i18n/index.js';
import { validateRegistrationOptions } from './offline/options.js';

// Match both code and the deposited staging label. Arbitrary API labels remain authoritative.
const stagingLabels = {
  '0_17': ['Demo only: under 18', 'Under 18'],
  '18_29': ['Demo only: 18-29 years', '18–29 years'],
  '30_44': ['Demo only: 30-44 years', '30–44 years'],
  '45_59': ['Demo only: 45-59 years', '45–59 years'],
  '60_plus': ['Demo only: 60 years and over', '60 years and over'],
  demo_income_a: ['Demo income category A (illustrative)', 'Illustrative income group A'],
  demo_income_b: ['Demo income category B (illustrative)', 'Illustrative income group B'],
  demo_income_c: ['Demo income category C (illustrative)', 'Illustrative income group C'],
};
const previousIncome = row =>
  (/^demo_income_[abc]$/.test(row.code) && stagingLabels[row.code][0] === row.name)
  || (row.name === 'Synthetic income fixture' && ['Band A','SYNTHETIC','SYNTH_TEST_ONLY'].includes(row.code));

const optionLabel = row => {
  if (row.code === '18_29' && row.name === 'Synthetic 18–29') return tr('18–29 years');
  if (row.name === 'Synthetic income fixture') {
    const sample = {'Band A':'Illustrative income group A', SYNTHETIC:'Illustrative income group B',
      SYNTH_TEST_ONLY:'Illustrative income group C'};
    if (Object.hasOwn(sample,row.code)) return tr(sample[row.code]);
  }
  const entry = Object.hasOwn(stagingLabels, row.code) && stagingLabels[row.code];
  return entry && entry[0] === row.name ? tr(entry[1]) : row.name;
};

export function storedAgeLabel(record, options = cachedOptions) {
  return configuredLabel(options?.age_groups, record.age_group_code);
}

export function storedIncomeLabel(record, options = cachedOptions) {
  if (record.income_band_code === null) return tr('Not provided');
  return configuredLabel(options?.income_bands, record.income_band_code);
}

function configuredLabel(rows, code) {
  const row = rows?.find(item => item.code === code);
  return row ? optionLabel(row) : tr('Unavailable');
}

let cachedOptions;

export async function loadRegistrationOptions({ signal, timeoutMs = 15000 } = {}) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, timeoutMs);
  try {
    const response = await demoTransport.fetch('/api/v1/registration-options', {
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!response.ok) throw new Error('Registration options unavailable');
    cachedOptions = validateRegistrationOptions(await response.json());
    return cachedOptions;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

// undefined loads the online lookup. null means the downloaded event has no saved lookup.
export function RegistrationGroups({ options: downloaded, defaultValues = {}, showRequired = true } = {}) {
  const prefix = useId();
  const [liveOptions, setOptions] = useState(cachedOptions);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const options = downloaded === undefined ? liveOptions : downloaded;
  useEffect(() => {
    if (downloaded !== undefined) return;
    let current = true;
    const controller = new AbortController();
    loadRegistrationOptions({ signal: controller.signal }).then(value => { if (current) { setOptions(value); setFailed(false); } })
      .catch(() => { if (current) setFailed(true); });
    return () => { current = false; controller.abort(); };
  }, [downloaded, attempt]);
  return <>
    {[['age_group_code', 'Age group', 'age_groups', true],
      ['income_band_code', 'Income group (optional)', 'income_bands', false]].map(([name, label, key, required]) => {
      const status = downloaded === null ? 'Reconnect and download this event again to save its options.' :
        failed && !options ? 'Options could not be loaded.' :
        !options ? 'Loading options…' : !options[key].length ? 'Options have not been configured.' : '';
      const guidance = !required && options?.[key].some(row => row.code === 'B40' && row.name === 'B40') ? 'Income guidance' : '';
      const description = status || guidance;
      const descriptionId = prefix + name + '-status';
      return <label className="field" key={name}>
        <span>{tr(label)}{required && showRequired && <> <small>{tr('Required')}</small></>}</span>
        <select name={name} required={required} defaultValue={defaultValues[name] ?? ""} aria-label={tr(label)} aria-describedby={description ? descriptionId : undefined}>
          <option value="">{tr(required ? 'Choose an option' : 'Not provided')}</option>
          {(options?.[key] || []).filter(row => required || !previousIncome(row) || defaultValues[name] === row.code).map(row => <option value={row.code} key={row.code}>{optionLabel(row)}</option>)}
        </select>
        {description && <small className={status ? undefined : 'application-field-hint'} id={descriptionId}>{tr(description)}</small>}
      </label>;
    })}
    {downloaded === undefined && failed && <button type="button" className="text-button" onClick={() => setAttempt(value => value + 1)}>{tr('Retry options')}</button>}
  </>;
}
