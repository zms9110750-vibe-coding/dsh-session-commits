import { afterEach, describe, expect, it } from 'vitest'
import { mkdir, realpath, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { discoverRepositories } from '../src/host/discovery'
import {
  TestGitExecutor,
  commitAll,
  gitOk,
  gitOnPath,
  initRepo,
  makeTempDir,
  writeRepoFile,
} from './helpers/git-support'

const executor = new TestGitExecutor()
const program = { executable: gitOnPath(), source: 'path' as const }
const directories: string[] = []

afterEach(async () => {
  await Promise.all(directories.map(directory => rm(directory, { recursive: true, force: true })))
  directories.length = 0
})

async function tempDir(): Promise<string> {
  const directory = await makeTempDir('dsh-session-commits-discovery-')
  directories.push(directory)
  return directory
}

async function canonical(directory: string): Promise<string> {
  return await realpath(directory)
}

describe('discoverRepositories', () => {
  it('includes the containing repository and nested repositories under the captured root', async () => {
    const root = await tempDir()
    await initRepo(executor, root)
    await initRepo(executor, join(root, 'nested'))
    await initRepo(executor, join(root, 'node_modules', 'pkg'))
    await initRepo(executor, join(root, '.hidden', 'repo'))

    const result = await discoverRepositories({ executor, program, cwd: root })
    const roots = result.map(target => target.root)
    expect(roots).toHaveLength(4)
    expect(new Set(roots).size).toBe(4)
    expect(roots).toEqual(expect.arrayContaining([
      await canonical(root),
      await canonical(join(root, 'nested')),
      await canonical(join(root, 'node_modules', 'pkg')),
      await canonical(join(root, '.hidden', 'repo')),
    ]))
    for (const target of result) {
      expect(target.scope).toBe('.')
      expect(target.full).toBe(true)
    }
  })

  it('limits an ancestor repository to the captured subtree and still finds repositories below it', async () => {
    const root = await tempDir()
    const outer = join(root, 'outer')
    await initRepo(executor, outer)
    const cwd = join(outer, 'work')
    await mkdir(cwd, { recursive: true })
    const nested = join(cwd, 'nested')
    await initRepo(executor, nested)
    await initRepo(executor, join(outer, 'outside', 'skipped'))

    const result = await discoverRepositories({ executor, program, cwd })
    expect(result).toEqual([
      { root: await canonical(outer), scope: 'work', full: false },
      { root: await canonical(nested), scope: '.', full: true },
    ])
  })

  it('finds child repositories when cwd is outside any repository', async () => {
    const root = await tempDir()
    await initRepo(executor, join(root, 'alpha'))
    await initRepo(executor, join(root, 'beta', 'repo'))

    const result = await discoverRepositories({ executor, program, cwd: root })
    expect(result).toEqual([
      { root: await canonical(join(root, 'alpha')), scope: '.', full: true },
      { root: await canonical(join(root, 'beta', 'repo')), scope: '.', full: true },
    ])
  })

  it('does nothing when there is no repository at or below cwd', async () => {
    const root = await tempDir()
    await mkdir(join(root, 'plain'), { recursive: true })
    await expect(discoverRepositories({ executor, program, cwd: join(root, 'plain') })).resolves.toEqual([])
  })

  it('recognizes a .git file such as a linked worktree', async () => {
    const root = await tempDir()
    const main = join(root, 'main')
    await initRepo(executor, main)
    await writeRepoFile(main, 'file.txt', 'base')
    const head = await commitAll(executor, main, 'base')
    const workspace = join(root, 'workspace')
    await mkdir(workspace, { recursive: true })
    const linked = join(workspace, 'linked')
    await gitOk(executor, main, ['worktree', 'add', '--detach', linked, head])

    const result = await discoverRepositories({ executor, program, cwd: workspace })
    expect(result).toEqual([
      { root: await canonical(linked), scope: '.', full: true },
    ])
  })
})
