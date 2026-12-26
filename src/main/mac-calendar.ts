/**
 * Runs the Mac calendar reader — a small native program (native/pulse-calendar.swift)
 * that asks macOS for the events in the calendars added under System Settings →
 * Internet Accounts. It is the way in for an account whose Google admin has
 * switched off the secret iCal address.
 *
 * macOS shows its own "Pulse would like to access your calendar" prompt the
 * first time (only when `ask` is set), and remembers the answer.
 */
import { execFile } from 'node:child_process';
import path from 'node:path';
import { app } from 'electron';
import { fromMacCalendar, type MacCalendarRead } from '../shared/calendar-core';

function readerPath(): string {
  if (app.isPackaged) return path.join(process.resourcesPath, 'pulse-calendar');
  // Development only: a stand-in reader, so the flow can be tried without touching real calendars.
  return process.env.PULSE_CALENDAR_READER ?? path.join(app.getAppPath(), 'build', 'native', 'pulse-calendar');
}

export function readMacCalendar(fromMs: number, toMs: number, ask: boolean): Promise<MacCalendarRead> {
  // The reader is a Mac program. Anywhere else, say so plainly instead of
  // trying to run it and reporting a Mac error that a retry can never fix.
  if (process.platform !== 'darwin') {
    return Promise.reject(
      new Error(
        'reading the computer\u2019s own calendar only works on a Mac \u2014 press "change calendar" and use Google sign-in or the iCal address',
      ),
    );
  }
  const args = ['events', String(fromMs), String(toMs), ...(ask ? ['--ask'] : [])];
  return new Promise((resolve, reject) => {
    execFile(
      readerPath(),
      args,
      // With `ask` the program waits on the permission prompt, so give the user time to read it.
      { timeout: ask ? 5 * 60_000 : 30_000, maxBuffer: 64 * 1024 * 1024 },
      (err, stdout) => {
        if (err) {
          reject(new Error('could not read this Mac\u2019s calendar'));
          return;
        }
        try {
          resolve(fromMacCalendar(JSON.parse(stdout)));
        } catch {
          reject(new Error('this Mac\u2019s calendar gave an answer Nudge could not read'));
        }
      },
    );
  });
}
