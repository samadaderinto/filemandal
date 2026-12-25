import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { SidebarCloseButton } from '../src/components/SidebarCloseButton';

it('names the panel and closes it without submitting an enclosing form', (): void => {
  const close = vi.fn<() => void>();
  const submit = vi.fn<() => void>();
  render(<form onSubmit={submit}><SidebarCloseButton panel="agenda" onClose={close} /></form>);
  fireEvent.click(screen.getByRole('button', { name: 'Close agenda' }));
  expect(close).toHaveBeenCalledTimes(1);
  expect(submit).not.toHaveBeenCalled();
});
