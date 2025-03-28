import * as path from "path"
import * as vscode from "vscode"

// convert from $PROJECT_ROOT to $PROJECT_ROOT/.vscode/linenote
export const fromProjectRootToNoteRoot = (projectRoot: string): string => {
  return path.join(projectRoot, ".vscode", "linenote")
}

// get [projectRoot, noteRoot(=projectRot/.vscode/linenote)] from file path.
export const getRootFolders = async (
  fsPath: string
): Promise<[string, string] | null> => {
  // Add extra safety
  if (!fsPath) {
    console.log("Line Note: Empty file path provided")
    return null
  }

  try {
    // Verify that workspace is initialized
    if (!vscode.workspace || !vscode.workspace.workspaceFolders) {
      console.log("Line Note: No workspace or workspace folders available")
      return null
    }

    // Use safe URI creation
    let uri
    try {
      uri = vscode.Uri.file(fsPath)
    } catch (uriError) {
      console.error(
        "Line Note: Error creating URI from path:",
        fsPath,
        uriError
      )
      return null
    }

    // Safely get workspace folder
    let workspaceFolder
    try {
      workspaceFolder = vscode.workspace.getWorkspaceFolder(uri)
    } catch (wsError) {
      console.error("Line Note: Error getting workspace folder:", wsError)
      return null
    }

    // Check if workspace folder was found
    if (!workspaceFolder) {
      console.log("Line Note: No workspace folder found for path:", fsPath)
      return null
    }

    // Safely access URI fsPath
    let projectRoot
    try {
      projectRoot = workspaceFolder.uri.fsPath
    } catch (fsPathError) {
      console.error(
        "Line Note: Error accessing workspace URI fsPath:",
        fsPathError
      )
      return null
    }

    // Create note root path safely
    let noteRoot
    try {
      noteRoot = fromProjectRootToNoteRoot(projectRoot)
    } catch (noteRootError) {
      console.error("Line Note: Error creating note root path:", noteRootError)
      return null
    }

    console.log(
      "Line Note: Found workspace folders - project:",
      projectRoot,
      "notes:",
      noteRoot
    )
    return [projectRoot, noteRoot]
  } catch (error) {
    // Super safety catch-all
    console.error("Line Note: Unexpected error getting root folders:", error)
    return null
  }
}

// convert from Promise<T>[] to Promise<T[]> by filtering resolved promises
export const filterResolved = async <T>(
  promises: Promise<T>[]
): Promise<T[]> => {
  const results: T[] = []

  await Promise.all(
    promises.map(async (p) => {
      try {
        const result = await p
        results.push(result)
      } catch (e) {
        // Ignore rejected promises
      }
    })
  )

  return results
}

// convert from "array of tuple" to "tuple of array"
export const splitArr = <S, T>(arr: Array<[S, T]>): [S[], T[]] => {
  const sList: S[] = []
  const tList: T[] = []
  arr.forEach(([s, t]) => {
    sList.push(s)
    tList.push(t)
  })
  return [sList, tList]
}
