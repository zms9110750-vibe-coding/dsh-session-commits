import { describe, expect, it } from 'vitest'
import { GitResolver, probeGitProgram } from '../src/host/git-program'
import { TestGitExecutor, gitOnPath } from './helpers/git-support'

describe('GitResolver', () => {
  it('prefers usable PATH git over a configured path', async () => {
    const executor = new TestGitExecutor()
    const resolver = new GitResolver(executor, () => 'definitely-not-a-git-program', process.cwd())
    await expect(resolver.resolve()).resolves.toEqual({
      executable: gitOnPath(),
      source: 'path',
    })
  })

  it('falls back to the configured git path when PATH has none', async () => {
    const executor = new TestGitExecutor({ pathGit: null })
    const configured = gitOnPath()
    const resolver = new GitResolver(executor, () => configured, process.cwd())
    await expect(resolver.resolve()).resolves.toEqual({
      executable: configured,
      source: 'configured',
    })
  })

  it('requires the candidate to run as Git, not merely exist', async () => {
    const executor = new TestGitExecutor()
    await expect(probeGitProgram(executor, process.execPath, { cwd: process.cwd() })).resolves.toBe(false)
    await expect(probeGitProgram(executor, gitOnPath(), { cwd: process.cwd() })).resolves.toBe(true)

    const resolver = new GitResolver(executor, () => process.execPath, process.cwd())
    await expect(resolver.resolve()).resolves.toMatchObject({ executable: gitOnPath(), source: 'path' })
  })

  it('falls back to the configured path when the PATH candidate is not Git', async () => {
    const executor = new TestGitExecutor({ pathGit: process.execPath })
    const resolver = new GitResolver(executor, () => gitOnPath(), process.cwd())
    await expect(resolver.resolve()).resolves.toEqual({
      executable: gitOnPath(),
      source: 'configured',
    })
  })

  it('returns undefined when neither source is usable', async () => {
    const executor = new TestGitExecutor({ pathGit: null })
    const resolver = new GitResolver(executor, () => '', process.cwd())
    await expect(resolver.resolve()).resolves.toBeUndefined()
  })
})
