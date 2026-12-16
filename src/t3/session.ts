export interface Session {
  origin: string
  accessToken: string
  expiresAt: number
  scope: string
}

/** Storage seam: Even's bridge storage on device, localStorage elsewhere. */
export interface Store {
  get(key: string): Promise<string | null>
  /** True once the value is saved where the Even app reads it (widgets read the SDK's storage). */
  set(key: string, value: string): Promise<boolean>
  remove(key: string): Promise<void>
}

export function sessionExpired(session: Session, now = Date.now()): boolean {
  return now >= session.expiresAt - 60_000
}
