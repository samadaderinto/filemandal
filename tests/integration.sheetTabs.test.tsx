// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { reorderSheetTabs, SheetsWorkspace } from '../src/modules/sheets/SheetsWorkspace';
import { type SheetTab } from '../src/shared/models';

function makeTab(id: string, name: string): SheetTab {
  return {
    id,
    name,
    rowCount: 10,
    colCount: 10,
    freezeHeader: false,
    colWidths: {},
    rowHeights: {},
    cells: {},
  };
}

describe('Sheets tab renaming and drag-and-drop reordering', () => {
  afterEach(() => {
    cleanup();
  });

  it('reorders tabs cleanly via reorderSheetTabs', () => {
    const tabs = [makeTab('t1', 'Sheet 1'), makeTab('t2', 'Sheet 2'), makeTab('t3', 'Sheet 3')];
    expect(reorderSheetTabs(tabs, 't3', 't1').map((t) => t.name)).toEqual([
      'Sheet 3',
      'Sheet 1',
      'Sheet 2',
    ]);
    expect(reorderSheetTabs(tabs, 't1', 't1')).toBe(tabs);
  });

  it('renames an inactive sheet tab from its side menu, reorders via drag and drop, and deletes from menu', () => {
    render(<SheetsWorkspace />);

    fireEvent.click(screen.getByRole('button', { name: /Add Sheet/i }));
    // Switch back to Sheet 1 so Sheet 2 is NOT active
    fireEvent.click(screen.getByRole('button', { name: 'Sheet 1' }));

    // Open Sheet 2's side menu without entering Sheet 2
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Sheet 2' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));

    const renameInput = screen.getByLabelText('Rename sheet tab');
    fireEvent.change(renameInput, { target: { value: 'Expenses' } });
    fireEvent.keyDown(renameInput, { key: 'Enter' });

    expect(screen.getByRole('button', { name: 'Expenses' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sheet 2' })).not.toBeInTheDocument();

    const footer = screen.getByRole('button', { name: /Add Sheet/i }).closest('footer');
    expect(footer).not.toBeNull();
    if (!footer) return;

    const expensesTab = screen.getByRole('button', { name: 'Expenses' }).closest('[draggable="true"]');
    const sheet1Tab = screen.getByRole('button', { name: 'Sheet 1' }).closest('[draggable="true"]');
    expect(expensesTab).not.toBeNull();
    expect(sheet1Tab).not.toBeNull();
    if (!expensesTab || !sheet1Tab) return;

    const dataTransfer = {
      effectAllowed: 'move',
      setData: (): void => {},
      getData: (): string => '',
    };
    fireEvent.dragStart(expensesTab, { dataTransfer });
    fireEvent.dragOver(sheet1Tab, { dataTransfer });
    fireEvent.drop(sheet1Tab, { dataTransfer });
    fireEvent.dragEnd(expensesTab, { dataTransfer });

    const tabButtons = within(footer)
      .getAllByRole('button')
      .map((b) => b.textContent?.trim())
      .filter((txt) => txt === 'Expenses' || txt === 'Sheet 1');
    expect(tabButtons).toEqual(['Expenses', 'Sheet 1']);

    // Delete Expenses from its side menu
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Expenses' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    expect(screen.queryByRole('button', { name: 'Expenses' })).not.toBeInTheDocument();
  }, 15000);
});
