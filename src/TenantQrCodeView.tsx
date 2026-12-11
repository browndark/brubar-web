import { QRCodeSVG } from 'qrcode.react'
import { Copy, Printer } from 'lucide-react'
import './tenant-qr.css'

export default function TenantQrCodeView() {
  const slug = localStorage.getItem('brubar-public-slug')
  const menuUrl = slug ? `${window.location.origin}/menu/${encodeURIComponent(slug)}` : ''

  return <main className="tenant-qr-page">
    <section className="tenant-qr-card">
      <p className="eyebrow">CARDÁPIO DIGITAL</p>
      <h1>QR Code do seu estabelecimento</h1>
      {menuUrl
        ? <>
          <p>Imprima este código para que os clientes acessem seu cardápio e enviem pedidos pelo celular.</p>
          <QRCodeSVG value={menuUrl} size={240} level="M" />
          <a href={menuUrl} target="_blank" rel="noreferrer">{menuUrl}</a>
          <div className="tenant-qr-actions">
            <button onClick={() => void navigator.clipboard.writeText(menuUrl).then(() => window.alert('Link copiado.')).catch(() => window.alert('Não foi possível acessar a área de transferência.'))}><Copy size={16} /> Copiar link</button>
            <button onClick={() => window.print()}><Printer size={16} /> Imprimir QR</button>
            <a href="/">Voltar ao Brubar</a>
          </div>
        </>
        : <><p>Entre no painel do Brubar online para carregar o link exclusivo deste estabelecimento.</p><a href="/">Ir para o login</a></>}
    </section>
  </main>
}
