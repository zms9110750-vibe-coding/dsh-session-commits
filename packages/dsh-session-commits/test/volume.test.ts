import { afterEach, describe, expect, it } from 'vitest'
import { randomBytes } from 'node:crypto'
import { rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import {
  backupRepository,
  exceedsVolumeLimit,
  measureIncrementBytes,
  VOLUME_LIMIT_BYTES,
  type BackupOutcome,
} from '../src/host/backup'
import {
  TestGitExecutor,
  commitAll,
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
  const directory = await makeTempDir('dsh-session-commits-volume-')
  directories.push(directory)
  return directory
}

const config = {
  authorName: 'Snapshot Author',
  authorEmail: 'snapshot@example.com',
  commitMessage: 'backup {sessionId} turn {turn}',
}

function committed(outcome: BackupOutcome): Extract<BackupOutcome, { status: 'committed' }> {
  expect(outcome.status).toBe('committed')
  if (outcome.status !== 'committed') throw new Error('backup did not commit')
  return outcome
}

describe('backup increment measurement', () => {
  it('uses a strict greater-than comparison at 5 MiB', () => {
    expect(VOLUME_LIMIT_BYTES).toBe(5 * 1024 * 1024)
    expect(exceedsVolumeLimit(VOLUME_LIMIT_BYTES)).toBe(false)
    expect(exceedsVolumeLimit(VOLUME_LIMIT_BYTES + 1)).toBe(true)
  })

  it('counts only new content and detects a second file over 5 MiB', async () => {
    const repo = await tempDir()
    await initRepo(executor, repo)
    const existingBig = randomBytes(VOLUME_LIMIT_BYTES + 1)
    await writeRepoFile(repo, 'existing.bin', existingBig)
    await writeRepoFile(repo, 'small.txt', 'base')
    await commitAll(executor, repo, 'base with existing large file')

    await writeRepoFile(repo, 'tiny.txt', 'tiny')
    const first = committed(await backupRepository({
      executor,
      program,
      target: { root: repo, scope: '.', full: true },
      sessionId: 'sess-volume',
      turn: 1,
      config,
    }))
    const firstIncrement = await measureIncrementBytes({
      executor,
      program,
      repositoryRoot: repo,
      baseCommit: first.baseCommit,
      newCommit: first.commit,
    })
    // The already-committed 5 MiB file is not part of the first increment.
    expect(firstIncrement).toBeLessThanOrEqual(VOLUME_LIMIT_BYTES)

    await writeRepoFile(repo, 'new-big.bin', randomBytes(VOLUME_LIMIT_BYTES + 1))
    const second = committed(await backupRepository({
      executor,
      program,
      target: { root: repo, scope: '.', full: true },
      sessionId: 'sess-volume',
      turn: 2,
      config,
    }))
    const secondIncrement = await measureIncrementBytes({
      executor,
      program,
      repositoryRoot: repo,
      baseCommit: second.previousCommit ?? second.baseCommit,
      newCommit: second.commit,
    })
    expect(secondIncrement).toBeGreaterThan(VOLUME_LIMIT_BYTES)
    expect(exceedsVolumeLimit(secondIncrement)).toBe(true)
  }, 60_000)

  it('does not count a pure rename as new content', async () => {
    const repo = await tempDir()
    await initRepo(executor, repo)
    await writeRepoFile(repo, 'before.txt', 'unchanged content for a rename')
    await commitAll(executor, repo, 'base')

    const first = committed(await backupRepository({
      executor,
      program,
      target: { root: repo, scope: '.', full: true },
      sessionId: 'sess-rename',
      turn: 1,
      config,
    }))
    await rename(join(repo, 'before.txt'), join(repo, 'after.txt'))
    const second = committed(await backupRepository({
      executor,
      program,
      target: { root: repo, scope: '.', full: true },
      sessionId: 'sess-rename',
      turn: 2,
      config,
    }))
    const bytes = await measureIncrementBytes({
      executor,
      program,
      repositoryRoot: repo,
      baseCommit: first.commit,
      newCommit: second.commit,
    })
    expect(bytes).toBe(0)
  })
})
