import * as vscode from "vscode"
import * as path from "path"
import * as fs from "fs-extra"
import { Note } from "./note"
import { getRootFolders } from "./util"

export class NotesViewProvider
  implements vscode.TreeDataProvider<NoteTreeItem>
{
  private _onDidChangeTreeData: vscode.EventEmitter<
    NoteTreeItem | undefined | null | void
  > = new vscode.EventEmitter<NoteTreeItem | undefined | null | void>()
  readonly onDidChangeTreeData: vscode.Event<
    NoteTreeItem | undefined | null | void
  > = this._onDidChangeTreeData.event

  constructor(private workspaceRoot: string) {
    console.log(
      "Line Note: NotesViewProvider initialized with workspace root:",
      workspaceRoot
    )
  }

  refresh(): void {
    console.log("Line Note: NotesViewProvider refresh called")
    this._onDidChangeTreeData.fire()
  }

  getTreeItem(element: NoteTreeItem): vscode.TreeItem {
    return element
  }

  async getChildren(element?: NoteTreeItem): Promise<NoteTreeItem[]> {
    console.log(
      "Line Note: getChildren called with element:",
      element ? element.label : "root"
    )

    if (!this.workspaceRoot) {
      console.log("Line Note: No workspace root, returning empty array")
      return Promise.resolve([])
    }

    if (!element) {
      // Root level - show files with notes
      console.log("Line Note: Getting files with notes")
      const files = await this.getFilesWithNotes()
      console.log("Line Note: Found files with notes:", files.length)
      if (files.length === 0) {
        console.log(
          "Line Note: No files with notes found, showing empty message"
        )
        return [new EmptyNoteItem()]
      }
      return files
    } else if (element instanceof FileNoteItem) {
      // File level - show notes for this file
      console.log("Line Note: Getting notes for file:", element.filePath)
      const notes = await this.getNotesForFile(element.filePath)
      console.log("Line Note: Found notes for file:", notes.length)
      if (notes.length === 0) {
        console.log("Line Note: No notes found for file, showing empty message")
        return [new EmptyNoteItem()]
      }
      return notes
    }

    return []
  }

  private async getFilesWithNotes(): Promise<FileNoteItem[]> {
    console.log("Line Note: Starting getFilesWithNotes")
    const result = await getRootFolders(this.workspaceRoot)
    if (!result) {
      console.log("Line Note: No root folders found")
      return []
    }
    const [, noteRoot] = result
    console.log("Line Note: Note root directory:", noteRoot)
    const files = new Map<string, number>()

    try {
      await this.findNotes(noteRoot, files)
      console.log("Line Note: Found files with notes:", files.size)
    } catch (error) {
      console.error("Line Note: Error finding notes:", error)
    }

    return Array.from(files.entries()).map(([filePath, noteCount]) => {
      console.log(
        "Line Note: Creating FileNoteItem for:",
        filePath,
        "with",
        noteCount,
        "notes"
      )
      return new FileNoteItem(
        filePath,
        vscode.TreeItemCollapsibleState.Collapsed,
        noteCount
      )
    })
  }

  private async findNotes(
    dir: string,
    files: Map<string, number>
  ): Promise<void> {
    console.log("Line Note: Searching for notes in directory:", dir)
    const entries = await fs.readdir(dir, { withFileTypes: true })
    console.log("Line Note: Found entries in directory:", entries.length)

    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name)

      if (entry.isDirectory()) {
        await this.findNotes(fullPath, files)
      } else if (entry.name.endsWith(".md")) {
        try {
          console.log("Line Note: Processing note file:", fullPath)
          const note = await Note.fromNotePath(fullPath)
          const count = files.get(note.fsPath) || 0
          files.set(note.fsPath, count + 1)
          console.log(
            "Line Note: Added note for file:",
            note.fsPath,
            "count:",
            count + 1
          )
        } catch (error) {
          console.error(
            "Line Note: Error processing note",
            fullPath,
            ":",
            error
          )
        }
      }
    }
  }

  private async getNotesForFile(filePath: string): Promise<NoteItem[]> {
    console.log("Line Note: Getting notes for file:", filePath)
    const result = await getRootFolders(filePath)
    if (!result) {
      console.log("Line Note: No root folders found")
      return []
    }
    const [projectRoot, noteRoot] = result
    const notes: NoteItem[] = []

    try {
      // Search for notes using the old format pattern
      // Notes are stored as: noteRoot/path/to/file.js#L1.md
      const relativeToProject = path.relative(projectRoot, filePath)
      const noteFilePattern = path.join(noteRoot, relativeToProject + "#L*.md")

      console.log("Line Note: Looking for notes with pattern:", noteFilePattern)

      // First get all files in the notes directory
      const allNotesInRoot = await this.getAllNotesInDirectory(noteRoot)

      // Filter to find notes for this file
      for (const notePath of allNotesInRoot) {
        // Check if this note belongs to our file
        if (notePath.includes(relativeToProject + "#L")) {
          try {
            console.log("Line Note: Processing note:", notePath)
            const note = await Note.fromNotePath(notePath)
            const content = await note.read()
            notes.push(new NoteItem(note, content))
            console.log(
              "Line Note: Added note for lines:",
              note.from,
              "-",
              note.to
            )
          } catch (error) {
            console.error(
              "Line Note: Error processing note",
              notePath,
              ":",
              error
            )
          }
        }
      }

      if (notes.length === 0) {
        console.log("Line Note: No notes found for file:", filePath)
      } else {
        console.log(
          "Line Note: Found",
          notes.length,
          "notes for file:",
          filePath
        )
      }
    } catch (error) {
      console.error("Line Note: Error getting notes for file:", error)
    }

    return notes
  }

  // Helper method to get all note files recursively
  private async getAllNotesInDirectory(directory: string): Promise<string[]> {
    console.log("Line Note: Getting all notes in directory:", directory)
    const result: string[] = []

    try {
      const entries = await fs.readdir(directory, { withFileTypes: true })

      for (const entry of entries) {
        const fullPath = path.join(directory, entry.name)

        if (entry.isDirectory()) {
          // Recursively search subdirectories
          const subDirNotes = await this.getAllNotesInDirectory(fullPath)
          result.push(...subDirNotes)
        } else if (entry.name.endsWith(".md")) {
          // Add note files
          result.push(fullPath)
        }
      }
    } catch (error) {
      console.error("Line Note: Error listing directory:", directory, error)
    }

    return result
  }
}

abstract class NoteTreeItem extends vscode.TreeItem {
  constructor(
    label: string,
    collapsibleState: vscode.TreeItemCollapsibleState,
    public readonly note?: Note
  ) {
    super(label, collapsibleState)
  }
}

class FileNoteItem extends NoteTreeItem {
  constructor(
    public readonly filePath: string,
    public readonly collapsibleState: vscode.TreeItemCollapsibleState,
    noteCount: number
  ) {
    super(path.basename(filePath), collapsibleState)
    this.tooltip = filePath
    this.description = `${noteCount} note${noteCount !== 1 ? "s" : ""}`
  }
}

class NoteItem extends NoteTreeItem {
  constructor(public readonly note: Note, content: string) {
    super(
      `Line ${note.from}${note.to > note.from ? `-${note.to}` : ""}`,
      vscode.TreeItemCollapsibleState.None,
      note
    )
    this.tooltip = content
    this.description =
      content.split("\n")[0].slice(0, 50) + (content.length > 50 ? "..." : "")
    this.command = {
      command: "linenote.revealLine",
      title: "Open Note",
      arguments: [
        {
          fsPath: note.fsPath,
          from: note.from,
          to: note.to,
        },
      ],
    }
  }
}

class EmptyNoteItem extends NoteTreeItem {
  constructor() {
    super("No notes found", vscode.TreeItemCollapsibleState.None)
    this.tooltip = "Add a note by selecting text and using the context menu"
  }
}
