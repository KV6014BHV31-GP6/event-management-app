import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { DemoImage } from './DemoControls.jsx';

it('retries the failed URL after reconnecting and leaves loaded images mounted', () => {
  const src = '/uploads/events/fixture.webp';
  const { container } = render(
    <DemoImage src={src} alt="Community event" announceLoading fallback={<span>Event placeholder</span>} />,
  );
  expect(screen.getByRole('status')).toHaveTextContent('Loading event image…');
  expect(screen.getByRole('img')).toHaveAttribute('data-load-state', 'pending');
  fireEvent.error(screen.getByRole('img'));
  expect(screen.getByText('Event placeholder')).toBeVisible();
  expect(container.querySelector('[data-load-state="failed"]')).toBeVisible();
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
  fireEvent(window, new Event('online'));
  const image = screen.getByRole('img');
  expect(image).toHaveAttribute('src', src);
  expect(image).toHaveAttribute('data-load-state', 'pending');
  fireEvent.load(image);
  expect(image).toHaveAttribute('data-load-state', 'loaded');
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
  fireEvent(window, new Event('online'));
  expect(screen.getByRole('img')).toBe(image);
});

it('supports a manual retry of the same URL', () => {
  const src = '/uploads/events/fixture.webp';
  render(<DemoImage src={src} alt="Community event" fallback={<span>Event placeholder</span>} />);
  fireEvent.error(screen.getByRole('img'));
  fireEvent.click(screen.getByRole('button', { name: 'Retry image' }));
  expect(screen.getByRole('img')).toHaveAttribute('src', src);
});

it('can show an image failure inside a thumbnail without adding a nested button', () => {
  render(<button type="button"><DemoImage src="/uploads/thumbnail.webp" alt="Show photo" /></button>);
  const thumbnail = screen.getByRole('img');
  fireEvent.error(thumbnail);
  expect(thumbnail).toHaveAttribute('data-load-state', 'failed');
  expect(screen.getAllByRole('button')).toHaveLength(1);
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
});

it('preserves the original public file URL for imported and new images', () => {
  const renderImage = id => <DemoImage alt="Activity" src={'/api/v2/files/' + id + '/content'} />;
  const {rerender} = render(renderImage('5N9QMJGVVJ8AC7254BC21DGV85'));
  expect(screen.getByRole('img')).toHaveAttribute('src', '/api/v2/files/5N9QMJGVVJ8AC7254BC21DGV85/content');
  const fresh = '5N9QMJGVVJ8AC7254BC21DGV86';
  rerender(renderImage(fresh));
  expect(screen.getByRole('img')).toHaveAttribute('src', '/api/v2/files/' + fresh + '/content');
});
