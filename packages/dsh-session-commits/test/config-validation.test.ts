import { describe, expect, it } from 'vitest'
import { PLACEHOLDERS } from '../src/shared/config'
import {
  expandCommitMessage,
  resolveRuntimeConfig,
  validateConfigValue,
  type RawConfigValues,
} from '../src/host/config-validation'
import type { GitCommandOptions, GitCommandResult, GitExecutor } from '../src/host/git-executor'
import { TestGitExecutor, gitOnPath } from './helpers/git-support'

const gitProgram = { executable: gitOnPath(), source: 'path' as const }

class RejectingEmailExecutor implements GitExecutor {
  private readonly delegate = new TestGitExecutor()

  async resolvePathGit(): Promise<string | undefined> {
    return await this.delegate.resolvePathGit()
  }

  async run(program: string, args: readonly string[], options: GitCommandOptions): Promise<GitCommandResult> {
    if (args[0] === 'var' && options.env?.['GIT_AUTHOR_EMAIL'] === 'rejected@example.com') {
      return {
        code: 128,
        stdout: '',
        stderr: 'fatal: rejected identity',
        stdoutTruncated: false,
        stderrTruncated: false,
      }
    }
    return await this.delegate.run(program, args, options)
  }
}

const rawEmpty: RawConfigValues = {
  authorName: '',
  authorEmail: '',
  commitMessage: '',
  gitPath: '',
}

describe('commit-message template', () => {
  it('replaces only known variables and preserves unknown text', () => {
    expect(expandCommitMessage(
      'backup {sessionId} turn {turn} branch {branch} {repo} {unknown}',
      { sessionId: 'session-1', turn: 7, branch: 'main' },
    )).toBe('backup session-1 turn 7 branch main {repo} {unknown}')
  })

  it('does not re-expand variable values', () => {
    expect(expandCommitMessage('{sessionId}', {
      sessionId: '{turn}',
      turn: 1,
      branch: 'main',
    })).toBe('{turn}')
  })
})

describe('validateConfigValue', () => {
  const real = new TestGitExecutor()
  const resolveRealGit = async () => gitProgram

  it('accepts empty values and the default message template', async () => {
    await expect(validateConfigValue({
      field: 'authorName', value: '', executor: real, resolveGit: resolveRealGit,
    })).resolves.toEqual({})
    await expect(validateConfigValue({
      field: 'authorEmail', value: '', executor: real, resolveGit: resolveRealGit,
    })).resolves.toEqual({})
    await expect(validateConfigValue({
      field: 'commitMessage', value: '', executor: real, resolveGit: resolveRealGit,
    })).resolves.toEqual({})
    await expect(validateConfigValue({
      field: 'commitMessage', value: 'message {sessionId}', executor: real, resolveGit: resolveRealGit,
    })).resolves.toEqual({})
    await expect(validateConfigValue({
      field: 'gitPath', value: '', executor: real, resolveGit: resolveRealGit,
    })).resolves.toEqual({})
  })

  it('uses Git to reject an author name made only of disallowed characters', async () => {
    const result = await validateConfigValue({
      field: 'authorName', value: '   ', executor: real, resolveGit: resolveRealGit,
    })
    expect(result.error).toMatch(/作者名/)
  })

  it('accepts a normal author name and email', async () => {
    await expect(validateConfigValue({
      field: 'authorName', value: 'Snapshot Author', executor: real, resolveGit: resolveRealGit,
    })).resolves.toEqual({})
    await expect(validateConfigValue({
      field: 'authorEmail', value: 'snapshot@example.com', executor: real, resolveGit: resolveRealGit,
    })).resolves.toEqual({})
  })

  it('reports a Git-rejected email without applying a local email regex', async () => {
    const rejecting = new RejectingEmailExecutor()
    const result = await validateConfigValue({
      field: 'authorEmail',
      value: 'rejected@example.com',
      executor: rejecting,
      resolveGit: resolveRealGit,
    })
    expect(result.error).toMatch(/作者邮箱/)
  })

  it('does not invent identity rules when no Git is available', async () => {
    const noGit = async () => undefined
    await expect(validateConfigValue({
      field: 'authorName', value: '   ', executor: real, resolveGit: noGit,
    })).resolves.toEqual({})
    await expect(validateConfigValue({
      field: 'authorEmail', value: 'rejected@example.com', executor: real, resolveGit: noGit,
    })).resolves.toEqual({})
  })

  it('validates the Git path by actually running it', async () => {
    await expect(validateConfigValue({
      field: 'gitPath', value: gitOnPath(), executor: real, resolveGit: resolveRealGit,
    })).resolves.toEqual({})
    await expect(validateConfigValue({
      field: 'gitPath', value: process.execPath, executor: real, resolveGit: resolveRealGit,
    })).resolves.toMatchObject({ error: expect.stringMatching(/Git 程序/) })
    await expect(validateConfigValue({
      field: 'gitPath', value: 'definitely-not-a-git-program', executor: real, resolveGit: resolveRealGit,
    })).resolves.toMatchObject({ error: expect.stringMatching(/Git 程序/) })
  })
})

describe('resolveRuntimeConfig', () => {
  it('uses placeholders for all empty values', async () => {
    await expect(resolveRuntimeConfig(new TestGitExecutor(), gitProgram, rawEmpty)).resolves.toEqual({
      authorName: PLACEHOLDERS.authorName,
      authorEmail: PLACEHOLDERS.authorEmail,
      commitMessage: PLACEHOLDERS.commitMessage,
    })
  })

  it('falls back to the placeholder for a stored invalid author name', async () => {
    await expect(resolveRuntimeConfig(new TestGitExecutor(), gitProgram, {
      ...rawEmpty,
      authorName: '   ',
      authorEmail: 'kept@example.com',
      commitMessage: 'custom {turn}',
    })).resolves.toEqual({
      authorName: PLACEHOLDERS.authorName,
      authorEmail: 'kept@example.com',
      commitMessage: 'custom {turn}',
    })
  })

  it('falls back to the placeholder for a Git-rejected email', async () => {
    await expect(resolveRuntimeConfig(new RejectingEmailExecutor(), gitProgram, {
      ...rawEmpty,
      authorName: 'Valid Name',
      authorEmail: 'rejected@example.com',
    })).resolves.toEqual({
      authorName: 'Valid Name',
      authorEmail: PLACEHOLDERS.authorEmail,
      commitMessage: PLACEHOLDERS.commitMessage,
    })
  })
})
