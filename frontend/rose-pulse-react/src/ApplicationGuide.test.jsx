import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { ApplicationGuide } from './ApplicationGuide.jsx';
import { ApplicationSummary } from './ApplicationFields.jsx';

it('opens review deliberately and returns focus when native validity changes or the form resets', async () => {
  const user = userEvent.setup();
  const submit = vi.fn(event => event.preventDefault());
  const { container } = render(<form onSubmit={submit}>
    <ApplicationGuide hasFiles />
    <label>First name<input name="first_name" required /></label>
    <label>Last name<input name="last_name" required /></label>
    <label>Phone<input name="phone" required pattern="[0-9]{4}" /></label>
    <label>National ID<input name="national_id" required /></label>
    <label>Age group<select name="age_group_code" required defaultValue=""><option value="">Choose</option><option value="adult">Adult</option></select></label>
    <fieldset><legend>Gender</legend><label><input type="radio" name="gender" value="female" required />Female</label></fieldset>
    <div className="supporting-file-picker"><input type="file" aria-label="Supporting documents" /></div>
    <ApplicationSummary requireComplete />
  </form>);
  const heading = screen.getByText('Review your application').closest('summary');
  const details = heading.closest('details');
  const first = screen.getByRole('textbox', { name: 'First name' });
  const last = screen.getByRole('textbox', { name: 'Last name' });
  const phone = screen.getByRole('textbox', { name: 'Phone' });
  expect(details).not.toBeVisible();
  expect(screen.queryByRole('button', {name:'Next required field'})).toBeNull();
  fireEvent.invalid(first);
  expect(screen.queryByRole('button', { name: 'Check application' })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Next required field' }));
  expect(first).toHaveFocus();
  await user.type(first, 'Sample');
  await user.click(screen.getByRole('button', { name: 'Next required field' }));
  expect(last).toHaveFocus();
  fireEvent.input(last, { target: { value: 'Person' } });
  fireEvent.input(phone, { target: { value: '0000' } });
  fireEvent.input(screen.getByRole('textbox', { name: 'National ID' }), { target: { value: 'DEMO' } });
  await user.selectOptions(screen.getByRole('combobox', { name: 'Age group' }), 'adult');
  await user.click(screen.getByRole('radio', { name: 'Female' }));
  expect(details).not.toHaveAttribute('hidden');
  expect(details).not.toHaveAttribute('open');

  await user.click(screen.getByRole('button', { name: 'Check application' }));
  expect(heading).toHaveFocus();
  expect(details).toHaveAttribute('open');
  await user.click(screen.getByRole('button', { name: 'Attachments' }));
  expect(screen.getByLabelText('Supporting documents')).toHaveFocus();

  heading.focus();
  fireEvent.input(phone, { target: { value: 'invalid' } });
  expect(phone.validity.patternMismatch).toBe(true);
  expect(phone).toHaveFocus();
  expect(details).not.toHaveAttribute('open');
  expect(details).not.toBeVisible();
  expect(screen.queryByRole('button', { name: 'Check application' })).toBeNull();

  fireEvent.input(phone, { target: { value: '0000' } });
  await user.click(screen.getByRole('button', { name: 'Check application' }));
  expect(heading).toHaveFocus();
  container.querySelector('form').reset();
  await waitFor(() => expect(details).not.toBeVisible());
  expect(details).not.toHaveAttribute('open');
  expect(first).toHaveFocus();
  expect(screen.queryByRole('button', { name: 'Check application' })).toBeNull();
  expect(submit).not.toHaveBeenCalled();
});
