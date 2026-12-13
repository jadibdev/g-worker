import { NextResponse } from 'next/server';
import { DemoModeError } from './demoMode';

/** What a route handler answers in demo mode: 403 with the reason as plain text. */
export function demoModeRefusal(what: string): NextResponse {
  return new NextResponse(new DemoModeError(what).message, {
    status: 403,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}
