import { describe, it, expect } from 'vitest'
import {
  mostRecentDueAt,
  isScheduleDue,
  buildWindowsTaskArgs,
  scheduledServerIdFromArgv
} from '../main/services/scheduleTime.js'

const wednesday = new Date(2026, 11, 16, 15, 0, 0) // Wed Dec 16 2026 15:00 local

describe('mostRecentDueAt', () => {
  it('uses today when the daily time has passed', () => {
    const due = mostRecentDueAt({ schedule_type: 'daily', update_time: '03:00' }, wednesday)
    expect(due.getDate()).toBe(16)
    expect(due.getHours()).toBe(3)
  })

  it('uses yesterday when the daily time is still ahead', () => {
    const due = mostRecentDueAt({ schedule_type: 'daily', update_time: '18:00' }, wednesday)
    expect(due.getDate()).toBe(15)
    expect(due.getHours()).toBe(18)
  })

  it('walks back to the latest selected weekday', () => {
    const due = mostRecentDueAt({
      schedule_type: 'weekly',
      update_time: '03:00',
      days: ['mon', 'fri']
    }, wednesday)
    expect(due.getDay()).toBe(1)
    expect(due.getDate()).toBe(14)
  })
})

describe('isScheduleDue', () => {
  const schedule = { enabled: true, schedule_type: 'daily', update_time: '03:00', last_run_at: null }

  it('is due when the slot has never run', () => {
    expect(isScheduleDue(schedule, wednesday)).toBe(true)
  })

  it('is not due after that slot was recorded', () => {
    const ran = new Date(wednesday)
    ran.setHours(3, 0, 0, 0)
    expect(isScheduleDue({ ...schedule, last_run_at: ran.toISOString() }, wednesday)).toBe(false)
  })

  it('is not due when the schedule is disabled', () => {
    expect(isScheduleDue({ ...schedule, enabled: false }, wednesday)).toBe(false)
  })
})

describe('buildWindowsTaskArgs', () => {
  it('builds a weekly task for the selected days', () => {
    const args = buildWindowsTaskArgs({
      enabled: true,
      schedule_type: 'weekly',
      update_time: '03:00',
      days: ['mon', 'wed']
    }, 4, 'C:\\FiveSync\\FiveSync.exe')
    expect(args).toContain('/SC')
    expect(args).toContain('WEEKLY')
    expect(args).toContain('MON,WED')
    expect(args).toContain('"C:\\FiveSync\\FiveSync.exe" --scheduled-sync 4')
  })

  it('returns null when the schedule is disabled', () => {
    expect(buildWindowsTaskArgs({ enabled: false, schedule_type: 'daily' }, 1, 'app.exe')).toBeNull()
  })
})

describe('scheduledServerIdFromArgv', () => {
  it('reads the server id after the flag', () => {
    expect(scheduledServerIdFromArgv(['FiveSync.exe', '--scheduled-sync', '12'])).toBe(12)
  })
})
