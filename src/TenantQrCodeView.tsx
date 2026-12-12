import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { QRCodeSVG } from 'qrcode.react'
import { Copy, Printer } from 'lucide-react'
import { db } from './db'
import './tenant-qr.css'

export default function TenantQrCodeView() {
  const slug = localStorage.getItem('brubar-public-slug')
  const tables = useLiveQuery(() => db.venueTables.toArray(), []) ?? []
  const [selectedTableId, setSelectedTableId] = useState('')
  const effectiveTableId = tables.some((table) => table.id === selectedTableId) ? selectedTableId : tables[0]?.id ?? ''
  const selectedTable = tables.find((table) => table.id === effectiveTableId)
  const menuUrl = slug ? `${window.location.origin}/menu/${encodeURIComponent(slug)}?mesa=${encodeURIComponent(effectiveTableId)}` : ''

  return <main className="tenant-qr-page">
    <section className="tenant-qr-card">
      <p className="eyebrow">CARDÁPIO DIGITAL</p>
      <h1>QR Code por mesa</h1>
      {!tables.length && <p>Cadastre pelo menos uma mesa no Brubar antes de gerar o QR Code.</p>}
      {!!tables.length && <>
        <label className="tenant-qr-table-select">Mesa identificada<select value={selectedTableId} onChange={(event) => setSelectedTableId(event.currentTarget.value)}>{tables.map((table) => <option key={table.id} value={table.id}>{table.name} · {table.sector}</option>)}</select></label>
        <p>{selectedTable ? `Este QR leva o cliente ao cardápio da ${selectedTable.name}.` : 'Selecione uma mesa.'}</p>
        {menuUrl && <><QRCodeSVG value={menuUrl} size={240} level="M" /><a href={menuUrl} target="_blank" rel="noreferrer">{menuUrl}</a><div className="tenant-qr-actions"><button onClick={() => void navigator.clipboard.writeText(menuUrl).then(() => window.alert('Link copiado.')).catch(() => window.alert('Não foi possível acessar a área de transferência.'))}><Copy size={16} /> Copiar link</button><button onClick={() => window.print()}><Printer size={16} /> Imprimir QR</button><a href="/">Voltar ao Brubar</a></div></>}
      </>}
      {!slug && <p>Entre no painel do Brubar online para carregar o link exclusivo deste estabelecimento.</p>}
    </section>
  </main>
}
