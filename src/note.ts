import * as fs from "fs-extra"
import * as path from "path"
import * as vscode from "vscode"
import { getRootFolders } from "./util"

export interface Props {
  fsPath: string
  from: number
  to: number
  notePath: string
}

export class Note implements Props {
  fsPath: string
  from: number
  to: number
  notePath: string

  // extract line number from notePath
  // e.g. #L123.md , #L23-L25.md
  // [match, from(, to)]
  static postfixMatcher = /#L(\d+)(?:-L(\d+))?\.md$/

  // extract file path and line number from note body
  // e.g. ../foo.js#L123 , #L23-25
  // "[" or "]" or [match, file, from]
  static lineLinkMatcher = /\[|\]|(?:([^\s#]*)#L?(\d+)(?:-L?(\d+))?)/g

  constructor(props: Props) {
    // e.g. $PROJECT_ROOT/path/to/file.js
    this.fsPath = props.fsPath

    this.from = props.from
    this.to = props.to

    // e.g. $PROJECT_ROOT/.vscode/linenote/path/to/file.js#L5-L10.md
    this.notePath = props.notePath
  }

  static async fromFsPath(
    fsPath: string,
    from: number = 1,
    to: number = 1
  ): Promise<Note> {
    const result = await getRootFolders(fsPath)
    if (!result) {
      throw new Error(`Workspace not found for ${fsPath}`)
    }
    const [projectRoot, noteRoot] = result

    // The old format used the relative path from project root
    const relativeToProject = path.relative(projectRoot, fsPath)

    // Create a note file name with the line numbers
    // Old format: project/.vscode/linenote/file.js#L1.md or project/.vscode/linenote/file.js#L1-L5.md
    const postfix = from === to ? `#L${from}.md` : `#L${from}-L${to}.md`
    const notePath = path.join(noteRoot, relativeToProject + postfix)

    return new Note({
      fsPath,
      from,
      to,
      notePath,
    })
  }

  static async fromNotePath(notePath: string): Promise<Note> {
    const result = await getRootFolders(notePath)
    if (!result) {
      throw new Error(`Workspace not found for ${notePath}`)
    }
    const [projectRoot, noteRoot] = result

    // Try to parse the filename in either format
    const filename = path.basename(notePath)

    // First try the old format: file.js#L1.md or file.js#L1-L5.md
    const oldFormatMatch = filename.match(Note.postfixMatcher)
    if (oldFormatMatch) {
      // It's in the old format
      const [fullMatch, fromStr, toStr] = oldFormatMatch
      const from = parseInt(fromStr, 10)
      const to = toStr ? parseInt(toStr, 10) : from

      // Get the file path by removing the #Lxx.md part
      const filePart = notePath.slice(0, notePath.length - fullMatch.length)
      // Get the relative path from the note root
      const relativePath = path.relative(noteRoot, filePart)
      // Construct the actual source file path
      const fsPath = path.join(projectRoot, relativePath)

      return new Note({
        fsPath,
        from,
        to,
        notePath,
      })
    }

    // Try the new format: 1.md or 1-5.md
    const newFormatMatch = filename.match(/^(\d+)(?:-(\d+))?\.md$/)
    if (newFormatMatch) {
      const [, fromStr, toStr] = newFormatMatch
      const from = parseInt(fromStr, 10)
      const to = toStr ? parseInt(toStr, 10) : from

      // Get fsPath from notePath by using the directory
      const fileDir = path.dirname(notePath)
      // The fsPath is the file that the note points to
      const fsPath = fileDir

      return new Note({
        fsPath,
        from,
        to,
        notePath,
      })
    }

    // If neither format matched
    throw new Error(`Invalid note file name: ${filename}`)
  }

  async fsExists(): Promise<boolean> {
    try {
      await fs.stat(this.fsPath)
      return true
    } catch (e) {
      return false
    }
  }

  async noteExists(): Promise<boolean> {
    try {
      await fs.stat(this.notePath)
      return true
    } catch (e) {
      return false
    }
  }

  isOverlapped(from: number, to: number): boolean {
    return this.from <= to && from <= this.to
  }

  async open(): Promise<void> {
    await vscode.commands.executeCommand(
      "vscode.open",
      vscode.Uri.file(this.notePath),
      {
        viewColumn: vscode.ViewColumn.Beside,
        preview: false,
      }
    )
  }

  async write(body: string): Promise<void> {
    return await fs.outputFile(this.notePath, body)
  }

  async read(): Promise<string> {
    const buffer = await fs.readFile(this.notePath)
    return buffer.toString()
  }

  async readAsMarkdown(): Promise<string> {
    const result = await getRootFolders(this.fsPath)
    if (!result) {
      // If we can't get workspace info, just return the raw content
      return this.read()
    }
    const [projectRoot] = result

    // true if current position is on markdown link like: [issue #123](http://...)
    let isInLink = false

    // read body with replacing link
    const body = (await this.read()).replace(
      Note.lineLinkMatcher,
      (match: string, file?: string, from?: string, to?: string) => {
        // ignore link if current position is on markdown link
        if (match === "[") {
          isInLink = true
          return match
        } else if (match === "]") {
          isInLink = false
          return match
        } else if (isInLink) {
          return match
        }

        if (!from) {
          return match
        }
        if (!to) {
          to = from
        }

        let fsPath
        let preLinkText
        let linkText
        if (file) {
          if (
            file.startsWith("/") &&
            fs.existsSync(path.join(projectRoot, file))
          ) {
            fsPath = path.join(projectRoot, file)
            preLinkText = ""
            linkText = match
          } else if (
            fs.existsSync(path.resolve(path.dirname(this.fsPath), file))
          ) {
            fsPath = path.resolve(path.dirname(this.fsPath), file)
            preLinkText = ""
            linkText = match
          } else {
            // if text exists but the file does not,
            // "file" string regared as just a string.
            // i.g. "see->#L123" => "see->[#L123]($command)"
            fsPath = this.fsPath
            preLinkText = file
            linkText = match.slice(file.length)
          }
        } else {
          fsPath = this.fsPath
          preLinkText = ""
          linkText = match
        }

        return `${preLinkText}[${linkText}](${vscode.Uri.parse(
          `command:linenote.revealLine?${encodeURIComponent(
            JSON.stringify({
              fsPath,
              from: +from,
              to: +to,
            })
          )}`
        )})`
      }
    )

    // create footer
    const edit = `[Edit](${vscode.Uri.parse(
      `command:linenote.openNote?${encodeURIComponent(
        JSON.stringify(this.notePath)
      )}`
    )})`
    const remove = `[Remove](${vscode.Uri.parse(
      `command:linenote.removeNote?${encodeURIComponent(
        JSON.stringify(this.notePath)
      )}`
    )})`

    return `${body}\n\n*${path.basename(this.notePath)}* ${edit} ${remove}`
  }

  // remove empty dir recursively
  private async removeDir(dir: string): Promise<void> {
    const result = await getRootFolders(dir)
    if (!result) {
      return // Can't proceed if we can't get workspace info
    }

    const [, noteRoot] = result
    if (dir.startsWith(noteRoot)) {
      const files = await fs.readdir(dir)
      if (!files.length) {
        await fs.rmdir(dir)
        await this.removeDir(path.resolve(dir, ".."))
      }
    }
  }

  async remove(): Promise<void> {
    await fs.unlink(this.notePath)
    await this.removeDir(path.dirname(this.notePath))
  }
}
