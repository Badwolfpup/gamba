// The camera, looking for the computer's QR code. The picture never leaves the phone.
import { useEffect, useRef, useState } from 'react'
import jsQR from 'jsqr'
import { useBack } from './device'
import { T, btn, h2 } from './theme'

const SIDE = 640

export default function ScanCode({ onCode, onClose }: { onCode: (text: string) => Promise<void>; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null), [error, setError] = useState<string | null>(null), [working, setWorking] = useState(false), take = useRef(onCode)
  take.current = onCode
  useBack(true, onClose)
  useEffect(() => {
    let over = false, stream: MediaStream | null = null, timer = 0, refused = ''
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = SIDE
    const context = canvas.getContext('2d', { willReadFrequently: true })!
    const look = async () => {
      const v = video.current
      if (over) return
      if (v && v.videoWidth > 0) {
        const side = Math.min(v.videoWidth, v.videoHeight)
        context.drawImage(v, (v.videoWidth - side) / 2, (v.videoHeight - side) / 2, side, side, 0, 0, SIDE, SIDE)
        const found = jsQR(context.getImageData(0, 0, SIDE, SIDE).data, SIDE, SIDE, { inversionAttempts: 'dontInvert' })
        // one that did not do is not tried again: the camera still points at it
        if (found?.data && found.data !== refused) {
          setWorking(true); setError(null)
          try { await take.current(found.data); return } catch (e) {
            if (!(e as { why?: string }).why) refused = found.data   // out of reach may pass; a wrong code stays wrong
            if (!over) setError((e as Error).message)
          }
          if (!over) setWorking(false)
        }
      }
      timer = window.setTimeout(() => void look(), 150)
    }
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 1280 } } }).then((s) => {
      stream = s
      if (over || !video.current) return s.getTracks().forEach((t) => t.stop())
      video.current.srcObject = s
      void video.current.play()
      void look()
    }).catch(() => { if (!over) setError('Gamba får inte använda kameran. Tillåt den under telefonens Inställningar, Appar, Gamba, Behörigheter, och försök igen.') })
    return () => { over = true; window.clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()) }
  }, [])
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="koppla" className="g-scan">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}><h2 id="koppla" style={h2}>Koppla till datorn</h2><button style={{ ...btn, height: 44 }} onClick={onClose}>Avbryt</button></div>
      <p style={{ margin: 0, fontSize: 15, lineHeight: 1.5 }}>Öppna Gamba på datorn, gå till Inställningar och tryck på Koppla en telefon. Rikta kameran mot koden.</p>
      <video ref={video} muted playsInline style={{ width: '100%', aspectRatio: '1', objectFit: 'cover', background: '#000', borderRadius: 12 }} />
      <p role="status" style={{ margin: 0, fontSize: 15, lineHeight: 1.5, color: error ? T.bad : T.muted }}>{working ? 'Kopplar…' : error ?? 'Letar efter koden. Telefonen och datorn ska vara på samma wifi.'}</p>
    </div>
  )
}
