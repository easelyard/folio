export const extensions = ['docx', 'xlsx', 'pptx', 'doc', 'xls', 'ppt']
export function supports(filename) {
  const dot = filename.lastIndexOf('.')
  return dot >= 0 && extensions.includes(filename.slice(dot + 1).toLowerCase())
}
