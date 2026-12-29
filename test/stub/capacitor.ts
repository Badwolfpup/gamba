// What phone/link.ts needs of Capacitor, for the sync test on a computer.
export const CapacitorHttp = {
  async post({ url, headers, data, connectTimeout }: { url: string; headers: Record<string, string>; data: string; connectTimeout: number }) {
    const r = await fetch(url, { method: 'POST', headers, body: data, signal: AbortSignal.timeout(connectTimeout + 10_000) })
    return { status: r.status, data: await r.text() }
  },
}
