/**
 * Repository discovery for one captured working directory.
 *
 * Discovery first asks Git for the containing repository, then walks the
 * captured directory tree for every `.git` directory or file. The downward walk
 * keeps descending after finding a repository and does not skip hidden
 * directories, `node_modules`, submodules, or nested repositories. Symlinks are
 * not followed; `.git` metadata directories are not scanned.
 * @module dsh-session-commits/host/discovery
 */

import { promises as fs } from 'node:fs'
import * as path from 'node:path'
import type { GitExecutor } from './git-executor'
import { gitEnv } from './git-executor'
import type { GitProgram } from './git-program'

/** One repository and the workspace range that belongs to it. */
export interface RepositoryTarget {
  /** Repository worktree root. */
  readonly root: string
  /** Pathspec relative to the repository root; `.` for the whole repository. */
  readonly scope: string
  /** Whether the workspace covers the whole repository. */
  readonly full: boolean
}

/** Inputs for repository discovery. */
export interface DiscoverRepositoriesOptions {
  readonly executor: GitExecutor
  readonly program: GitProgram
  readonly cwd: string
  readonly signal?: AbortSignal
}

/** Stable queue key for one repository root. */
export function repositoryQueueKey(root: string): string {
  const resolved = path.resolve(root)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

/** Remove only Git's line terminator, preserving path spaces. */
function trimLine(text: string): string {
  return text.replace(/[\r\n]+$/, '')
}

/** Canonical directory path, or undefined when cwd is not an existing directory. */
async function canonicalDirectory(directory: string): Promise<string | undefined> {
  try {
    const real = await fs.realpath(directory)
    const stat = await fs.stat(real)
    return stat.isDirectory() ? real : undefined
  } catch {
    return undefined
  }
}

/** Whether one directory contains a `.git` directory or file. */
async function hasGitEntry(directory: string): Promise<boolean> {
  try {
    const stat = await fs.lstat(path.join(directory, '.git'))
    return stat.isDirectory() || stat.isFile()
  } catch {
    return false
  }
}

/**
 * Walk the captured tree, descending through every real directory except the
 * `.git` metadata directory itself.
 * @param root - canonical captured working directory.
 * @returns repository roots found at or below root.
 */
async function scanForGitEntries(root: string): Promise<string[]> {
  const found: string[] = []
  const stack = [root]
  while (stack.length > 0) {
    const directory = stack.pop()
    if (directory === undefined) continue
    if (await hasGitEntry(directory)) found.push(directory)

    let entries
    try {
      entries = await fs.readdir(directory, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name === '.git') continue
      stack.push(path.join(directory, entry.name))
    }
  }
  return found
}

/**
 * Convert the captured directory into its scope relative to a repository root.
 * @param root - canonical repository root.
 * @param cwd - canonical captured working directory.
 * @returns the repository target, or undefined when cwd is outside root.
 */
function targetForContainingRepo(root: string, cwd: string): RepositoryTarget | undefined {
  const relative = path.relative(root, cwd)
  if (relative.length === 0) return { root, scope: '.', full: true }
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return undefined
  return { root, scope: relative.split(path.sep).join('/'), full: false }
}

/**
 * Discover every repository involved in this workspace range.
 * @param options - command runner, verified Git, captured cwd, and signal.
 * @returns unique repository targets with stable ordering.
 */
export async function discoverRepositories(options: DiscoverRepositoriesOptions): Promise<RepositoryTarget[]> {
  const { executor, program, signal } = options
  const cwd = await canonicalDirectory(options.cwd)
  if (cwd === undefined) return []

  const targets = new Map<string, RepositoryTarget>()
  const add = (target: RepositoryTarget): void => {
    const key = repositoryQueueKey(target.root)
    const previous = targets.get(key)
    if (previous === undefined || (target.full && !previous.full)) targets.set(key, target)
  }

  let containingRoot: string | undefined
  try {
    const top = await executor.run(program.executable, ['rev-parse', '--show-toplevel'], {
      cwd,
      env: gitEnv(),
      signal,
    })
    if (top.code === 0) {
      const output = trimLine(top.stdout)
      if (output.length > 0) containingRoot = await canonicalDirectory(path.resolve(output))
    }
  } catch {
    containingRoot = undefined
  }

  if (containingRoot !== undefined) {
    const target = targetForContainingRepo(containingRoot, cwd)
    if (target !== undefined) add(target)
  }

  for (const root of await scanForGitEntries(cwd)) {
    add({ root, scope: '.', full: true })
  }

  return [...targets.values()].sort((left, right) => {
    if (left.root < right.root) return -1
    if (left.root > right.root) return 1
    return 0
  })
}
