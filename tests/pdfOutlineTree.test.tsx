import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PdfOutlineTree } from '../src/components/PdfOutlineTree';
import { type PdfOutlineItem } from '../src/engines/pdfRenderEngine';

const SAMPLE_OUTLINE: ReadonlyArray<PdfOutlineItem> = [
  {
    id: 'o1',
    title: 'CHAPTER ONE',
    pageNumber: 5,
    children: [
      { id: 'o1-1', title: '1.0 INTRODUCTION', pageNumber: 6, children: [] },
      { id: 'o1-2', title: '1.1 Scope of the report', pageNumber: 8, children: [] },
    ],
  },
  {
    id: 'o2',
    title: 'CHAPTER TWO',
    pageNumber: 12,
    children: [],
  },
];

describe('PdfOutlineTree', () => {
  it('renders nested headings, filters via search, collapses children, and jumps to page', () => {
    const selected: number[] = [];
    render(
      <PdfOutlineTree
        items={SAMPLE_OUTLINE}
        currentPage={5}
        onSelectPage={(p) => selected.push(p)}
      />,
    );

    expect(screen.getByText('CHAPTER ONE')).toBeInTheDocument();
    expect(screen.getByText('1.0 INTRODUCTION')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /1\.1 Scope of the report/i }));
    expect(selected).toEqual([8]);

    fireEvent.click(screen.getByRole('button', { name: 'Collapse CHAPTER ONE' }));
    expect(screen.queryByText('1.0 INTRODUCTION')).toBeNull();

    fireEvent.change(screen.getByLabelText('Search outline'), { target: { value: 'CHAPTER TWO' } });
    expect(screen.getByText('CHAPTER TWO')).toBeInTheDocument();
    expect(screen.queryByText('CHAPTER ONE')).toBeNull();
  });
});
