import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { ApplicationGuide } from './ApplicationGuide.jsx';

it('reports progress and moves keyboard focus through incomplete details and review', async () => {
  const user = userEvent.setup();
  render(<form>
    <ApplicationGuide hasFiles />
    <label>First name<input name="first_name" required /></label>
    <label>Last name<input name="last_name" required /></label>
    <label>Phone<input name="phone" required /></label>
    <label>National ID<input name="national_id" required /></label>
    <label>Age group<select name="age_group_code" required defaultValue=""><option value="">Choose</option><option value="adult">Adult</option></select></label>
    <fieldset><legend>Gender</legend><label><input type="radio" name="gender" value="female" required />Female</label></fieldset>
    <div className="supporting-file-picker"><input type="file" aria-label="Supporting documents" /></div>
    <details className="application-summary"><summary>Review your application</summary></details>
  </form>);
  const progress = screen.getByRole('progressbar', { name: 'Required' });
  expect(progress).toHaveAttribute('aria-valuenow', '0');
  expect(screen.queryByRole('button', { name: /Check application/ })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Next required field' }));
  expect(screen.getByRole('textbox', { name: 'First name' })).toHaveFocus();
  await user.type(screen.getByRole('textbox', { name: 'First name' }), 'Sample');
  expect(progress).toHaveAttribute('aria-valuenow', '1');
  await user.click(screen.getByRole('button', { name: 'Next required field' }));
  expect(screen.getByRole('textbox', { name: 'Last name' })).toHaveFocus();
  fireEvent.input(screen.getByRole('textbox', { name: 'Last name' }), { target: { value: 'Person' } });
  fireEvent.input(screen.getByRole('textbox', { name: 'Phone' }), { target: { value: '0000' } });
  fireEvent.input(screen.getByRole('textbox', { name: 'National ID' }), { target: { value: 'DEMO' } });
  await user.selectOptions(screen.getByRole('combobox', { name: 'Age group' }), 'adult');
  await user.click(screen.getByRole('radio', { name: 'Female' }));
  expect(progress).toHaveAttribute('aria-valuenow', '6');
  expect(screen.getByRole('button', { name: 'Check details' })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: /Check application/ }));
  expect(screen.getByText('Review your application')).toHaveFocus();
  expect(screen.getByText('Review your application').parentElement).toHaveAttribute('open');
  await user.click(screen.getByRole('button', { name: 'Attachments' }));
  expect(screen.getByLabelText('Supporting documents')).toHaveFocus();
});
