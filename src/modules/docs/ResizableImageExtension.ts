import Image from '@tiptap/extension-image';
import { ReactNodeViewRenderer } from '@tiptap/react';
import { ResizableImageView } from './ResizableImageView';

export const ResizableImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      width: {
        default: '100%',
        parseHTML: (element: HTMLElement): string => element.style.width || '100%',
        renderHTML: (attributes: Record<string, unknown>): Record<string, string> => ({
          style: `width: ${String(attributes['width'] ?? '100%')}`,
        }),
      },
      align: {
        default: 'left',
        parseHTML: (element: HTMLElement): string =>
          element.getAttribute('data-align') || 'left',
        renderHTML: (attributes: Record<string, unknown>): Record<string, string> => ({
          'data-align': String(attributes['align'] ?? 'left'),
        }),
      },
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(ResizableImageView);
  },
});
