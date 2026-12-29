/** The little the page may ask of the program (src/device.ts). */
import { contextBridge, ipcRenderer } from 'electron'
import type { Bridge } from '../src/device'

const on = (what: string) => (heard: () => void) => { const f = () => heard(); ipcRenderer.on(what, f); return () => void ipcRenderer.off(what, f) }
const { name, version } = ipcRenderer.sendSync('om') as { name: string; version: string }
const bridge: Bridge = {
  name, version,
  setTheme: (dark) => ipcRenderer.send('tema', dark),
  onChanged: on('andrat'),
  onUpdate: on('uppdatering'),
  updateReady: () => ipcRenderer.invoke('uppdatering-klar'),
  restart: () => ipcRenderer.send('starta-om'),
  saveFile: (file, text) => ipcRenderer.invoke('spara-fil', file, text),
  openFolder: () => ipcRenderer.send('oppna-mapp'),
  phones: () => ipcRenderer.invoke('telefoner'),
  phoneCode: () => ipcRenderer.invoke('telefon-kod'),
  phoneApp: () => ipcRenderer.invoke('telefon-app'),
  removePhone: (id) => ipcRenderer.invoke('telefon-bort', id),
}
contextBridge.exposeInMainWorld('gamba', bridge)
