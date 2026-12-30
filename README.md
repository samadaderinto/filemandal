# FilemanDAL

Write a report, check a spreadsheet and read the source material side by side. FilemanDAL keeps your documents in a local workspace and saves edits automatically.

[Download v0.1.1](https://github.com/samadaderinto/filemandal/releases/tag/v0.1.1) · [Try a workflow](#try-a-workflow) · [Build from source](#build-from-source)

![Home in FilemanDAL with workspace shortcuts and thumbnail previews of a packing list, survey log and field notes](docs/screenshots/home.png)

## Download

| Platform | Download | Installation |
| --- | --- | --- |
| macOS · Apple silicon | [Mac ZIP](https://github.com/samadaderinto/filemandal/releases/download/v0.1.1/FilemanDAL-0.1.1-mac-arm64.zip) | Unzip and drag filemanDAL into Applications. |
| Windows · x64 | [Windows installer](https://github.com/samadaderinto/filemandal/releases/download/v0.1.1/FilemanDAL-Setup-0.1.1-x64.exe) | Run Setup and open filemanDAL from Start. |
| Debian / Ubuntu · x64 | [Debian package](https://github.com/samadaderinto/filemandal/releases/download/v0.1.1/filemandal_0.1.1_amd64.deb) | From the download folder run `sudo apt install ./filemandal_0.1.1_amd64.deb`. Open it from Applications. |

The Mac build is ad hoc signed and has not been notarized. Windows and Linux packages are unsigned and were inspected on macOS without native launch tests. [Compare SHA-256 checksums](https://github.com/samadaderinto/filemandal/releases/download/v0.1.1/SHA256SUMS.txt).

## Try a workflow

### Turn field notes into a report

1. Open **Docs** and give the document a title. Use headings to build an outline as you write.
2. Open **Sheets** for measurements or import a CSV. Switch tabs to return to your notes.
3. Use **Split View** to keep reference material beside the draft. Export the finished document as DOCX or PDF.
4. Return to **Home**. The recent files grid shows a preview of each document. Star frequently used files or restore an item from Trash.

![Docs showing a sample coastal survey report, its heading outline, editing tools and export buttons](docs/screenshots/docs.png)

### Work with books and PDFs

Use **Reader** for PDFs and EPUBs. Open the page list or outline to jump to a section. In **PDF Studio**, double-click selectable text to edit it. A scanned page may contain only an image. Use **Study Search** to index a folder and find passages across PDFs.

| Workspace | What you can do |
| --- | --- |
| Slides, Whiteboard and Diagrams | Prepare a presentation, sketch an idea or lay out a flowchart. |
| Notes, Kanban and Calendar | Capture notes, move tasks between columns and plan recurring events. |
| Converter and Organizer | Transform text, convert files and manage folder rules. |

On a new installation, Auto-Organizer starts paused. Review the watched folders and destination before selecting **Start Always-On**, which can move files automatically. Existing settings are preserved.

Workspace files live under `~/Documents/FilemanDAL` by default. Use **Backup .zip** on Home to make a separate copy. Study Search needs `python3` with SQLite FTS5. HEIC conversion and legacy document import rely on macOS utilities.

## Build from source

Use Node.js 22 and pnpm. Install Python 3 for the indexing tests. Electron end-to-end tests need a graphical session.

```sh
pnpm install --frozen-lockfile
npm run typecheck
npm test -- --maxWorkers=1 --minWorkers=1
npm run build
npm run test:e2e
```

Run `npm run dev:electron` after building to work on the renderer. To package for your host, run `npm run build:mac`, `npm run build:win` or `npm run build:linux`. The desktop packages go into `release/`. For the iOS wrapper, use `npm run ios:sync` before opening the project in Xcode.
