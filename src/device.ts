// What the page asks of the machine it runs on. The computer's program gives it through the preload script (window.gamba),
// the phone through phone/device.ts; the page itself is the same.
import { useEffect, useRef, useSyncExternalStore } from 'react'
import type { PhoneList } from '../desktop/phones'

/** What desktop/preload.ts hands the page. */
export type Bridge = {
  name: string; version: string
  setTheme(dark: boolean): void
  onChanged(heard: () => void): () => void
  onUpdate(heard: () => void): () => void
  updateReady(): Promise<string | null>
  restart(): void
  saveFile(name: string, text: string): Promise<string | null>
  openFolder(): void
  phones(): Promise<PhoneList>
  phoneCode(): Promise<string>
  phoneApp(): Promise<string>
  removePhone(id: string): Promise<void>
}
export type LinkState = { linked: boolean; working: boolean; last: string | null; problem: string | null }
export type PhoneSide = {
  state(): LinkState
  listen(heard: () => void): () => void
  connect(scanned: string): Promise<void>
  sync(): Promise<void>
  forget(): Promise<void>
}
export type Update = { label: string; button: string; go(): Promise<string | null> }
export type Device = {
  kind: 'dator' | 'telefon'
  name: string
  version(): Promise<string>
  setTheme(dark: boolean): void
  /** Answers what to tell the user, or null for nothing. */
  saveFile(name: string, text: string): Promise<string | null>
  /** Keeps the screen on until the answer is called. */
  keepAwake(): () => void
  onChanged(heard: () => void): () => void
  onUpdate(heard: (u: Update) => void): () => void
  computer?: Bridge
  phone?: PhoneSide
}
let here: Device | null = null
export const setDevice = (d: Device) => { here = d }
export const device = (): Device => here!
export const onChanged = (heard: () => void) => device().onChanged(heard)

export const desktopDevice = (b: Bridge): Device => ({
  kind: 'dator', name: b.name, version: async () => b.version, setTheme: b.setTheme, saveFile: b.saveFile, keepAwake: () => () => {}, onChanged: b.onChanged, computer: b,
  onUpdate(heard) {
    const tell = () => void b.updateReady().then((v) => { if (v) heard({ label: `Version ${v} är hämtad.`, button: 'Starta om', async go() { b.restart(); return null } }) })
    tell()
    return b.onUpdate(tell)
  },
})

// --- The width ---------------------------------------------------------------------------------------------------
const query = window.matchMedia('(max-width: 720px)')
/** Phone width; the same line as in index.css. */
export const useNarrow = () => useSyncExternalStore((f) => { query.addEventListener('change', f); return () => query.removeEventListener('change', f) }, () => query.matches)

// --- The phone's back button ---------------------------------------------------------------------------------------
const backs: { current: () => void }[] = []
/** While `on`, the back button does this instead of leaving the app; the latest one first. */
export function useBack(on: boolean, back: () => void) {
  const ref = useRef(back)
  ref.current = back
  useEffect(() => {
    if (!on) return
    backs.push(ref)
    return () => { backs.splice(backs.indexOf(ref), 1) }
  }, [on])
}
/** False when there is nothing to go back from. */
export function goBack(): boolean { const b = backs.at(-1); b?.current(); return !!b }
