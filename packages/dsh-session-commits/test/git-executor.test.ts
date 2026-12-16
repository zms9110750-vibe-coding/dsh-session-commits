import { describe, expect, it } from 'vitest'
import type {
  SubprocessHandle,
  SubprocessOutputRead,
  SubprocessRuntime,
  SubprocessSpawnSpec,
} from '@deepseek-ai/dsh-subprocess'
import { createSubprocessGitExecutor } from '../src/host/git-executor'

function output(text: string): SubprocessOutputRead {
  return { text, nextOffset: text.length, lossy: false }
}

describe('createSubprocessGitExecutor', () => {
  it('invokes ctx.subprocess with argv arrays and explicit cwd, env, stdin, and signal', async () => {
    let captured: SubprocessSpawnSpec | undefined
    const controller = new AbortController()
    const service = {
      async resolveExecutable(): Promise<string> {
        return '/fake/git'
      },
      spawn(spec: SubprocessSpawnSpec): SubprocessHandle {
        captured = spec
        return {
          stdin: undefined,
          stdout: undefined,
          stderr: undefined,
          control: undefined,
          collected: {
            stdout: { readFrom: () => output('result-out\n') },
            stderr: { readFrom: () => output('result-err\n') },
          },
          done: Promise.resolve({ exitCode: 0, signal: null }),
          terminate: () => {},
          waitForExit: async () => true,
        } as unknown as SubprocessHandle
      },
    } as unknown as SubprocessRuntime

    const executor = createSubprocessGitExecutor(service)
    const result = await executor.run('/fake/git', ['var', 'GIT_AUTHOR_IDENT'], {
      cwd: 'C:/workspace/repo',
      env: {
        GIT_DIR: undefined,
        GIT_INDEX_FILE: 'C:/temp/index',
        GIT_AUTHOR_NAME: 'Candidate Name',
      },
      input: 'object-id\n',
      signal: controller.signal,
    })

    expect(captured?.argv).toEqual(['/fake/git', 'var', 'GIT_AUTHOR_IDENT'])
    expect(captured?.cwd).toBe('C:/workspace/repo')
    expect(captured?.signal).toBe(controller.signal)
    expect(captured?.stdio.stdin).toEqual({ data: 'object-id\n' })
    expect(captured?.env).toMatchObject({
      GIT_INDEX_FILE: 'C:/temp/index',
      GIT_AUTHOR_NAME: 'Candidate Name',
    })
    expect(Object.prototype.hasOwnProperty.call(captured?.env, 'GIT_DIR')).toBe(true)
    expect(captured?.env?.GIT_DIR).toBeUndefined()
    expect(result).toEqual({
      code: 0,
      stdout: 'result-out\n',
      stderr: 'result-err\n',
      stdoutTruncated: false,
      stderrTruncated: false,
    })
  })

  it('returns a negative code instead of throwing when the provider fails to start', async () => {
    const service = {
      async resolveExecutable(): Promise<string> {
        return '/fake/git'
      },
      spawn(): SubprocessHandle {
        throw new Error('provider unavailable')
      },
    } as unknown as SubprocessRuntime

    const executor = createSubprocessGitExecutor(service)
    const result = await executor.run('/fake/git', ['--version'], { cwd: process.cwd() })
    expect(result.code).toBeLessThan(0)
    expect(result.stderr).toContain('provider unavailable')
  })
})
