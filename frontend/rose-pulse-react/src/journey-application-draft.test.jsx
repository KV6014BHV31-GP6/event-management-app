import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ApplicationDraftBoundary, clearApplicationDraft } from './journey-application-draft.jsx';

const auth = { user: { id: 'synthetic-one', role: 'user' } };
const uploaded = { id: '01ARZ3NDEKTSV4RRFFQ69G5FAV', name: 'sample.pdf', mime_type: 'application/pdf',
  size: 10, purpose: 'supporting_document', url: '/api/v2/files/01ARZ3NDEKTSV4RRFFQ69G5FAV/content' };
function fixture({ options = false, ...props } = {}) {
  return <ApplicationDraftBoundary auth={auth} eventId="public-A" referral="ref-A" {...props}>
    {({ initialFiles }) => <form>
      <input name="first_name" aria-label="Name" /><input name="national_id" aria-label="National ID" />
      <input type="password" name="phone" aria-label="Password" /><input name="otp" aria-label="Code" />
      <input type="file" name="document" aria-label="Local file" />
      <select name="age_group_code" aria-label="Age"><option value="" />{options && <option value="example">Example</option>}</select>
      {initialFiles.map(file => <span key={file.id}>{file.name}</span>)}
    </form>}
  </ApplicationDraftBoundary>;
}
afterEach(() => { cleanup(); sessionStorage.clear(); vi.restoreAllMocks(); });

it('restores selected safe fields and validated uploaded references only after explicit continuation, including late options', async () => {
  const first = render(fixture({ options: true }));
  fireEvent.input(screen.getByLabelText('Name'), { target: { value: 'Synthetic' } });
  for (const label of ['National ID', 'Password', 'Code'])
    fireEvent.input(screen.getByLabelText(label), { target: { value: 'omit-secret' } });
  fireEvent.change(screen.getByLabelText('Local file'), { target: { files: [new File(['omit-content'], 'omit-file.pdf')] } });
  fireEvent.change(screen.getByLabelText('Age'), { target: { value: 'example' } });
  first.rerender(fixture({ files: [{ ...uploaded, token: 'omit-token' }, { ...uploaded, url: 'https://example.invalid/omit-link' }] }));
  expect(sessionStorage.getItem(sessionStorage.key(0))).not.toContain('omit-');
  first.unmount();
  const second = render(fixture());
  expect(screen.queryByLabelText('Name')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Continue saved application' }));
  expect(screen.getByLabelText('Name').value).toBe('Synthetic');
  expect(screen.getByLabelText('National ID').value).toBe('');
  expect(screen.getByText('sample.pdf')).toBeInTheDocument();
  second.rerender(fixture({ options: true }));
  await waitFor(() => expect(screen.getByLabelText('Age').value).toBe('example'));
});

it('isolates identity, event and referral, suppresses pending application, and clears only the acknowledged scope', () => {
  const view = render(fixture());
  fireEvent.input(screen.getByLabelText('Name'), { target: { value: 'Scoped' } });
  for (const override of [{ auth: { user: null } }, { auth: { ...auth, checking: true } }, { auth: { ...auth, identityBlocked: true } },
    { auth: { user: { ...auth.user, id: 'synthetic-two' } } }, { eventId: 'other-event' }, { referral: 'other-ref' }]) {
    view.rerender(fixture(override));
    expect(screen.queryByText('Continue saved application')).toBeNull();
    expect(screen.getByLabelText('Name').value).toBe('');
  }
  view.rerender(fixture({ pending: true }));
  expect(screen.queryByLabelText('Name')).toBeNull();
  clearApplicationDraft(auth, 'public-A', 'other-ref');
  view.rerender(fixture());
  expect(screen.getByText('Continue saved application')).toBeInTheDocument();
  clearApplicationDraft(auth, 'public-A', 'ref-A');
  expect(sessionStorage.length).toBe(0);
});

it('discards the saved application and checks expiration again when continuing an old prompt', () => {
  let view = render(fixture());
  fireEvent.input(screen.getByLabelText('Name'), { target: { value: 'Old' } });
  view.unmount();
  view = render(fixture());
  fireEvent.click(screen.getByText('Discard saved application'));
  expect(sessionStorage.length).toBe(0);
  fireEvent.input(screen.getByLabelText('Name'), { target: { value: 'Expiring' } });
  view.unmount();
  render(fixture());
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 31 * 60 * 1000);
  fireEvent.click(screen.getByText('Continue saved application'));
  expect(screen.getByLabelText('Name').value).toBe('');
  expect(sessionStorage.length).toBe(0);
});
