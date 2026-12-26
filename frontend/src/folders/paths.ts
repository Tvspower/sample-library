/** The folder that a file is in. */
export function folderOf(filepath: string): string {
  const end = Math.max(filepath.lastIndexOf("\\"), filepath.lastIndexOf("/"));
  const folder = filepath.slice(0, end);
  // A drive keeps its separator.
  return folder.endsWith(":") ? filepath.slice(0, end + 1) : folder;
}

export function nameOf(folder: string): string {
  // A whole drive, such as "D:\\", has no name after its last separator.
  return folder.split(/[\\/]/).findLast(Boolean) ?? folder;
}
