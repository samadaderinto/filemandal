import React, { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  PdfInlineTextLayer,
  transitionPdfTextEditor,
  type PdfInlineText,
  type PdfTextEditorEvent,
  type PdfTextEditorState,
} from '../src/modules/pdf/PdfInlineTextLayer';
import { type Result } from '../src/shared/result';

const original: PdfInlineText = {
  id: 'text-1', pageIndex: 0, text: 'Draft', x: 50, y: 100, left: 0.25, top: 0.5,
  fontSize: 16, colorHex: '#0F172A',
};

function InlinePage({ initialState = { status: 'idle' } }: { readonly initialState?: PdfTextEditorState }): React.JSX.Element {
  const [state, setState] = useState<PdfTextEditorState>(initialState);
  const [text, setText] = useState<PdfInlineText>(original);
  const dispatch = (event: PdfTextEditorEvent): void => {
    const result: Result<PdfTextEditorState> = transitionPdfTextEditor(state, event);
    if (!result.ok) throw new Error(result.error.message);
    setState(result.value);
  };
  return (
    <div>
      <canvas aria-label="PDF page" />
      <PdfInlineTextLayer
        pageNumber={1}
        scale={1.5}
        editable
        annotations={[text]}
        state={state}
        onEdit={(draft: PdfInlineText): void => dispatch({ type: 'edit', draft })}
        onChange={(value: string): void => dispatch({ type: 'change', text: value })}
        onSave={(): void => {
          if (state.status !== 'editing') return;
          setText(state.draft);
          const saving: Result<PdfTextEditorState> = transitionPdfTextEditor(state, { type: 'save' });
          if (!saving.ok) throw new Error(saving.error.message);
          const done: Result<PdfTextEditorState> = transitionPdfTextEditor(saving.value, { type: 'complete' });
          if (!done.ok) throw new Error(done.error.message);
          setState(done.value);
        }}
        onCancel={(): void => dispatch({ type: 'cancel' })}
      />
    </div>
  );
}

describe('PDF inline text', (): void => {
  it('edits text in place and keeps the page canvas mounted', (): void => {
    render(<InlinePage />);
    const canvas: HTMLElement = screen.getByLabelText('PDF page');
    fireEvent.click(screen.getByRole('button', { name: 'Edit PDF text: Draft' }));
    const editor: HTMLElement = screen.getByRole('textbox', { name: 'PDF page text' });
    expect(editor).toHaveFocus();
    expect(editor).toHaveStyle({ left: '25%', top: '50%' });
    fireEvent.change(editor, { target: { value: 'Edited' } });
    fireEvent.keyDown(editor, { key: 'Enter' });
    expect(screen.getByRole('button', { name: 'Edit PDF text: Edited' })).toBeInTheDocument();
    expect(screen.getByLabelText('PDF page')).toBe(canvas);
  });
});

it('prefills the existing PDF text editor and cancels with Escape', (): void => {
  render(<InlinePage initialState={{ status: 'editing', draft: { ...original, originalText: 'Draft' } }} />);
  const input: HTMLElement = screen.getByRole('textbox', { name: 'Edit existing PDF text' });
  expect(input).toHaveValue('Draft');
  fireEvent.change(input, { target: { value: 'Changed draft' } });
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(screen.queryByRole('textbox', { name: 'Edit existing PDF text' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Edit PDF text: Draft' })).toBeInTheDocument();
});


it('keeps the original run size at the current zoom while typing', (): void => {
  render(<InlinePage initialState={{ status: 'editing', draft: { ...original, originalText: 'Draft', fontSize: 62 } }} />);
  const input: HTMLElement = screen.getByRole('textbox', { name: 'Edit existing PDF text' });
  expect(input).toHaveStyle({ fontSize: '93px' });
  fireEvent.change(input, { target: { value: 'Changed draft' } });
  expect(input).toHaveStyle({ fontSize: '93px' });
});
