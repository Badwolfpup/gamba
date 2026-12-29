/** Newer versions of the program: looked for in the channel's place, fetched at once, and put in place when the user
 *  presses "Starta om", or with the next start, which Velopack does by itself. */
import { app } from 'electron'
import { UpdateManager, type VelopackAsset } from 'velopack'
import { channel } from './start'

/** A folder on this computer costs nothing to look in; GitHub answers 60 times an hour. */
const EVERY = channel.updates.startsWith('https:') ? 3 * 60 * 60_000 : 60_000
let next: VelopackAsset | null = null
let manager: UpdateManager | null = null
let looking = false

export const readyVersion = (): string | null => next?.Version ?? null

export function lookForUpdates(ready: () => void): void {
  if (!app.isPackaged) return
  const look = async () => {
    if (next || looking) return
    looking = true
    try {
      manager ??= new UpdateManager(channel.updates)   // throws where the program was not installed
      const found = await manager.checkForUpdatesAsync()
      if (found) { await manager.downloadUpdateAsync(found); next = found.TargetFullRelease; ready() }
    } catch (e) { console.warn('Uppdatering:', (e as Error).message) } finally { looking = false }
  }
  void look()
  setInterval(() => void look(), EVERY)
}
export function restartIntoUpdate(): void {
  if (!next || !manager) return
  manager.waitExitThenApplyUpdate(next, true, true)
  app.quit()
}
