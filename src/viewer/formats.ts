export const extensions = ['docx', 'xlsx', 'pptx', 'doc', 'xls', 'ppt'] as const

/** Extension hint for file pickers. The parser identifies file contents independently. */
export function supports(filename: string): boolean {
  const index = filename.lastIndexOf('.')
  const extension = filename.slice(index + 1).toLowerCase()
  return index >= 0 && extensions.some((value) => value === extension)
}
