import { afterEach, describe, expect, it } from 'vitest'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { UserMessage } from '@deepseek-ai/dsh-llm'
import type { RawConfigValues } from '../src/host/config-validation'
import { GitResolver, type GitProgram } from '../src/host/git-program'
import { SessionCommitsRuntime } from '../src/host/runtime'
import {
  TestGitExecutor,
  commitAll,
  gitLine,
  gitOnPath,
  initRepo,
  makeTempDir,
  writeRepoFile,
} from './helpers/git-support'

const executor = new TestGitExecutor()
const directories: string[] = []

afterEach(async () => {
  await Promise.all(directories.map(directory => rm(directory, { recursive: true, force: true })))
  directories.length = 0
})

async function tempDir(): Promise<string> {
  const directory = await makeTempDir('dsh-session-commits-runtime-')
  directories.push(directory)
  return directory
}

function deferred<T = void>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

const rawConfig: RawConfigValues = {
  authorName: 'Snapshot Author',
  authorEmail: 'snapshot@example.com',
  commitMessage: 'backup {sessionId} turn {turn}',
  gitPath: '',
}

interface FakeAgent {
  readonly agent: Agent
  readonly injected: UserMessage[]
}

function fakeAgent(options: {
  readonly id: string
  readonly origin?: 'subagent'
  readonly parentSession?: string
  readonly cwd?: string
}): FakeAgent {
  const injected: UserMessage[] = []
  const agent = {
    id: options.id,
    session: {
      id: options.id,
      header: {
        id: options.id,
        cwd: options.cwd ?? process.cwd(),
        ...(options.origin === undefined ? {} : { origin: options.origin }),
        ...(options.parentSession === undefined ? {} : { parentSession: options.parentSession }),
      },
    },
    inject(message: UserMessage): void {
      injected.push(message)
    },
  } as unknown as Agent
  return { agent, injected }
}

function messageText(message: UserMessage): string {
  return message.content
    .map(block => block.type === 'text' ? block.text : '')
    .join('')
}

interface RuntimeOptions {
  readonly lookupAgent?: (id: SessionId) => Agent | undefined
  readonly maxVolumeBytes?: number
  readonly resolver?: GitResolver
}

function createRuntime(options: RuntimeOptions = {}) {
  const logs: string[] = []
  const runtime = new SessionCommitsRuntime({
    executor,
    resolver: options.resolver ?? new GitResolver(executor, () => '', process.cwd()),
    readConfig: () => rawConfig,
    lookupAgent: options.lookupAgent ?? (() => undefined),
    log: { debug: message => { logs.push(message) } },
    ...(options.maxVolumeBytes === undefined ? {} : { maxVolumeBytes: options.maxVolumeBytes }),
  })
  return { runtime, logs }
}

async function makeRepo(parent: string, name: string): Promise<string> {
  const repo = join(parent, name)
  await initRepo(executor, repo)
  await writeRepoFile(repo, 'base.txt', 'base')
  await commitAll(executor, repo, 'base')
  return repo
}

class DelayingResolver extends GitResolver {
  private readonly gate = deferred<void>()

  constructor() {
    super(executor, () => '', process.cwd())
  }

  release(): void {
    this.gate.resolve()
  }

  override async resolve(signal?: AbortSignal): Promise<GitProgram | undefined> {
    await this.gate.promise
    return await super.resolve(signal)
  }
}

describe('SessionCommitsRuntime', () => {
  it('aggregates failures per turn and sends independent child-to-parent notices', async () => {
    const workspace = await tempDir()
    await makeRepo(workspace, 'repo-a')
    await makeRepo(workspace, 'repo-b')

    const parent = fakeAgent({ id: 'parent-1' })
    const { runtime } = createRuntime({
      lookupAgent: id => String(id) === 'parent-1' ? parent.agent : undefined,
    })

    const child1 = fakeAgent({ id: 'child..one', origin: 'subagent', parentSession: 'parent-1' })
    await runtime.beginTurn('child..one', 1, workspace)
    await runtime.endTurn(child1.agent, 1)

    expect(child1.injected).toHaveLength(1)
    expect(parent.injected).toHaveLength(1)
    const firstChildMessage = child1.injected[0]
    expect(firstChildMessage?.role).toBe('user')
    expect(firstChildMessage?.source.kind).toBe('session-commits')
    const childText = messageText(firstChildMessage as UserMessage)
    expect(childText).toContain('repo-a')
    expect(childText).toContain('repo-b')
    expect(childText).toContain('每次失败都会提示')
    expect(childText).toContain('关闭 dsh-session-commits 插件')
    const firstParentText = messageText(parent.injected[0] as UserMessage)
    expect(firstParentText).toContain('child..one')
    expect(firstParentText).toContain('repo-a')
    expect(firstParentText).toContain('repo-b')

    const child2 = fakeAgent({ id: 'child..two', origin: 'subagent', parentSession: 'parent-1' })
    await runtime.beginTurn('child..two', 1, workspace)
    await runtime.endTurn(child2.agent, 1)
    expect(child2.injected).toHaveLength(1)
    expect(parent.injected).toHaveLength(2)
    expect(messageText(parent.injected[0] as UserMessage)).not.toBe(messageText(parent.injected[1] as UserMessage))
    expect(messageText(parent.injected[1] as UserMessage)).toContain('child..two')

    const root = fakeAgent({ id: 'root..bad' })
    await runtime.beginTurn('root..bad', 1, workspace)
    await runtime.endTurn(root.agent, 1)
    expect(root.injected).toHaveLength(1)
    expect(parent.injected).toHaveLength(2)
  })

  it('sends one combined volume notice only to the owning session', async () => {
    const workspace = await tempDir()
    const repoA = await makeRepo(workspace, 'repo-a')
    const repoB = await makeRepo(workspace, 'repo-b')
    await writeRepoFile(repoA, 'added-a.txt', 'x'.repeat(256))
    await writeRepoFile(repoB, 'added-b.txt', 'y'.repeat(256))

    const parent = fakeAgent({ id: 'parent-1' })
    const child = fakeAgent({ id: 'sess-volume', origin: 'subagent', parentSession: 'parent-1' })
    const { runtime } = createRuntime({
      lookupAgent: id => String(id) === 'parent-1' ? parent.agent : undefined,
      maxVolumeBytes: 16,
    })

    await runtime.beginTurn('sess-volume', 1, workspace)
    await runtime.endTurn(child.agent, 1)

    expect(child.injected).toHaveLength(1)
    expect(parent.injected).toHaveLength(0)
    const text = messageText(child.injected[0] as UserMessage)
    expect(text).toContain('repo-a')
    expect(text).toContain('repo-b')
    expect(text).toContain('增量')
    expect(text).toContain('不阻止备份')
    expect(text).not.toContain('本轮备份失败')
    for (const repo of [repoA, repoB]) {
      expect(await gitLine(executor, repo, ['rev-parse', '--verify', 'refs/heads/sess-volume']))
        .toMatch(/^[0-9a-f]+$/)
    }
  })

  it('does not inject anything for a successful ordinary turn', async () => {
    const workspace = await tempDir()
    const repo = await makeRepo(workspace, 'repo')
    await writeRepoFile(repo, 'small.txt', 'small')

    const parent = fakeAgent({ id: 'parent-1' })
    const child = fakeAgent({ id: 'sess-success', origin: 'subagent', parentSession: 'parent-1' })
    const { runtime } = createRuntime({
      lookupAgent: id => String(id) === 'parent-1' ? parent.agent : undefined,
    })

    await runtime.beginTurn('sess-success', 1, repo)
    await runtime.endTurn(child.agent, 1)

    expect(child.injected).toHaveLength(0)
    expect(parent.injected).toHaveLength(0)
    expect(await gitLine(executor, repo, ['rev-parse', '--verify', 'refs/heads/sess-success']))
      .toMatch(/^[0-9a-f]+$/)
  })

  it('skips the parent safely when no live parent agent exists', async () => {
    const workspace = await tempDir()
    await makeRepo(workspace, 'repo')
    const child = fakeAgent({ id: 'child..orphan', origin: 'subagent', parentSession: 'missing-parent' })
    const { runtime } = createRuntime({ lookupAgent: () => undefined })

    await runtime.beginTurn('child..orphan', 1, workspace)
    await expect(runtime.endTurn(child.agent, 1)).resolves.toBeUndefined()
    expect(child.injected).toHaveLength(1)
  })

  it('does nothing when the turn-start scan has not completed', async () => {
    const workspace = await tempDir()
    const repo = await makeRepo(workspace, 'repo')
    const resolver = new DelayingResolver()
    const { runtime } = createRuntime({ resolver, lookupAgent: () => undefined })
    const child = fakeAgent({ id: 'sess-pending', origin: 'subagent', parentSession: 'parent-1' })

    const scan = runtime.beginTurn('sess-pending', 1, repo)
    await runtime.endTurn(child.agent, 1)
    expect(child.injected).toHaveLength(0)
    const refs = (await gitLine(executor, repo, ['for-each-ref', '--format=%(refname)', 'refs/heads']))
    expect(refs).not.toContain('sess-pending')

    resolver.release()
    await scan
    expect(child.injected).toHaveLength(0)
  })
})
