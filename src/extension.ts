import * as vscode from "vscode"
import debounce = require("lodash.debounce")
import { Decorator } from "./decorator"
import { Note } from "./note"
import { NotesViewProvider } from "./notesViewProvider"
import {
  isNotePath,
  watchCorrespondingNotes,
  getCorrespondingNotes,
  removeNotCorrespondingNotes,
} from "./noteUtil"

export const activate = (context: vscode.ExtensionContext) => {
  console.log("Line Note: Extension activating...")

  const decorator: Decorator = new Decorator(context)
  let disposed: boolean = false
  let notesViewProvider: NotesViewProvider | undefined
  let viewInitialized: boolean = false

  // Register all commands first
  const commands = [
    vscode.commands.registerCommand("linenote.refreshNotes", () => {
      console.log("Line Note: Refresh command triggered")
      if (notesViewProvider) {
        notesViewProvider.refresh()
        console.log("Line Note: View refreshed")
      } else {
        console.log("Line Note: No view provider available for refresh")
        // Try to initialize view if not done already
        if (!viewInitialized) {
          initializeViewProvider()
        }
      }
    }),
    vscode.commands.registerCommand("linenote.addNote", async () => {
      try {
        const editor = vscode.window.activeTextEditor
        if (editor) {
          const fsPath = editor.document.uri.fsPath
          // do not create notes of notes
          if (await isNotePath(fsPath)) {
            return
          }
          const [from, to] = getSelectionLineRange(editor)

          try {
            const note = await Note.fromFsPath(fsPath, from, to)

            // create empty note if it does not exist
            if (!(await note.noteExists())) {
              await note.write("")
            }
            await note.open()
          } catch (error: any) {
            console.error("Line Note: Error creating note:", error)
            vscode.window.showErrorMessage(
              `Line Note: Could not create note. ${error.message}`
            )
          }
        }
      } catch (error: any) {
        console.error("Line Note: Error in addNote command:", error)
      }
    }),
    vscode.commands.registerCommand(
      "linenote.openNote",
      async (notePath?: string) => {
        try {
          const editor = vscode.window.activeTextEditor
          if (notePath) {
            // open specified note (when invoked from the hover text)
            try {
              const note = await Note.fromNotePath(notePath)
              await note.open()
            } catch (error: any) {
              console.error("Line Note: Error opening note from path:", error)
              vscode.window.showErrorMessage(
                `Line Note: Could not open note. ${error.message}`
              )
            }
          } else if (editor) {
            // open all notes at current cursor (when invoked from the command palette)
            const fsPath = editor.document.uri.fsPath
            if (await isNotePath(fsPath)) {
              return
            }
            try {
              const notes = await getCorrespondingNotes(fsPath)
              const [from, to] = getSelectionLineRange(editor)
              await Promise.all(
                notes
                  .filter((note) => note.isOverlapped(from, to))
                  .map(async (note) => await note.open())
              )
            } catch (error: any) {
              console.error("Line Note: Error opening notes:", error)
              vscode.window.showErrorMessage(
                `Line Note: Could not open notes. ${error.message}`
              )
            }
          }
        } catch (error: any) {
          console.error("Line Note: Error in openNote command:", error)
        }
      }
    ),
    vscode.commands.registerCommand(
      "linenote.removeNote",
      async (notePath?: string) => {
        try {
          const editor = vscode.window.activeTextEditor
          if (notePath) {
            // remove specified note (when invoked from the hover text)
            try {
              const note = await Note.fromNotePath(notePath)
              await note.remove()
              decorateDebounce()
            } catch (error: any) {
              console.error("Line Note: Error removing note from path:", error)
              vscode.window.showErrorMessage(
                `Line Note: Could not remove note. ${error.message}`
              )
            }
          } else if (editor) {
            // remove one note at current cursor (when invoked from the command palette)
            const fsPath = editor.document.uri.fsPath
            if (await isNotePath(fsPath)) {
              return
            }
            try {
              const notes = await getCorrespondingNotes(fsPath)
              const [from, to] = getSelectionLineRange(editor)
              const note = notes.find((note) => note.isOverlapped(from, to))
              if (note) {
                await note.remove()
                decorateDebounce()
              }
            } catch (error: any) {
              console.error("Line Note: Error removing note:", error)
              vscode.window.showErrorMessage(
                `Line Note: Could not remove note. ${error.message}`
              )
            }
          }
        } catch (error: any) {
          console.error("Line Note: Error in removeNote command:", error)
        }
      }
    ),
    vscode.commands.registerCommand(
      "linenote.revealLine",
      async ({
        fsPath,
        from,
        to,
      }: {
        fsPath: string
        from: number
        to: number
      }) => {
        try {
          console.log(`Line Note: Revealing lines ${from}-${to} in ${fsPath}`)

          // First, open the document
          const doc = await vscode.workspace.openTextDocument(
            vscode.Uri.file(fsPath)
          )

          // Create a selection from the specified line range
          // Subtract 1 because API's line number starts with 0, not 1
          const selection = new vscode.Range(
            doc.lineAt(Math.max(0, from - 1)).range.start,
            doc.lineAt(Math.min(doc.lineCount - 1, to - 1)).range.end
          )

          // Show the document with the selection
          await vscode.window.showTextDocument(doc, {
            selection,
            viewColumn: vscode.ViewColumn.Active,
            preserveFocus: false,
            preview: false,
          })

          console.log(
            `Line Note: Successfully revealed lines ${from}-${to} in ${fsPath}`
          )
        } catch (error: any) {
          console.error("Line Note: Error revealing lines:", error)
          vscode.window.showErrorMessage(
            `Line Note: Could not navigate to the specified location. ${error.message}`
          )
        }
      }
    ),
  ]

  // Add all commands to subscriptions
  commands.forEach((command) => context.subscriptions.push(command))
  console.log("Line Note: All commands registered")

  // Initialize the view provider when workspace is ready
  const initializeViewProvider = async () => {
    // Prevent multiple initializations
    if (viewInitialized) {
      return
    }

    try {
      // Check if workspace folders are available
      const workspaceFolders = vscode.workspace.workspaceFolders

      // If no workspace folders, delay initialization
      if (!workspaceFolders || workspaceFolders.length === 0) {
        console.log(
          "Line Note: No workspace folder found, will try again later"
        )
        vscode.window.showInformationMessage(
          "Line Note: Please open a workspace folder to use the notes view."
        )
        return
      }

      const workspaceRoot = workspaceFolders[0].uri.fsPath
      console.log(
        "Line Note: Creating NotesViewProvider with workspace root:",
        workspaceRoot
      )

      notesViewProvider = new NotesViewProvider(workspaceRoot)
      viewInitialized = true

      // Register the view provider
      console.log("Line Note: Creating TreeView...")
      const treeView = vscode.window.createTreeView("linenote-notes-view", {
        treeDataProvider: notesViewProvider,
        showCollapseAll: true,
      })
      console.log("Line Note: TreeView created successfully")

      context.subscriptions.push(treeView)

      // Refresh the view when notes are added, removed, or modified
      context.subscriptions.push(
        vscode.workspace.onDidChangeTextDocument(() => {
          console.log("Line Note: Text document changed, refreshing view")
          notesViewProvider?.refresh()
        }),
        vscode.workspace.onDidCreateFiles(() => {
          console.log("Line Note: Files created, refreshing view")
          notesViewProvider?.refresh()
        }),
        vscode.workspace.onDidDeleteFiles(() => {
          console.log("Line Note: Files deleted, refreshing view")
          notesViewProvider?.refresh()
        })
      )

      // Initial refresh
      console.log("Line Note: Performing initial refresh")
      notesViewProvider.refresh()
    } catch (error: any) {
      console.error("Line Note: Error initializing view provider:", error)
      viewInitialized = false
      vscode.window.showErrorMessage(
        "Line Note: Failed to initialize notes view. Please check the Developer Tools console for details."
      )
    }
  }

  // Try to initialize view immediately, but also set up deferred initialization
  initializeViewProvider()

  // Also try after a short delay, as workspace information might become available
  setTimeout(() => {
    if (!viewInitialized) {
      console.log("Line Note: Attempting delayed initialization")
      initializeViewProvider()
    }
  }, 1000)

  // Listen for workspace changes
  context.subscriptions.push(
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      console.log("Line Note: Workspace folders changed")
      if (!viewInitialized) {
        console.log(
          "Line Note: Attempting initialization after workspace change"
        )
        initializeViewProvider()
      }
    })
  )

  const decorateDebounce = debounce(() => {
    if (disposed) {
      return
    }
    decorator.decorate()
  }, 500)
  decorateDebounce()

  // watch note files
  let unwatch: (() => void) | undefined
  const watch = async () => {
    if (unwatch) {
      unwatch()
      unwatch = void 0
    }
    if (disposed) {
      return
    }
    const editor = vscode.window.activeTextEditor
    if (editor) {
      const fsPath = editor.document.uri.fsPath
      if (!(await isNotePath(fsPath))) {
        unwatch = await watchCorrespondingNotes(fsPath, decorateDebounce)
      }
    }
  }
  watch()

  // watch notes that are not corresponding files
  const automaticallyDelete = async () => {
    if (disposed) {
      return
    }
    const enable = vscode.workspace
      .getConfiguration()
      .get("linenote.automaticallyDelete")
    if (enable) {
      const interval = vscode.workspace
        .getConfiguration()
        .get("linenote.automaticallyDeleteInterval")
      if (typeof interval === "number" && interval >= 0) {
        const start = +new Date()
        await removeNotCorrespondingNotes()
        const duration = +new Date() - start
        setTimeout(automaticallyDelete, Math.max(0, interval - duration))
      }
    }
  }
  automaticallyDelete()

  // get [from, to] from editor.selection
  const getSelectionLineRange = (
    editor: vscode.TextEditor
  ): [number, number] => {
    return [
      // add 1 because editor's line number starts with 1, not 0
      editor.selection.start.line + 1, // from
      editor.selection.end.line + 1, // to
    ]
  }

  context.subscriptions.push(
    new vscode.Disposable(() => (disposed = true)),

    vscode.window.onDidChangeActiveTextEditor((editor) => {
      if (editor) {
        watch()
        decorateDebounce()
      }
    }),

    vscode.workspace.onDidChangeTextDocument((event) => {
      if (
        vscode.window.activeTextEditor &&
        event.document === vscode.window.activeTextEditor.document
      ) {
        decorateDebounce()
      }
    }),

    vscode.workspace.onDidCloseTextDocument(async (event) => {
      // remove note if it is empty
      const fsPath = event.uri.fsPath
      if (await isNotePath(fsPath)) {
        const notePath = fsPath
        const note = await Note.fromNotePath(notePath)
        const body = await note.read()
        if (!body.trim().length) {
          await note.remove()
        }
      }
    }),

    vscode.workspace.onDidChangeConfiguration(async (event) => {
      if (
        event.affectsConfiguration("linenote.lineColor") ||
        event.affectsConfiguration("linenote.rulerColor")
      ) {
        decorator.reload()
        decorator.decorate()
      }
      // we do not need to check linenote.automaticallyDelete
      // because it is checked by 'automaticallyDelete()' every time.
    })
  )
}
