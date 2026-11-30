import type { Project, Requirement, Version } from './workspace'

export function download(
  project: Project,
  requirement: Omit<Requirement, 'attachment'> & { attachment?: string },
  version: Version,
  sections: readonly (readonly [string, string])[]
): void
