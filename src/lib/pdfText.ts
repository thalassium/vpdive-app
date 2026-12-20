/**
 * Les polices standard du PDF ne couvrent que le latin-1 : on remplace la
 * typographie qui en sort (apostrophes, guillemets, points de suspension,
 * espaces insécables des nombres à la française, tirets, flèches), puis
 * toute autre lettre par sa lettre de base.
 */
export const pdfText = (s: string) =>
  s
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/…/g, '...')
    .replace(/ᵉ/g, 'e')
    .replace(/[  ]/g, ' ')
    .replace(/[–—]/g, '-')
    .replace(/→/g, '->')
    // Le reste hors latin-1 (et hors extras WinAnsi : €, œ…) : sa lettre de base (Ł, đ n'en ont pas), sinon « ? ».
    .replace(/[^\t\n\r\u0020-\u00ff€œŒšŠžŽŸ•™‚„†‡‰‹›ƒˆ˜]/g, (c) => BASE[c] ?? (c.normalize('NFD')[0]! <= '\u00ff' ? c.normalize('NFD')[0]! : '?'));

const BASE: Record<string, string> = { Ł: 'L', ł: 'l', Đ: 'D', đ: 'd', Ħ: 'H', ħ: 'h', ı: 'i' };
