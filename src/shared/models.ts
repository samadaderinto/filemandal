export type ThemeMode = 'light' | 'dark';

export type DocumentKind =
  | 'doc'
  | 'slides'
  | 'sheets'
  | 'whiteboard'
  | 'note'
  | 'kanban'
  | 'diagram'
  | 'calendar'
  | 'pdf'
  | 'epub'
  | 'docx'
  | 'image';

export interface WorkspaceFileEntry {
  readonly id: string;
  readonly name: string;
  readonly path: string;
  readonly kind: DocumentKind;
  readonly sizeBytes: number;
  readonly updatedAt: number;
}

export interface EmbeddedMediaItem {
  readonly id: string;
  readonly kind: 'video' | 'slides';
  readonly title: string;
  readonly sourcePath: string;
}

export interface DocSnapshot {
  readonly id: string;
  readonly savedAt: number;
  readonly label: string;
  readonly htmlContent: string;
}

export interface DocComment {
  readonly id: string;
  readonly author: string;
  readonly text: string;
  readonly createdAt: number;
  readonly resolved: boolean;
}

export interface DocPageSettings {
  readonly layoutMode: 'pages' | 'pageless';
  readonly pageSize: 'a4' | 'letter';
  readonly orientation: 'portrait' | 'landscape';
  readonly margins: 'normal' | 'narrow' | 'wide';
  readonly headerText: string;
  readonly footerText: string;
}

export interface DocTypography {
  readonly fontFamily: string;
  readonly fontSizePx: number;
}

export interface DocDocument {
  readonly id: string;
  readonly title: string;
  readonly htmlContent: string;
  readonly embeddedMedia: ReadonlyArray<EmbeddedMediaItem>;
  readonly snapshots?: ReadonlyArray<DocSnapshot>;
  readonly comments?: ReadonlyArray<DocComment>;
  readonly starred?: boolean;
  readonly pageSettings?: DocPageSettings;
  readonly typography?: DocTypography;
  readonly updatedAt: number;
}

export type SlideElementKind = 'text' | 'shape' | 'image' | 'table';
export type SlideShapeKind = 'rect' | 'circle' | 'triangle' | 'star' | 'arrow';
export type SlideTransition = 'none' | 'fade' | 'slide';

export interface SlideElement {
  readonly id: string;
  readonly kind: SlideElementKind;
  readonly shapeKind?: SlideShapeKind;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly content: string;
  readonly tableRows?: ReadonlyArray<ReadonlyArray<string>>;
  readonly fillColor: string;
  readonly textColor: string;
  readonly highlightColor?: string;
  readonly href?: string;
  readonly fontSize: number;
  readonly fontFamily?: string;
  readonly lineHeight?: number;
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly underline?: boolean;
  readonly strikethrough?: boolean;
  readonly textAlign?: 'left' | 'center' | 'right';
  readonly rotation?: number;
  readonly locked?: boolean;
  readonly opacity?: number;
  readonly borderRadius?: number;
  readonly borderWidth?: number;
  readonly borderColor?: string;
  readonly imageFilter?: 'none' | 'grayscale' | 'sepia' | 'blur' | 'contrast';
  readonly shadow?: boolean;
}

export interface SlideItem {
  readonly id: string;
  readonly title: string;
  readonly backgroundColor: string;
  readonly gradient?: string;
  readonly transition?: SlideTransition;
  readonly notes: string;
  readonly elements: ReadonlyArray<SlideElement>;
}

export interface SlideDeck {
  readonly id: string;
  readonly title: string;
  readonly slides: ReadonlyArray<SlideItem>;
  readonly starred?: boolean;
  readonly showSlideNumbers?: boolean;
  readonly comments?: ReadonlyArray<DocComment>;
  readonly snapshots?: ReadonlyArray<DocSnapshot>;
  readonly updatedAt: number;
}

export type SheetNumberFormat = 'plain' | 'currency' | 'percent' | 'decimal';

export interface SheetCell {
  readonly raw: string;
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly underline?: boolean;
  readonly strikethrough?: boolean;
  readonly border?: boolean;
  readonly align?: 'left' | 'center' | 'right';
  readonly bgColor?: string;
  readonly textColor?: string;
  readonly fontSize?: number;
  readonly fontFamily?: string;
  readonly wrapText?: boolean;
  readonly checkbox?: boolean;
  readonly dropdownOptions?: ReadonlyArray<string>;
  readonly colSpan?: number;
  readonly rowSpan?: number;
  readonly mergedInto?: string;
  readonly href?: string;
  readonly numberFormat?: SheetNumberFormat;
}

export interface SheetTab {
  readonly id: string;
  readonly name: string;
  readonly rowCount: number;
  readonly colCount: number;
  readonly freezeHeader: boolean;
  readonly colWidths: Readonly<Record<number, number>>;
  readonly rowHeights: Readonly<Record<number, number>>;
  readonly cells: Readonly<Record<string, SheetCell>>;
}

export interface SheetSnapshot {
  readonly id: string;
  readonly savedAt: number;
  readonly label: string;
  readonly cells: Readonly<Record<string, SheetCell>>;
}

export interface SheetDocument {
  readonly id: string;
  readonly title: string;
  readonly rowCount: number;
  readonly colCount: number;
  readonly cells: Readonly<Record<string, SheetCell>>;
  readonly tabs?: ReadonlyArray<SheetTab>;
  readonly activeTabId?: string;
  readonly namedRanges?: Readonly<Record<string, string>>;
  readonly starred?: boolean;
  readonly comments?: ReadonlyArray<DocComment>;
  readonly snapshots?: ReadonlyArray<SheetSnapshot>;
  readonly updatedAt: number;
}

export type WhiteboardElementKind =
  | 'rectangle'
  | 'ellipse'
  | 'diamond'
  | 'arrow'
  | 'line'
  | 'pen'
  | 'text'
  | 'image'
  | 'frame';

export interface WhiteboardPoint {
  readonly x: number;
  readonly y: number;
}

export interface WhiteboardElement {
  readonly id: string;
  readonly kind: WhiteboardElementKind;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly endX?: number;
  readonly endY?: number;
  readonly points?: ReadonlyArray<WhiteboardPoint>;
  readonly text?: string;
  readonly imageDataUrl?: string;
  readonly strokeColor: string;
  readonly fillColor: string;
  readonly strokeWidth: number;
  readonly strokeStyle?: 'solid' | 'dashed' | 'dotted';
  readonly rounded?: boolean;
  readonly rotation?: number;
  readonly groupId?: string;
  readonly locked?: boolean;
  readonly roughness: 0 | 1;
  readonly opacity: number;
  readonly fontSize: number;
  readonly fontFamily?: string;
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly underline?: boolean;
  readonly strikethrough?: boolean;
  readonly textAlign?: 'left' | 'center' | 'right';
  readonly flippedH?: boolean;
  readonly cornerRadius?: number;
}

export interface WhiteboardDocument {
  readonly id: string;
  readonly title: string;
  readonly backgroundColor: string;
  readonly gridEnabled: boolean;
  readonly elements: ReadonlyArray<WhiteboardElement>;
  readonly updatedAt: number;
}

export interface NoteEntry {
  readonly id: string;
  readonly title: string;
  readonly content: string;
  readonly tags: ReadonlyArray<string>;
  readonly pinned?: boolean;
  readonly updatedAt: number;
}

export interface NoteVaultDocument {
  readonly id: string;
  readonly title: string;
  readonly notes: ReadonlyArray<NoteEntry>;
  readonly activeNoteId: string;
  readonly updatedAt: number;
}

export type KanbanPriority = 'low' | 'medium' | 'high';

export interface KanbanSubtask {
  readonly id: string;
  readonly text: string;
  readonly done: boolean;
}

export interface KanbanCard {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly priority: KanbanPriority;
  readonly tag?: string;
  readonly labels?: ReadonlyArray<string>;
  readonly checklist?: ReadonlyArray<KanbanSubtask>;
  readonly dueDate?: string;
}

export interface KanbanColumn {
  readonly id: string;
  readonly title: string;
  readonly wipLimit?: number;
  readonly cards: ReadonlyArray<KanbanCard>;
}

export interface KanbanBoardDocument {
  readonly id: string;
  readonly title: string;
  readonly columns: ReadonlyArray<KanbanColumn>;
  readonly updatedAt: number;
}

export type DiagramKind = 'flowchart' | 'sequence' | 'erd' | 'mindmap' | 'gantt' | 'class' | 'state';

export interface DiagramDocument {
  readonly id: string;
  readonly title: string;
  readonly kind: DiagramKind;
  readonly code: string;
  readonly updatedAt: number;
}

export type CalendarRecurrence = 'none' | 'daily' | 'weekly' | 'monthly';

export interface CalendarEventItem {
  readonly id: string;
  readonly title: string;
  readonly date: string;
  readonly startTime: string;
  readonly endTime: string;
  readonly color: string;
  readonly notes?: string;
  readonly location?: string;
  readonly allDay?: boolean;
  readonly recurrence?: CalendarRecurrence;
}

export interface CalendarDocument {
  readonly id: string;
  readonly title: string;
  readonly events: ReadonlyArray<CalendarEventItem>;
  readonly updatedAt: number;
}

export type OrganizerCategory =
  | 'Videos'
  | 'Audio'
  | 'Images'
  | 'Documents'
  | 'Sheets & Data'
  | 'Presentations'
  | 'Code & Projects'
  | 'Archives & Installers'
  | 'Other';

export interface OrganizerRule {
  readonly category: OrganizerCategory;
  readonly extensions: ReadonlyArray<string>;
  readonly targetSubfolder: string;
  readonly enabled: boolean;
}

export interface OrganizerConfig {
  readonly alwaysOn: boolean;
  readonly keepRunningInBackground: boolean;
  readonly launchAtLogin: boolean;
  readonly downloadsGraceMinutes: number;
  readonly watchedFolders: ReadonlyArray<string>;
  readonly organizedRoot: string;
  readonly organizeLooseFolders: boolean;
  readonly groupByMonth?: boolean;
  readonly rules: ReadonlyArray<OrganizerRule>;
}

export interface OrganizerPlannedMove {
  readonly sourcePath: string;
  readonly fileName: string;
  readonly category: OrganizerCategory;
  readonly destinationPath: string;
  readonly sizeBytes: number;
  readonly ageMinutes: number;
  readonly reason: string;
}

export interface OrganizerMoveRecord {
  readonly id: string;
  readonly batchId: string;
  readonly fileName: string;
  readonly fromPath: string;
  readonly toPath: string;
  readonly category: OrganizerCategory;
  readonly movedAt: number;
}

export interface OrganizerStatusSnapshot {
  readonly config: OrganizerConfig;
  readonly isRunning: boolean;
  readonly lastScanAt: number | null;
  readonly pendingDownloadsCount: number;
  readonly recentMoves: ReadonlyArray<OrganizerMoveRecord>;
}
