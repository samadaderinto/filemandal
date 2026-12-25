import type { FC } from 'react';
import { X } from 'lucide-react';

interface SidebarCloseButtonProps {
  readonly panel: string;
  readonly onClose: () => void;
}

export const SidebarCloseButton: FC<SidebarCloseButtonProps> = ({ panel, onClose }) => (
  <button
    type="button"
    aria-label={`Close ${panel}`}
    title={`Close ${panel}`}
    onClick={onClose}
    className="ml-auto flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-slate-700 hover:bg-slate-200 focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-slate-200 dark:hover:bg-slate-800"
  >
    <X className="h-4 w-4" aria-hidden="true" />
  </button>
);
