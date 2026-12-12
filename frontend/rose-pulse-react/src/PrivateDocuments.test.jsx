import React from 'react';
import { it, expect, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PrivateDocuments } from './FilePicker.jsx';
it('shows an explicit empty document state', () => {
  render(<PrivateDocuments runtime={{}} files={[]} />);
  expect(screen.getByText('No supporting documents.')).toBeInTheDocument();
  expect(screen.queryByText('Connect to view these documents.')).toBeNull();
});
it('authenticated image opens a labelled viewer and Escape restores trigger focus', async () => {
  URL.createObjectURL = vi.fn(() => 'blob:synthetic');
  URL.revokeObjectURL = vi.fn();
  const runtime = {
    withVerifiedAccount: fn => fn('token'),
    api: {
      downloadSupportingDocument: vi.fn(async () => new Blob(['abc'], {
        type: 'image/png'
      }))
    }
  };
  render(<PrivateDocuments runtime={runtime} files={[{
    id: 'one',
    name: 'proof.png',
    mime_type: 'image/png'
  }]} />);
  const user = userEvent.setup();
  const trigger = screen.getByRole('button', {
    name: 'Preview proof.png'
  });
  expect(trigger).toContainElement(await screen.findByRole('img', {name: 'Document thumbnail: proof.png'}));
  trigger.focus();
  await user.keyboard('{Enter}');
  expect(await screen.findByRole('dialog', {
    name: 'proof.png'
  })).toBeInTheDocument();
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
});
it('ignores a late private response after record change and aborts the old request', async () => {
  let resolve;
  let signal;
  URL.createObjectURL = vi.fn(() => 'blob:private');
  URL.revokeObjectURL = vi.fn();
  const runtime = {
    withVerifiedAccount: fn => fn('token'),
    api: {
      downloadSupportingDocument: vi.fn((file, token, options) => {
        signal = options.signal;
        return new Promise(r => resolve = r);
      })
    }
  };
  const view = render(<PrivateDocuments runtime={runtime} recordId="first" files={[{
    id: 'one',
    name: 'proof.png',
    mime_type: 'image/png'
  }]} />);
  await waitFor(() => expect(runtime.api.downloadSupportingDocument).toHaveBeenCalledTimes(1));
  view.rerender(<PrivateDocuments runtime={runtime} recordId="second" files={[]} />);
  expect(signal.aborted).toBe(true);
  resolve(new Blob(['abc'], {
    type: 'image/png'
  }));
  await waitFor(() => expect(screen.getByText('No supporting documents.')).toBeInTheDocument());
  expect(URL.createObjectURL).not.toHaveBeenCalled();
});
it('opens the PDF filename and exposes a verified Blob for viewing or download', async () => {
  URL.createObjectURL = vi.fn(() => 'blob:pdf');
  URL.revokeObjectURL = vi.fn();
  const runtime = {
    withVerifiedAccount: fn => fn('token'),
    api: {
      downloadSupportingDocument: vi.fn(async () => new Blob(['abc'], {
        type: 'application/pdf'
      }))
    }
  };
  render(<PrivateDocuments runtime={runtime} files={[{
    id: 'pdf',
    name: 'proof.pdf',
    mime_type: 'application/pdf'
  }]} />);
  const user = userEvent.setup();
  const trigger = screen.getByRole('button', {name: 'Preview proof.pdf'});
  await user.click(within(trigger).getByText('proof.pdf'));
  const dialog = screen.getByRole('dialog', {name: 'proof.pdf'});
  const open = await within(dialog).findByRole('link', {name: 'Open original'});
  expect(open).toHaveAttribute('href', 'blob:pdf');
  expect(open).toHaveAttribute('target', '_blank');
  expect(open).toHaveAttribute('rel', 'noopener noreferrer');
  expect(within(dialog).getByRole('link', {name: 'Download'})).toHaveAttribute('download', 'proof.pdf');
  expect(runtime.api.downloadSupportingDocument).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({id: 'pdf'}), 'token', {signal: expect.any(AbortSignal)}
  );
  expect(document.querySelector('iframe,object,embed')).toBeNull();
  expect(within(dialog).getByText('Open the PDF in a new tab or download the original.')).toBeVisible();
  await user.keyboard('{Escape}');
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:pdf');
  expect(trigger).toHaveFocus();
});

it('changes the active authorized PDF within one viewer and revokes the previous link', async () => {
  const pdfViewerEnabled = Object.getOwnPropertyDescriptor(navigator, 'pdfViewerEnabled');
  Object.defineProperty(navigator, 'pdfViewerEnabled', { configurable: true, value: true });
  try {
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValueOnce('blob:second').mockReturnValueOnce('blob:first');
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const files = [
      { id: 'first', name: 'proof-of-address.pdf', mime_type: 'application/pdf' },
      { id: 'second', name: 'income-proof.pdf', mime_type: 'application/pdf' },
    ];
    const download = vi.fn(async () => new Blob(['synthetic'], { type: 'application/pdf' }));
    const runtime = { withVerifiedAccount: fn => fn('synthetic-token'), api: { downloadSupportingDocument: download } };
    render(<PrivateDocuments runtime={runtime} files={files} recordId="synthetic-reference"
      contextLabel="Synthetic participant" initialIndex={1} />);
    const user = userEvent.setup();
    const trigger = screen.getByRole('button', { name: 'View submitted documents' });
    await user.click(trigger);
    const dialog = screen.getByRole('dialog', { name: 'income-proof.pdf' });
    expect(within(dialog).getByText('Synthetic participant')).toBeVisible();
    expect(within(dialog).getByText('Document 2 of 2')).toBeVisible();
    expect(await within(dialog).findByRole('link', { name: 'Open original' })).toHaveAttribute('href', 'blob:second');
    expect(dialog.querySelector('object')).toHaveAttribute('data', 'blob:second');
    await user.click(within(dialog).getByRole('button', { name: 'Previous document' }));
    expect(dialog).toHaveAccessibleName('proof-of-address.pdf');
    expect(within(dialog).getByRole('heading', {name:'proof-of-address.pdf'})).toHaveFocus();
    expect(within(dialog).getByText('Document 1 of 2')).toBeVisible();
    expect(await within(dialog).findByRole('link', { name: 'Open original' })).toHaveAttribute('href', 'blob:first');
    expect(revoke).toHaveBeenCalledWith('blob:second');
    expect(create).toHaveBeenCalledTimes(2);
    expect(download.mock.calls.map(([file]) => file.id)).toEqual(['second', 'first']);
    await user.keyboard('{Escape}');
    expect(revoke).toHaveBeenCalledWith('blob:first');
    expect(trigger).toHaveFocus();
  } finally {
    if (pdfViewerEnabled) Object.defineProperty(navigator, 'pdfViewerEnabled', pdfViewerEnabled);
    else delete navigator.pdfViewerEnabled;
  }
});

it('downloads again after a failed request on the same card', async () => {
  const file = { id: 'pdf', name: 'proof.pdf', mime_type: 'application/pdf' };
  const download = vi.fn().mockRejectedValueOnce(new Error('Temporary failure'))
    .mockResolvedValueOnce(new Blob(['synthetic'], { type: 'application/pdf' }));
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const runtime = { withVerifiedAccount: fn => fn('synthetic-token'), api: { downloadSupportingDocument: download } };
  render(<PrivateDocuments runtime={runtime} files={[file]} />);
  const button = screen.getByRole('button', { name: 'Download proof.pdf' });
  await userEvent.click(button);
  expect(await screen.findByRole('alert')).toHaveTextContent('Temporary failure');
  await userEvent.click(button);
  await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
  expect(download).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('keeps Escape and Tab inside a document dialog nested in a registration dialog',async()=>{
 URL.createObjectURL=vi.fn(()=> 'blob:private');URL.revokeObjectURL=vi.fn();const parentKey=vi.fn();const runtime={withVerifiedAccount:fn=>fn('token'),api:{downloadSupportingDocument:vi.fn(async()=>new Blob(['abc'],{type:'image/png'}))}};
 render(<section role="dialog" aria-label="Registration" onKeyDown={parentKey}><PrivateDocuments runtime={runtime} recordId="record" files={[{id:'one',name:'proof.png',mime_type:'image/png'}]}/></section>);
 const user=userEvent.setup();await user.click(screen.getByRole('button',{name:'Preview proof.png'}));await screen.findByRole('dialog',{name:'proof.png'});parentKey.mockClear();await user.keyboard('{Tab}');expect(parentKey).not.toHaveBeenCalled();await user.keyboard('{Escape}');expect(parentKey).not.toHaveBeenCalled();expect(screen.getByRole('dialog',{name:'Registration'})).toBeInTheDocument();
});

it('shows private image thumbnails and PDF names only to the original verified account', async () => {
  const user = {id: 'synthetic-participant'};
  let auth = {user, revision: 1};
  let notify;
  const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:accepted-support-image');
  const revoke = vi.spyOn(URL, 'revokeObjectURL');
  const download = vi.fn(async () => new Blob(['synthetic'], {type: 'image/png'}));
  const runtime = {
    getSnapshot: () => auth,
    subscribe: (listener) => { notify = listener; return () => {}; },
    withVerifiedAccount: (fn) => fn('synthetic-test-token'),
    api: {downloadSupportingDocument: download},
  };
  const files = [
    {id: 'image', name: 'example.png', mime_type: 'image/png'},
    {id: 'pdf', name: 'example.pdf', mime_type: 'application/pdf'},
  ];
  render(<PrivateDocuments runtime={runtime} files={files} recordId="accepted" thumbnailOnly />);
  const thumbnail = await screen.findByRole('img', {name: 'Document thumbnail: example.png'});
  expect(thumbnail).toHaveAttribute('src', 'blob:accepted-support-image');
  expect(screen.getByText('example.pdf')).toBeVisible();
  expect(screen.queryByRole('button', {name: /Preview|Download/})).not.toBeInTheDocument();
  expect(download).toHaveBeenCalledExactlyOnceWith(files[0], 'synthetic-test-token', {signal: expect.any(AbortSignal)});
  const signal = download.mock.calls[0][2].signal;
  act(() => {
    auth = {user: {id: 'different-account'}, revision: 2};
    notify();
  });
  expect(thumbnail).not.toBeInTheDocument();
  expect(screen.queryByText('example.pdf')).not.toBeInTheDocument();
  expect(signal.aborted).toBe(true);
  expect(revoke).toHaveBeenCalledWith('blob:accepted-support-image');
  expect(create).toHaveBeenCalledTimes(1);
  expect(download).toHaveBeenCalledTimes(1);
});
