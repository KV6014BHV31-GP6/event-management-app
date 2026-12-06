import React from 'react';
import { it, expect, vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { RegistrationGroups, storedAgeLabel, storedIncomeLabel } from './RegistrationGroups.jsx';
import { demoTransport } from './demo-transport.js';
import { changeLanguage } from './i18n/index.js';

it('uses database labels and codes, requires explicit Age choice, and leaves Income optional', async () => {
  vi.spyOn(demoTransport, 'fetch').mockResolvedValue({ok:true,json:async()=>({
    age_groups:[{code:'db-age',name:'Database age label'}],
    income_bands:[{code:'db-income',name:'Database income label'}],
  })});
  const { container } = render(<form><RegistrationGroups /></form>);
  await screen.findByRole('option', {name:'Database age label'});
  const age = screen.getByLabelText('Age group');
  const income = screen.getByLabelText('Income group (optional)');
  expect(age).toHaveValue(''); expect(age).toBeRequired();
  expect(income).toHaveValue(''); expect(income).not.toBeRequired();
  expect(container.querySelector('form').checkValidity()).toBe(false);
  fireEvent.change(age,{target:{value:'db-age'}});
  expect(container.querySelector('form').checkValidity()).toBe(true);
  expect(Object.fromEntries(new FormData(container.querySelector('form')))).toEqual({age_group_code:'db-age',income_band_code:''});
  expect(container.querySelector('[name=date_of_birth]')).toBeNull();
});

it.each(['en','ms'])('shows unset options truthfully and blocks new applications in %s', async language => {
  await changeLanguage(language);
  vi.spyOn(demoTransport, 'fetch').mockResolvedValue({ok:true,json:async()=>({age_groups:[],income_bands:[]})});
  const { container } = render(<form><RegistrationGroups /></form>);
  await waitFor(()=>expect(screen.getAllByText(language==='en'?'Options have not been configured.':'Pilihan belum ditetapkan.')).toHaveLength(2));
  expect(container.querySelector('form').checkValidity()).toBe(false);
  expect(container.querySelector('select[name=age_group_code]').options).toHaveLength(1);
  expect(container.querySelector('select[name=income_band_code]').required).toBe(false);
});

it('localizes only the exact staging fixture label and submits its existing code', async () => {
  await changeLanguage('ms');
  vi.spyOn(demoTransport, 'fetch').mockResolvedValue({ok:true,json:async()=>({
    age_groups:[{code:'18_29',name:'Demo only: 18-29 years'},{code:'0_17',name:'Unmodified API label'}],
    income_bands:[...['B40','M40','T20'].map(code=>({code,name:code})),{code:'demo_income_a',name:'Demo income category A (illustrative)'}],
  })});
  const {container} = render(<form><RegistrationGroups /></form>);
  await screen.findByRole('option',{name:'18–29 tahun'});
  expect(screen.getByRole('option',{name:'Unmodified API label'})).toBeInTheDocument();
  expect(Array.from(container.querySelector('[name=income_band_code]').options, x => x.value)).toEqual(['','B40','M40','T20']);
  fireEvent.change(container.querySelector('[name=age_group_code]'),{target:{value:'18_29'}});
  expect(Object.fromEntries(new FormData(container.querySelector('form')))).toEqual({age_group_code:'18_29',income_band_code:''});
});

it('uses verified display names and distinguishes an unconfigured stored value from a stored null', () => {
  const options = { age_groups: [{ code: 'abc', name: 'Configured age' }], income_bands: [{ code: 'xyz', name: 'Configured income' }] };
  expect(storedAgeLabel({age_group_code: 'abc'}, options)).toBe('Configured age');
  expect(storedIncomeLabel({income_band_code: 'xyz'}, options)).toBe('Configured income');
  expect(storedIncomeLabel({income_band_code: 'retired'}, options)).toBe('Unavailable');
  expect(storedIncomeLabel({income_band_code: null})).toBe('Not provided');
  expect(storedIncomeLabel({})).toBe('Unavailable');
});
