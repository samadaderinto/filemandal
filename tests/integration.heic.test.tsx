import { it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';
import { HeicPreview } from '../src/components/HeicPreview';
import { getFilemanApi } from '../src/services/ipcClient';
import { createAppError, err } from '../src/shared/result';
it('shows the codec error for an unreadable photo', async (): Promise<void> => {
  window.filemanApi = { ...getFilemanApi(), decodeHeic: async () => err(createAppError('CONVERSION_FAILED', 'Photo is unreadable')) };
  try {
    render(<HeicPreview file={{ name: 'IMG.HEIC', path: 'IMG.HEIC', bytes: new Uint8Array() }} />);
    expect(await screen.findByText('Photo is unreadable')).toBeInTheDocument();
  } finally { delete window.filemanApi; }
});
