import { COMMERCIAL_REFERENCE_FIELDS, type CommercialReference } from '@shared/domain/supplier'
import { formatDocument } from '@/utils/format'

const WIDTH = 1240
const MARGIN = 80
const LABEL_WIDTH = 180
const LINE = 38

/** Quebra o texto na largura disponível (também no meio de palavra longa, como um e-mail). */
function wrap(ctx: CanvasRenderingContext2D, text: string, max: number): string[] {
  const lines: string[] = []
  let line = ''
  for (const ch of text) {
    if (line && ctx.measureText(line + ch).width > max) {
      const space = line.lastIndexOf(' ')
      lines.push(space > 0 ? line.slice(0, space) : line)
      line = space > 0 ? line.slice(space + 1) : ''
    }
    line += ch
  }
  return [...lines, line]
}

/** Imagem com as respostas das referências comerciais: é o anexo conferido pela equipe e enviado ao UAU. */
export async function referencesPng(supplier: { name: string; document: string }, references: CommercialReference[]): Promise<File> {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Seu navegador não conseguiu gerar a imagem das referências comerciais.')
  const normal = '26px Arial, sans-serif'
  const bold = 'bold 26px Arial, sans-serif'

  const rows: { x: number; y: number; text: string; font: string }[] = []
  let y = MARGIN + 30
  const add = (text: string, font: string, x = MARGIN) => {
    ctx.font = font
    for (const part of wrap(ctx, text, WIDTH - MARGIN - x)) {
      rows.push({ x, y, text: part, font })
      y += LINE
    }
  }
  add('Referências comerciais', 'bold 40px Arial, sans-serif')
  y += 16
  add(`${supplier.name} · ${formatDocument(supplier.document)}`, normal)
  references.forEach((ref, i) => {
    if (!Object.values(ref).some((v) => v?.trim())) return
    y += 30
    add(`Referência ${i + 1}`, bold)
    for (const [key, label] of Object.entries(COMMERCIAL_REFERENCE_FIELDS)) {
      rows.push({ x: MARGIN, y, text: `${label}:`, font: bold })
      add(ref[key as keyof CommercialReference]?.trim() ?? '', normal, MARGIN + LABEL_WIDTH)
    }
  })

  canvas.width = WIDTH
  canvas.height = y + MARGIN - LINE
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = 'black'
  for (const r of rows) {
    ctx.font = r.font
    ctx.fillText(r.text, r.x, r.y)
  }
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('Não foi possível gerar a imagem das referências comerciais.')
  return new File([blob], 'Referencias comerciais.png', { type: 'image/png' })
}
