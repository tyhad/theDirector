import { describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDirectorLogger } from '../server/error-log.ts'

describe('server/error-log', () => {
  test('writes daily WIB logs, redacts secrets, caps size, and prunes old files', () => {
    const dir = mkdtempSync(join(tmpdir(), 'thedirector-log-test-'))
    try {
      writeFileSync(join(dir, 'director-2026-11-01.log'), 'old\n', 'utf8')
      const fixedNow = new Date('2026-11-30T02:00:00Z')

      const logger = createDirectorLogger({
        logDir: dir,
        prefix: 'director',
        maxDays: 14,
        maxBytesPerDay: 1500,
        enabled: true,
        now: () => fixedNow,
      })

      logger.logInfo('server', 'SERVER_START', { port: 3200, writeToken: 'top-secret', sessionKey: 11436 })
      logger.logError('sse', new Error('Stream closed'), { secret: 'xyz' })

      const logPath = logger.getLogFilePath(fixedNow)
      const content = readFileSync(logPath, 'utf8')
      expect(content).toContain('[INFO] [server] SERVER_START')
      expect(content).toContain('"writeToken":"[REDACTED]"')
      expect(content).toContain('"sessionKey":11436')
      expect(content).toContain('[ERROR] [sse] Stream closed')
      expect(content).toContain('"secret":"[REDACTED]"')
      expect(content).not.toContain('top-secret')
      expect(content).not.toContain('xyz')

      expect(() => readFileSync(join(dir, 'director-2026-11-01.log'), 'utf8')).toThrow()

      for (let i = 0; i < 25; i++) {
        logger.logError('spam', `Error payload number ${i} with padding text`)
      }
      expect(readFileSync(logPath, 'utf8')).toContain('[LOG_TRUNCATED]')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
