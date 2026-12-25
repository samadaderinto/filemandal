import React from 'react';
import { type PdfTextAppearance } from '../../engines/pdfTextAppearance';
import { type PdfTextAnnotation } from '../../engines/pdfEngine';
import { createAppError, err, ok, type Result } from '../../shared/result';

export interface PdfInlineText extends PdfTextAnnotation {
  readonly id: string;
  readonly originalText?: string;
  readonly appearance?: PdfTextAppearance;
  readonly originalWidth?: number;
  readonly left: number;
  readonly top: number;
}

export type PdfTextEditorState =
  | { readonly status: 'idle' }
  | { readonly status: 'editing'; readonly draft: PdfInlineText }
  | { readonly status: 'saving'; readonly draft: PdfInlineText };

export type PdfTextEditorEvent =
  | { readonly type: 'edit'; readonly draft: PdfInlineText }
  | { readonly type: 'change'; readonly text: string }
  | { readonly type: 'save' }
  | { readonly type: 'complete' }
  | { readonly type: 'fail' }
  | { readonly type: 'cancel' };

export function transitionPdfTextEditor(state: PdfTextEditorState, event: PdfTextEditorEvent): Result<PdfTextEditorState> {
  if (event.type === 'edit' && state.status === 'idle') return ok({ status: 'editing', draft: event.draft });
  if (event.type === 'change' && state.status === 'editing') return ok({ status: 'editing', draft: { ...state.draft, text: event.text } });
  if (event.type === 'save' && state.status === 'editing') return ok({ status: 'saving', draft: state.draft });
  if (event.type === 'fail' && state.status === 'saving') return ok({ status: 'editing', draft: state.draft });
  if ((event.type === 'complete' && state.status === 'saving') || event.type === 'cancel') return ok({ status: 'idle' });
  return err(createAppError('INVALID_TRANSITION', 'The PDF text editor cannot complete that action.'));
}

interface PdfInlineTextLayerProps {
  readonly pageNumber: number;
  readonly scale: number;
  readonly editable: boolean;
  readonly annotations: readonly PdfInlineText[];
  readonly state: PdfTextEditorState;
  readonly onEdit: (annotation: PdfInlineText) => void;
  readonly onChange: (value: string) => void;
  readonly onSave: () => void;
  readonly onCancel: () => void;
}

function textPosition(annotation: PdfInlineText, scale: number): React.CSSProperties {
  return {
    left: `${annotation.left * 100}%`,
    top: `${annotation.top * 100}%`,
    color: annotation.colorHex,
    fontFamily: annotation.appearance?.fontFamily ?? 'Arial, Helvetica, sans-serif',
    fontWeight: annotation.appearance?.fontWeight ?? 400,
    fontStyle: annotation.appearance?.fontStyle ?? 'normal',
    fontSize: annotation.fontSize * scale,
    lineHeight: 1,
    transform: `translateY(-${annotation.appearance?.ascent ?? 0.84}em)`,
  };
}

export function PdfInlineTextLayer({
  pageNumber, scale, editable, annotations, state, onEdit, onChange, onSave, onCancel,
}: PdfInlineTextLayerProps): React.JSX.Element {
  const draft: PdfInlineText | null = state.status !== 'idle' && state.draft.pageIndex === pageNumber - 1
    ? state.draft : null;
  const inputRef: React.RefObject<HTMLInputElement | null> = React.useRef<HTMLInputElement>(null);
  const draftId: string | undefined = draft?.id;
  React.useLayoutEffect((): void => {
    if (draftId !== undefined) inputRef.current?.focus({ preventScroll: true });
  }, [draftId]);
  const pageText: PdfInlineText[] = annotations.filter((item: PdfInlineText): boolean =>
    item.pageIndex === pageNumber - 1 && item.id !== draft?.id,
  );
  return (
    <div className="pointer-events-none absolute inset-0" onClick={(event: React.MouseEvent<HTMLDivElement>): void => event.stopPropagation()}>
      {pageText.map((item: PdfInlineText): React.JSX.Element => editable ? (
        <button
          key={item.id}
          type="button"
          style={textPosition(item, scale)}
          className="pointer-events-auto absolute whitespace-pre px-0 hover:outline hover:outline-1 hover:outline-blue-500"
          aria-label={`Edit PDF text: ${item.text}`}
          onClick={(): void => onEdit(item)}
        >{item.text}</button>
      ) : (
        <span key={item.id} style={textPosition(item, scale)} className="absolute whitespace-pre">{item.text}</span>
      ))}
      {draft && (
        <input
          aria-label={draft.originalText !== undefined ? 'Edit existing PDF text' : 'PDF page text'}
          ref={inputRef}
          value={draft.text}
          readOnly={state.status === 'saving'}
          style={{
            ...textPosition(draft, scale),
            width: `min(max(${Math.max(10, draft.text.length + 1)}ch, ${(draft.originalWidth ?? 0) * scale + 4}px), ${Math.max(10, (1 - draft.left) * 100)}%)`,
          }}
          data-pdf-inline-input="true"
          className="pointer-events-auto absolute rounded-sm bg-white p-0 shadow-sm outline outline-1 outline-blue-500"
          onFocus={(event: React.FocusEvent<HTMLInputElement>): void => event.currentTarget.select()}
          onChange={(event: React.ChangeEvent<HTMLInputElement>): void => onChange(event.target.value)}
          onBlur={(): void => onSave()}
          onKeyDown={(event: React.KeyboardEvent<HTMLInputElement>): void => {
            if (event.nativeEvent.isComposing) return;
            if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z' && !event.shiftKey) {
              const original: string = annotations.find((item) => item.id === draft.id)?.text ?? '';
              if (draft.text === original) {
                event.preventDefault();
                onCancel();
                window.dispatchEvent(new CustomEvent('fileman:undo'));
                return;
              }
            }
            if (event.key === 'Enter') {
              event.preventDefault();
              onSave();
            } else if (event.key === 'Escape') {
              event.preventDefault();
              onCancel();
            }
          }}
        />
      )}
    </div>
  );
}
